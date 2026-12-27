/**
 * Jobs-sidebar notice for uploads the server refused because the account is full
 * (spec INGS-QUOTA-01: never a bare "Failed"). Says it in plain words and opens the
 * upgrade window, sized for what was refused. Only
 * mounted when a job failed with `upload_quota_exceeded`, so the sidebar stays
 * auth-free otherwise.
 */
import { Suspense, lazy, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@space/ui";
import type { AccountStorageSummary } from "@space/shared/api";
import { getAccountStorage } from "@/api";
import { useAuth } from "@/auth";
import AmberNotice from "@/components/AmberNotice";
import { evaluateImportQuota } from "@space/shared/importQuota";
import { estimatePendingLocalBytes } from "@/lib/importQuota";
import { getSnapshot } from "@/lib/runtimeJobsStore";
import { rendererLogger } from "@/logger";

const StorageUpgradeDialog = lazy(() => import("@/components/StorageUpgradeDialog"));

const log = rendererLogger.child({ scope: "quota-uploads-notice" });

/**
 * The storage API's "account full" refusals, by code or by the i18n key the runtime maps
 * them to, somewhere inside the job's message.
 */
const QUOTA_ERROR_MARKERS = [
  "upload_quota_exceeded",
  "lab.errors.uploadQuotaExceeded",
  "storage_quota_blocked",
  "lab.errors.storageQuotaBlocked",
];

export const isUploadQuotaExceededJobError = (error: string | null | undefined): boolean =>
  typeof error === "string" && QUOTA_ERROR_MARKERS.some((marker) => error.includes(marker));

/**
 * `onRoomChange` tells the Jobs panel whether the account has room again (just upgraded here, or the storage summary
 * is no longer blocked), so a failed upload's one action turns from "Upgrade plan" into "Upload again" (UX-JOBS-03).
 */
export default function QuotaUploadsNotice({ onRoomChange }: { onRoomChange?: (hasRoom: boolean) => void } = {}) {
  const { t } = useTranslation();
  const { token, user } = useAuth();
  const [storage, setStorage] = useState<AccountStorageSummary | null>(null);
  const [upgraded, setUpgraded] = useState(false);
  /** Bytes the refused uploads and the queue still need, read when the window opens; null while it is closed. */
  const [neededBytes, setNeededBytes] = useState<number | null>(null);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    getAccountStorage(token)
      .then((next) => {
        if (!cancelled) setStorage(next);
      })
      .catch((err) => {
        log.warn({ err: err instanceof Error ? err.message : String(err) }, "quota-uploads-notice.storage-fetch-failed");
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const offer = storage
    ? evaluateImportQuota({
        items: [],
        storage,
        pendingLocalBytes: 0,
        billingPeriod: user?.access?.billingPeriod ?? "monthly",
      }).nextPlan
    : null;
  const hasRoom = upgraded || (storage !== null && storage.warningLevel !== "blocked");
  useEffect(() => {
    log.info({ hasRoom, upgraded, warningLevel: storage?.warningLevel ?? null }, "quota-uploads-notice.room");
    onRoomChange?.(hasRoom);
  }, [hasRoom, onRoomChange, upgraded, storage?.warningLevel]);

  const openUpgrade = () => {
    const jobs = [...getSnapshot().byId.values()];
    // A refused upload needs its whole size again once it is restarted.
    const bytes = estimatePendingLocalBytes(
      jobs.map((job) =>
        job.status === "failed" && (isUploadQuotaExceededJobError(job.errorMessage) || isUploadQuotaExceededJobError(job.errorCode))
          ? { ...job, status: "queued" as const }
          : job,
      ),
    );
    log.info({ jobs: jobs.length, neededBytes: bytes }, "quota-uploads-notice.open");
    setNeededBytes(bytes);
  };

  return (
    <AmberNotice testId="quota-uploads-notice">
      <span className="block">{t(upgraded ? "ingestion.quota.uploadRefusedUpgraded" : "ingestion.quota.uploadRefused")}</span>
      {!upgraded && offer ? (
        <Button
          size="sm"
          variant="secondary"
          className="mt-2 h-6 text-[11px]"
          data-testid="quota-uploads-notice-upgrade"
          onClick={openUpgrade}
        >
          {t("ingestion.quota.upgrade", { plan: t(`account.plans.${offer.plan}.title`) })}
        </Button>
      ) : null}
      {storage && neededBytes !== null ? (
        <Suspense fallback={null}>
          <StorageUpgradeDialog
            kind="video"
            items={[]}
            storage={storage}
            pendingLocalBytes={neededBytes}
            onContinue={(_ids, _choice, fresh) => {
              if (fresh) setStorage(fresh);
              setUpgraded(true);
              setNeededBytes(null);
            }}
            onCancel={() => setNeededBytes(null)}
          />
        </Suspense>
      ) : null}
    </AmberNotice>
  );
}

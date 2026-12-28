import { useEffect, useRef, useState } from "react";
import { getAccountStorage, type AccountStorageSummary } from "@/api";
import { useAuth } from "@/auth";
import StorageUpgradeDialog from "@/components/StorageUpgradeDialog";
import { getClientConfigSnapshot } from "@/lib/config";
import { dropQuotaItems, titlesNamedBy, type DropQuotaItem } from "@/lib/dropQuota";
import { estimatePendingLocalBytes } from "@/lib/importQuota";
import { readAutoScale } from "@/lib/planChange";
import { useLibraryActions, useLibraryData } from "@/lib/libraryContext";
import { fetchJobsSnapshot, getSnapshot } from "@/lib/runtimeJobsStore";
import { rendererLogger } from "@/logger";
import { evaluateImportQuota } from "@space/shared/importQuota";
import { applyFallbackCopyToOutputs } from "../../../shared/transcodeDefault";

const log = rendererLogger.child({ scope: "drop-quota" });

/** Past this the import window opens anyway: the check at Add still stops an import that does not fit. */
const CHECK_TIMEOUT_MS = 4000;

type Gate = { items: DropQuotaItem[]; allPaths: string[]; storage: AccountStorageSummary; pendingLocalBytes: number };

/**
 * INGS-QUOTA-01/02: the upgrade window at the drop, before the import window. Renders nothing while it reads the files
 * and the account, and lets the import through whenever it cannot tell.
 */
export default function DropQuotaCheck({
  paths,
  onProceed,
  onCancel,
}: {
  paths: string[];
  /** `answered`: the user saw the upgrade window and chose to go on. */
  onProceed: (paths: string[], answered: boolean) => void;
  onCancel: () => void;
}) {
  const { user, token } = useAuth();
  const { media } = useLibraryData();
  const { fetchMediaDetails } = useLibraryActions();
  const [gate, setGate] = useState<Gate | null>(null);
  const latest = useRef({ paths, media, token, user, fetchMediaDetails, onProceed });

  // One check per mount: the provider remounts this component when more files are dropped.
  useEffect(() => {
    const { paths, media, token, user, fetchMediaDetails, onProceed } = latest.current;
    let settled = false;
    const proceed = (reason: string) => {
      if (settled) return;
      settled = true;
      log.info({ reason, paths: paths.length }, "drop-quota.proceed");
      onProceed(paths, false);
    };
    const timer = window.setTimeout(() => proceed("timeout"), CHECK_TIMEOUT_MS);

    const check = async () => {
      const scan = window.sf?.scanFiles;
      if (!token || !scan) return proceed("not-available");
      const [files, storage, jobs, device, autoScale] = await Promise.all([
        scan(paths),
        getAccountStorage(token),
        fetchJobsSnapshot(),
        window.sf?.deviceSettings?.getTranscode(),
        readAutoScale(token),
      ]);
      if (settled) return;
      const known = await Promise.all(titlesNamedBy(files, media).map((row) => fetchMediaDetails(row.id, { chunks: false })));
      if (settled) return;
      const configured = getClientConfigSnapshot().transcodeOutputs ?? [];
      const items = dropQuotaItems(
        files,
        known.filter((details) => details !== null),
        device ? applyFallbackCopyToOutputs(configured, device.fallbackCopy) : configured,
      );
      const pendingLocalBytes = estimatePendingLocalBytes(jobs ?? getSnapshot().byId.values());
      const verdict = evaluateImportQuota({
        items,
        storage,
        pendingLocalBytes,
        billingPeriod: user?.access?.billingPeriod ?? "monthly",
      });
      log.info(
        {
          verdict: verdict.verdict,
          files: files.length,
          items: items.length,
          knownTitles: known.length,
          neededBytes: verdict.neededBytes,
          spaceLeftBytes: verdict.spaceLeftBytes,
          pendingLocalBytes,
          autoScale: autoScale !== null,
          plan: storage.plan,
          usedBytes: storage.usedBytes,
          limitBytes: storage.limitBytes,
        },
        "drop-quota.checked",
      );
      if (verdict.verdict === "fits" || items.length === 0) return proceed("fits");
      // The plan moves up at Add, once the import is certain; a refused card is worth telling now.
      if (autoScale && !autoScale.declined) return proceed("auto-scale");
      settled = true;
      setGate({ items, allPaths: files.map((file) => file.path), storage, pendingLocalBytes });
      // The drop overlay goes away on this event, as it does when the import window mounts.
      window.dispatchEvent(new CustomEvent("sf:ingestion-dialog-ready"));
    };
    check().catch((error: unknown) => {
      log.warn({ error: error instanceof Error ? error.message : String(error) }, "drop-quota.failed");
      proceed("failed");
    });
    return () => {
      settled = true;
      window.clearTimeout(timer);
    };
  }, []);

  if (!gate) return null;
  return (
    <StorageUpgradeDialog
      kind={gate.items.some((item) => item.episode) ? "video" : "film"}
      items={gate.items}
      storage={gate.storage}
      pendingLocalBytes={gate.pendingLocalBytes}
      onContinue={(ids, choice) => {
        log.info({ choice, kept: ids.length, items: gate.items.length }, "drop-quota.answered");
        if (choice !== "selection") {
          onProceed(paths, true);
          return;
        }
        const leftOut = new Set(gate.items.filter((item) => !ids.includes(item.id)).flatMap((item) => item.paths));
        onProceed(gate.allPaths.filter((path) => !leftOut.has(path)), true);
      }}
      onCancel={onCancel}
    />
  );
}

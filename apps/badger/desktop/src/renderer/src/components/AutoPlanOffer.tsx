import { useTranslation } from "react-i18next";
import { AutoPlanOfferWindow } from "@space/desktop-shell/components";
import { isClientUiLanguage } from "@space/shared";
import { claimAutoScaleOffer, getAccountStorage, getBillingStatus } from "@/api";
import { useAuth } from "@/auth";
import { estimatePendingLocalBytes } from "@/lib/importQuota";
import { autoScaleApi } from "@/lib/planChange";
import { fetchJobsSnapshot, getSnapshot } from "@/lib/runtimeJobsStore";

/** ACCT-SCALE-02: the automatic plan, suggested once an import has started, for the account signed in to Badger. */
export default function AutoPlanOffer({ uploading, onClose }: { uploading: string | null; onClose: () => void }) {
  const { i18n } = useTranslation();
  const { user, token } = useAuth();
  if (!token) return null;

  return (
    <AutoPlanOfferWindow
      app="badger"
      language={isClientUiLanguage(i18n.language) ? i18n.language : "en"}
      uploading={uploading}
      readBilling={() => getBillingStatus(token)}
      readUsage={async () => {
        const [storage, jobs] = await Promise.all([getAccountStorage(token), fetchJobsSnapshot()]);
        return {
          storage,
          pendingLocalBytes: estimatePendingLocalBytes(jobs ?? getSnapshot().byId.values()),
          billingPeriod: user?.access?.billingPeriod ?? "monthly",
        };
      }}
      claimOffer={() => claimAutoScaleOffer(token)}
      api={autoScaleApi(token)}
      onClose={onClose}
    />
  );
}

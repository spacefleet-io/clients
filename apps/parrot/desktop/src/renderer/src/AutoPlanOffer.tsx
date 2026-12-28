import { AutoPlanOfferWindow } from "@space/desktop-shell/components";
import type { ParrotLanguage } from "../../shared/ipc";
import { autoScaleApi, unwrapBilling } from "./planChange";

/** ACCT-SCALE-02: the automatic plan, suggested once an import has started, for the account signed in to Parrot. */
export default function AutoPlanOffer({ language, uploading, onClose }: { language: ParrotLanguage; uploading: string | null; onClose: () => void }) {
  return (
    <AutoPlanOfferWindow
      app="parrot"
      language={language}
      uploading={uploading}
      readBilling={() => unwrapBilling(window.parrot.getBillingStatus())}
      readUsage={() => unwrapBilling(window.parrot.importQuotaFigures())}
      claimOffer={() => unwrapBilling(window.parrot.claimAutoScaleOffer())}
      api={autoScaleApi}
      onClose={onClose}
    />
  );
}

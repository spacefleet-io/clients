import { useTranslation } from "react-i18next";
import { StorageUpgradeWindow, type StorageUpgradeWindowProps } from "@space/desktop-shell/components";
import { isClientUiLanguage } from "@space/shared";
import { getAccountStorage, getCheckoutQuote, getMe } from "@/api";
import { useAuth } from "@/auth";
import {
  autoScaleApi,
  openInSystemBrowser,
  planChangeResultMessage,
  planUnavailableMessage,
  subscribePaymentReturn,
  useAccountPlanChangeApi,
  useBillingStatus,
} from "@/lib/planChange";
import { rendererLogger } from "@/logger";

const log = rendererLogger.child({ scope: "storage-upgrade" });

export type { StorageUpgradeItem } from "@space/desktop-shell/components";

type StorageUpgradeDialogProps = Pick<
  StorageUpgradeWindowProps,
  "kind" | "items" | "chosen" | "busy" | "above1080p" | "storage" | "pendingLocalBytes" | "onContinue" | "onPaid" | "onCancel"
>;

/**
 * The shared upgrade window (INGS-QUOTA-01/02) for the account signed in to Badger: opened by a drop, by Add, by a
 * refused upload, by a video above the plan's quality (INGS-QUAL-06), by a library over its plan, by a playback busy
 * servers limit (STOR-BW-10) and by the plans page.
 */
export default function StorageUpgradeDialog(props: StorageUpgradeDialogProps) {
  const { t, i18n } = useTranslation();
  const { user, token, setUser } = useAuth();
  const { billing, loaded } = useBillingStatus();
  const api = useAccountPlanChangeApi();

  const requireToken = () => {
    if (!token) throw new Error("auth_required");
    return token;
  };

  return (
    <StorageUpgradeWindow
      {...props}
      app="badger"
      language={isClientUiLanguage(i18n.language) ? i18n.language : "en"}
      billingPeriod={user?.access?.billingPeriod ?? "monthly"}
      billing={billing}
      billingLoaded={loaded}
      api={api}
      autoScale={token ? autoScaleApi(token) : undefined}
      getQuote={async (input) => getCheckoutQuote(requireToken(), input)}
      readStorage={async () => {
        const [me, storage] = await Promise.all([getMe(requireToken()), getAccountStorage(requireToken())]);
        setUser({ ...me.user, access: me.access ?? me.user.access });
        log.info({ plan: storage.plan, limitBytes: storage.limitBytes, usedBytes: storage.usedBytes }, "storage-upgrade.done");
        return storage;
      }}
      onPaymentReturn={subscribePaymentReturn}
      openInBrowser={openInSystemBrowser}
      paymentView={window.sf?.paymentView}
      resultMessage={(result) => planChangeResultMessage(t, result, i18n.language)}
      unavailableMessage={(reason) => planUnavailableMessage(t, reason)}
    />
  );
}

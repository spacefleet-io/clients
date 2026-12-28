import { useEffect, useState } from "react";
import { StorageUpgradeWindow, type StorageUpgradeWindowProps } from "@space/desktop-shell/components";
import type { BillingStatus } from "@space/shared/billingCheckout";
import type { ParrotLanguage } from "../../shared/ipc";
import type { Translate } from "./i18n";
import { UNAVAILABLE_KEYS, autoScaleApi, openPaymentPage, planChangeApi, planResultText, subscribePaymentReturn, unwrapBilling } from "./planChange";

type Props = Pick<
  StorageUpgradeWindowProps,
  "kind" | "items" | "chosen" | "storage" | "pendingLocalBytes" | "billingPeriod" | "onContinue" | "onPaid" | "onCancel"
> & { t: Translate; language: ParrotLanguage };

/**
 * The shared upgrade window (PAR-QUOTA-01) for the account signed in to Parrot: opened before the import's review, and
 * again at its confirm when the songs do not fit by then. The plan screen opens it on the plan picked there.
 */
export default function StorageUpgradeDialog({ t, language, ...props }: Props) {
  const [billing, setBilling] = useState<BillingStatus | null>(null);
  const [billingLoaded, setBillingLoaded] = useState(false);

  useEffect(() => {
    let live = true;
    void unwrapBilling(window.parrot.getBillingStatus())
      .catch((error: unknown) => {
        // A billing status that cannot be read offers no upgrade (`billing_unknown`).
        console.warn("[import-quota] billing status unreadable", { error: String(error) });
        return null;
      })
      .then((status) => {
        if (!live) return;
        setBilling(status);
        setBillingLoaded(true);
      });
    return () => {
      live = false;
    };
  }, []);

  return (
    <StorageUpgradeWindow
      {...props}
      app="parrot"
      language={language}
      billing={billing}
      billingLoaded={billingLoaded}
      api={planChangeApi}
      autoScale={autoScaleApi}
      getQuote={(input) => unwrapBilling(window.parrot.getCheckoutQuote(input))}
      readStorage={async () => (await unwrapBilling(window.parrot.importQuotaFigures())).storage}
      onPaymentReturn={subscribePaymentReturn}
      openInBrowser={openPaymentPage}
      paymentView={window.parrot.paymentView}
      resultMessage={(result) => planResultText(t, result, language)}
      unavailableMessage={(reason) => t(UNAVAILABLE_KEYS[reason])}
    />
  );
}

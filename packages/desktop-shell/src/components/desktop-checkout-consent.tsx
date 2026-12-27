import { useCallback, useState, type ReactNode } from "react";
import { CheckoutConsentBoxes, NO_CHECKOUT_CONSENT, type CheckoutConsentState } from "@space/legal/components";
import { resolvePlanAction, type BillingStatus } from "@space/shared/billingCheckout";
import { LEGAL_WEBSITE } from "@space/shared/websiteLinks";

export type DesktopCheckoutConsent = {
  /** The ticks, sent with the checkout. */
  consent: CheckoutConsentState;
  /** False while the boxes are needed and not both ticked: the screen keeps its paid button closed. */
  ready: boolean;
  /** The two boxes, or null when nothing can be charged from here. */
  boxes: ReactNode;
  /** Unticks both, once a payment is done: the next payment asks again. */
  reset: () => void;
};

/**
 * WEB-LEGAL-18 on a computer: the two boxes ticked before any payment, for every desktop screen that opens one. Needed
 * for a paid choice under Stancer only: before payments open, and with the stand-in, nothing is charged.
 */
export const useDesktopCheckoutConsent = ({
  language,
  billing,
  paid,
  testIdPrefix,
  plain,
}: {
  language: string | undefined;
  billing: BillingStatus | null;
  /** The screen offers a paid choice right now. */
  paid: boolean;
  testIdPrefix: string;
  /** Boxes without a frame, in the app's colour: for a window built around them. */
  plain?: boolean;
}): DesktopCheckoutConsent => {
  const [consent, setConsent] = useState(NO_CHECKOUT_CONSENT);
  const reset = useCallback(() => setConsent(NO_CHECKOUT_CONSENT), []);
  const needed = paid && billing?.provider === "stancer" && resolvePlanAction("tier1", billing).kind !== "unavailable";
  return {
    consent,
    ready: !needed || (consent.acceptTerms && consent.startNow),
    boxes: needed ? (
      <CheckoutConsentBoxes
        language={language}
        value={consent}
        onChange={(next) => {
          console.info("[checkout-consent] ticked", { screen: testIdPrefix, ...next });
          setConsent(next);
        }}
        baseUrl={LEGAL_WEBSITE}
        testIdPrefix={testIdPrefix}
        plain={plain}
      />
    ) : null,
    reset,
  };
};

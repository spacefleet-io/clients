import { useEffect, useRef, type ReactNode } from "react";
import { loadStripe } from "@stripe/stripe-js/pure";
import type { EmbeddedPaymentPage } from "@space/shared/billingCheckout";
import { cn } from "@space/ui";
import type { PaymentViewEvent } from "../main-shell/paymentViewBridge";

/** Stripe allows one embedded page at a time: a new form waits until the one before it is gone. */
let previousClosed: Promise<void> = Promise.resolve();

/**
 * Stripe's card form mounted inside a window of the website (ACCT-PAY-15). The card is typed in Stripe's own frame. The
 * script comes from Stripe, as Stripe requires, and only once a payment starts.
 */
export const EmbeddedPayment = ({
  page: { clientSecret, publishableKey },
  onEvent,
  className,
  children,
}: {
  page: EmbeddedPaymentPage;
  onEvent: (event: Extract<PaymentViewEvent, "loaded" | "returned" | "failed">) => void;
  className?: string;
  /** Seen over the form until it has loaded. */
  children?: ReactNode;
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const onEventRef = useRef(onEvent);
  useEffect(() => {
    onEventRef.current = onEvent;
  });

  useEffect(() => {
    let live = true;
    const open = async () => {
      await previousClosed;
      if (!live) return null;
      const stripe = await loadStripe(publishableKey);
      if (!stripe) throw new Error("Stripe's script did not start");
      if (!live) return null;
      const form = await stripe.createEmbeddedCheckoutPage({
        fetchClientSecret: () => Promise.resolve(clientSecret),
        onComplete: () => {
          if (live) onEventRef.current("returned");
        },
      });
      if (!live || !ref.current) {
        form.destroy();
        return null;
      }
      form.mount(ref.current);
      onEventRef.current("loaded");
      return form;
    };
    const opened = open().catch((error: unknown) => {
      console.warn("[embedded-payment] the card form did not open", { error: error instanceof Error ? error.message : String(error) });
      if (live) onEventRef.current("failed");
      return null;
    });
    return () => {
      live = false;
      previousClosed = opened.then((form) => form?.destroy());
    };
  }, [clientSecret, publishableKey]);

  return (
    <div className={cn("relative overflow-y-auto rounded-xl", className)}>
      <div ref={ref} data-testid="embedded-payment" />
      {children && <div className="pointer-events-none absolute inset-0 flex items-center justify-center">{children}</div>}
    </div>
  );
};

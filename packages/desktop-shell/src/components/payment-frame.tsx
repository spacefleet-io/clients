import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "@space/ui";
import type { PaymentViewEvent } from "../main-shell/paymentViewBridge";
import { isFramedPaymentReturn } from "../paymentFrameReturn";

/**
 * Stancer's card form framed inside a window of the website (ACCT-PAY-15). A page cannot tell a blocked frame from a
 * loaded one, so there is no `failed` here: the payment is also checked on a timer, and "Back" always leaves the form.
 */
export const PaymentFrame = ({
  url,
  title,
  onEvent,
  className,
  children,
}: {
  url: string;
  title: string;
  onEvent: (event: Extract<PaymentViewEvent, "loaded" | "returned">) => void;
  className?: string;
  /** Seen over the frame until the form has loaded. */
  children?: ReactNode;
}) => {
  const ref = useRef<HTMLIFrameElement>(null);
  const onEventRef = useRef(onEvent);
  useEffect(() => {
    onEventRef.current = onEvent;
  });

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (isFramedPaymentReturn(event, ref.current)) onEventRef.current("returned");
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  return (
    <div className={cn("relative overflow-hidden rounded-xl", className)}>
      <iframe ref={ref} src={url} title={title} data-testid="payment-frame" onLoad={() => onEventRef.current("loaded")} className="h-full w-full border-0" />
      {children && <div className="pointer-events-none absolute inset-0 flex items-center justify-center">{children}</div>}
    </div>
  );
};

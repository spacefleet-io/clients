import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "@space/ui";
import type { PaymentViewArea as Area, PaymentViewBridge, PaymentViewEvent } from "../main-shell/paymentViewBridge";

/**
 * The place Stancer's card form takes inside a window (ACCT-PAY-01). The form is a native view drawn by the main process
 * over this element, so its place is sent again whenever the element moved; the view closes with the element.
 */
export const PaymentViewArea = ({
  bridge,
  url,
  onEvent,
  className,
  children,
}: {
  bridge: PaymentViewBridge;
  url: string;
  /** `failed` also when the address is refused. */
  onEvent: (event: PaymentViewEvent) => void;
  className?: string;
  /** Seen until the form covers it. */
  children?: ReactNode;
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const onEventRef = useRef(onEvent);
  useEffect(() => {
    onEventRef.current = onEvent;
  });

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    let live = true;
    const area = (): Area => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height };
    };
    const emit = (event: PaymentViewEvent) => {
      if (live) onEventRef.current(event);
    };
    const unsubscribe = bridge.onEvent(emit);
    let sent = area();
    bridge.open(url, sent).then(
      (opened) => {
        if (!opened) emit("failed");
      },
      (error: unknown) => {
        console.warn("[payment-view] could not open", { error: String(error) });
        emit("failed");
      },
    );
    // A centred window moves its content when its own height changes: no event of this element tells it.
    let frame = requestAnimationFrame(function follow() {
      const next = area();
      if (next.x !== sent.x || next.y !== sent.y || next.width !== sent.width || next.height !== sent.height) {
        sent = next;
        bridge.move(next);
      }
      frame = requestAnimationFrame(follow);
    });
    return () => {
      live = false;
      unsubscribe();
      cancelAnimationFrame(frame);
      bridge.close();
    };
  }, [bridge, url]);

  return (
    <div ref={ref} data-testid="payment-view-area" className={cn("flex items-center justify-center rounded-xl", className)}>
      {children}
    </div>
  );
};

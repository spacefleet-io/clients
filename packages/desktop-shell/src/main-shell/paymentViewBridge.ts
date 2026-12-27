/** ACCT-PAY-01: the channels and the preload bridge of the card form shown inside the window (no Node imports: the preload loads it). */
export const PAYMENT_VIEW_CHANNELS = {
  open: "sf-payment-view-open",
  move: "sf-payment-view-move",
  close: "sf-payment-view-close",
  /** main → renderer: a `PaymentViewEvent`. */
  event: "sf-payment-view-event",
} as const;

/** Where the card form goes, in the page's own pixels. */
export type PaymentViewArea = { x: number; y: number; width: number; height: number };

/**
 * - `loaded`: the card form is on screen.
 * - `bank-check`: the bank's own page took over, inside the form.
 * - `returned`: Stancer sent the page back to us, paid or not: check the payment.
 * - `failed`: the form cannot be shown here: offer the system browser.
 */
export type PaymentViewEvent = "loaded" | "bank-check" | "returned" | "failed";

export type PaymentViewBridge = {
  /** Shows Stancer's page over `area`; false when the address is refused. */
  open: (url: string, area: PaymentViewArea) => Promise<boolean>;
  move: (area: PaymentViewArea) => void;
  close: () => void;
  onEvent: (listener: (event: PaymentViewEvent) => void) => () => void;
};

export type PaymentViewRenderer = {
  invoke: (channel: string, ...args: unknown[]) => Promise<unknown>;
  send: (channel: string, ...args: unknown[]) => void;
  on: (channel: string, listener: (event: unknown, value: unknown) => void) => unknown;
  removeListener: (channel: string, listener: (event: unknown, value: unknown) => void) => unknown;
};

export const createPaymentViewBridge = (ipc: PaymentViewRenderer): PaymentViewBridge => ({
  open: async (url, area) => (await ipc.invoke(PAYMENT_VIEW_CHANNELS.open, url, area)) === true,
  move: (area) => ipc.send(PAYMENT_VIEW_CHANNELS.move, area),
  close: () => ipc.send(PAYMENT_VIEW_CHANNELS.close),
  onEvent: (listener) => {
    const handler = (_event: unknown, value: unknown) => {
      if (value === "loaded" || value === "bank-check" || value === "returned" || value === "failed") listener(value);
    };
    ipc.on(PAYMENT_VIEW_CHANNELS.event, handler);
    return () => {
      ipc.removeListener(PAYMENT_VIEW_CHANNELS.event, handler);
    };
  },
});

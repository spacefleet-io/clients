/**
 * ACCT-PAY-01: the payment provider's card form (Stripe or Stancer) inside the app's own window. Neither can be framed by
 * a page loaded from a file, as both desktop apps are, so the main process lays a separate view over the place the window
 * keeps for it.
 * The view has no preload, no Node and a session of its own that is never written to disk: the app cannot read the
 * card, and the page cannot reach the app.
 *
 * Electron is never imported here: each app hands in its classes, so the rules run under unit tests.
 */
import { isPaymentPageUrl } from "@space/shared/billingCheckout";
import { isPaymentReturnPage } from "@space/shared/checkoutReturn";
import { PAYMENT_VIEW_CHANNELS, type PaymentViewArea, type PaymentViewEvent } from "./paymentViewBridge";

type Navigation = { url: string; isMainFrame: boolean; preventDefault: () => void };

type ViewContents = {
  loadURL: (url: string) => Promise<void>;
  close: () => void;
  isDestroyed: () => boolean;
  focus: () => void;
  insertCSS: (css: string) => Promise<string>;
  setWindowOpenHandler: (handler: (details: { url: string }) => { action: "deny" }) => void;
  on(event: "will-frame-navigate" | "will-redirect", listener: (details: Navigation) => void): unknown;
  on(
    event: "did-frame-navigate",
    listener: (event: unknown, url: string, httpResponseCode: number, httpStatusText: string, isMainFrame: boolean) => void,
  ): unknown;
  on(event: "dom-ready" | "did-finish-load" | "render-process-gone", listener: () => void): unknown;
};

export type PaymentViewLike = {
  webContents: ViewContents;
  setBounds: (area: PaymentViewArea) => void;
  setBorderRadius: (radius: number) => void;
  setBackgroundColor: (color: string) => void;
};

type OwnerContents = {
  getZoomFactor: () => number;
  isDestroyed: () => boolean;
  send: (channel: string, value: PaymentViewEvent) => void;
  once(event: "did-navigate" | "render-process-gone", listener: () => void): unknown;
  removeListener(event: "did-navigate" | "render-process-gone", listener: () => void): unknown;
};

export type PaymentViewWindow<View> = {
  webContents: OwnerContents;
  contentView: { addChildView: (view: View) => void; removeChildView: (view: View) => void };
  isDestroyed: () => boolean;
  once(event: "closed", listener: () => void): unknown;
  removeListener(event: "closed", listener: () => void): unknown;
};

export type PaymentViewDeps<View extends PaymentViewLike, Sender> = {
  createView: (webPreferences: { partition: string; sandbox: true; contextIsolation: true; nodeIntegration: false; zoomFactor: number }) => View;
  windowOf: (sender: Sender) => PaymentViewWindow<View> | null;
  /** The links of the card form (its terms) open in the system browser. */
  openExternal: (url: string) => void;
  log: (line: string) => void;
};

export type PaymentViewIpc<Sender> = {
  handle: (channel: string, listener: (event: { sender: Sender }, ...args: unknown[]) => unknown) => void;
  on: (channel: string, listener: (event: { sender: Sender }, ...args: unknown[]) => void) => unknown;
};

/**
 * Stancer's page only. Outside a frame, Stancer lays its form out as a whole page: wide margins and a shadow around a narrow column, which
 * pushes the Pay button out of sight. This gives it the layout it has in a frame. Apple Pay goes: payment is by card
 * only (ACCT-PAY-01), and its button opens a window this view refuses. A short view, as in an app window left at its
 * first size, gets tighter gaps so the Pay button still shows. Should Stancer rename these, the form still works and only
 * scrolls.
 */
const FORM_SCALE = 0.9;
const STANCER_FORM_CSS = `
.main { padding: 0 !important; background: #fff !important; }
.page.payment { width: 100% !important; }
.payment-form { width: 100% !important; max-width: none !important; padding: 1.25rem 2.25rem !important; box-shadow: none !important; }
.apple-pay-button { display: none !important; }
html { scrollbar-width: thin; }
@media (max-height: 640px) {
  .payment-form { padding-top: 0.75rem !important; }
  .payment-details__amount, .payment-details__description-container { margin-bottom: 0.75rem !important; }
  .payment-form__fields > :not(button) { margin-bottom: 0.875rem !important; }
}
`;

/** Stripe shows the bank's check in a frame of its own with this address; its page opens many others that are no check. */
const STRIPE_BANK_CHECK = "https://js.stripe.com/v3/three-ds-2-challenge";

const areaOf = (value: unknown): PaymentViewArea | null => {
  if (typeof value !== "object" || value === null) return null;
  const { x, y, width, height } = value as Record<string, unknown>;
  const numbers = [x, y, width, height];
  if (!numbers.every((part) => typeof part === "number" && Number.isFinite(part))) return null;
  return value as PaymentViewArea;
};

const hostOf = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return "unreadable address";
  }
};

export const registerPaymentView = <View extends PaymentViewLike, Sender>(
  ipc: PaymentViewIpc<Sender>,
  deps: PaymentViewDeps<View, Sender>,
): void => {
  let current: { view: View; window: PaymentViewWindow<View>; close: () => void } | null = null;
  let opened = 0;

  const place = (view: View, window: PaymentViewWindow<View>, area: PaymentViewArea) => {
    // The page measures in its own pixels; the window counts them before the zoom.
    const zoom = window.webContents.getZoomFactor();
    view.setBounds({
      x: Math.round(area.x * zoom),
      y: Math.round(area.y * zoom),
      width: Math.max(0, Math.round(area.width * zoom)),
      height: Math.max(0, Math.round(area.height * zoom)),
    });
  };

  ipc.handle(PAYMENT_VIEW_CHANNELS.open, (event, url, rawArea) => {
    const window = deps.windowOf(event.sender);
    const area = areaOf(rawArea);
    if (!window || !area || typeof url !== "string" || !isPaymentPageUrl(url)) {
      deps.log(`[payment-view] refused: ${window ? "" : "no window, "}${area ? "" : "no area, "}${typeof url === "string" ? hostOf(url) : "no address"}`);
      return false;
    }
    current?.close();

    const onStripe = new URL(url).hostname === "checkout.stripe.com";
    opened += 1;
    const view = deps.createView({
      partition: `payment-${opened}`,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      zoomFactor: window.webContents.getZoomFactor() * FORM_SCALE,
    });
    const close = () => {
      if (current?.view !== view) return;
      current = null;
      window.removeListener("closed", close);
      if (!window.isDestroyed()) {
        window.webContents.removeListener("did-navigate", close);
        window.webContents.removeListener("render-process-gone", close);
        window.contentView.removeChildView(view);
      }
      if (!view.webContents.isDestroyed()) view.webContents.close();
      deps.log("[payment-view] closed");
    };
    current = { view, window, close };

    const finish = (outcome: "returned" | "failed", why: string) => {
      if (current?.view !== view) return;
      deps.log(`[payment-view] ${outcome}: ${why}`);
      close();
      if (!window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send(PAYMENT_VIEW_CHANNELS.event, outcome);
    };

    const guard = (details: Navigation) => {
      // The bank's own check runs in a frame of the provider's page.
      if (!details.isMainFrame || isPaymentPageUrl(details.url)) return;
      details.preventDefault();
      if (isPaymentReturnPage(details.url)) finish("returned", "the payment page is done");
      else finish("failed", `the payment page left for ${hostOf(details.url)}`);
    };
    view.webContents.on("will-frame-navigate", guard);
    view.webContents.on("will-redirect", guard);
    view.webContents.on("render-process-gone", () => finish("failed", "the page's process ended"));
    view.webContents.on("did-frame-navigate", (_event, frameUrl, _code, _status, isMainFrame) => {
      if (isMainFrame || current?.view !== view) return;
      if (onStripe ? !frameUrl.startsWith(STRIPE_BANK_CHECK) : !frameUrl.startsWith("https://") || isPaymentPageUrl(frameUrl)) return;
      deps.log(`[payment-view] bank check on ${hostOf(frameUrl)}`);
      window.webContents.send(PAYMENT_VIEW_CHANNELS.event, "bank-check");
    });
    view.webContents.on("dom-ready", () => {
      if (onStripe) return;
      view.webContents.insertCSS(STANCER_FORM_CSS).catch((error: Error) => deps.log(`[payment-view] layout not applied: ${error.message}`));
    });
    view.webContents.on("did-finish-load", () => {
      if (current?.view !== view) return;
      deps.log("[payment-view] loaded");
      window.webContents.send(PAYMENT_VIEW_CHANNELS.event, "loaded");
      view.webContents.focus();
    });
    view.webContents.setWindowOpenHandler((details) => {
      if (details.url.startsWith("https://")) deps.openExternal(details.url);
      else deps.log("[payment-view] refused to open a non-https page");
      return { action: "deny" };
    });

    // The app's page went away with the place it kept for the form.
    window.once("closed", close);
    window.webContents.once("did-navigate", close);
    window.webContents.once("render-process-gone", close);

    view.setBackgroundColor("#ffffff");
    view.setBorderRadius(12);
    place(view, window, area);
    window.contentView.addChildView(view);
    deps.log(`[payment-view] opening ${hostOf(url)}`);
    view.webContents.loadURL(url).catch((error: Error & { code?: string }) => {
      // The page moved on by itself before it had finished loading: it is still there.
      if (error.code === "ERR_ABORTED") return;
      finish("failed", error.message);
    });
    return true;
  });

  ipc.on(PAYMENT_VIEW_CHANNELS.move, (event, rawArea) => {
    const area = areaOf(rawArea);
    if (current && area && deps.windowOf(event.sender) === current.window) place(current.view, current.window, area);
  });
  ipc.on(PAYMENT_VIEW_CHANNELS.close, (event) => {
    if (current && deps.windowOf(event.sender) === current.window) current.close();
  });
};

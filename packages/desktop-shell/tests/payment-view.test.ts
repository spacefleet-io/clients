// ACCT-PAY-01: the payment provider's card form inside the app's own window.
import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { registerPaymentView, type PaymentViewLike, type PaymentViewWindow } from "../src/main-shell/paymentView";
import { createPaymentViewBridge, type PaymentViewEvent } from "../src/main-shell/paymentViewBridge";

const PAGE = "https://payment.stancer.com/pi_abc?lang=en";
const STRIPE_PAGE = "https://checkout.stripe.com/c/pay/cs_test_1#fid";
const RETURN = "https://spacefleet.media/en/payment-return?billing=return&payment=0b8f8f0e-6c1d-4c3f-9a51-0d7a4d0a1b2c&app=badger";
const AREA = { x: 10, y: 20, width: 300, height: 400 };

const fakeView = (load: () => Promise<void>) => {
  const contents = Object.assign(new EventEmitter(), {
    destroyed: false,
    loadURL: vi.fn(load),
    close: vi.fn(() => {
      contents.destroyed = true;
    }),
    isDestroyed: () => contents.destroyed,
    focus: vi.fn(),
    insertCSS: vi.fn(async () => ""),
    setWindowOpenHandler: vi.fn(),
  });
  return { webContents: contents, setBounds: vi.fn(), setBorderRadius: vi.fn(), setBackgroundColor: vi.fn() };
};
type FakeView = ReturnType<typeof fakeView>;

const setup = (options: { zoom?: number; load?: () => Promise<void> } = {}) => {
  const handlers = new Map<string, (event: { sender: string }, ...args: unknown[]) => unknown>();
  const toPage = new EventEmitter();
  const views: FakeView[] = [];
  const preferences: { zoomFactor: number }[] = [];
  const children = new Set<unknown>();
  const page = Object.assign(new EventEmitter(), {
    getZoomFactor: () => options.zoom ?? 1,
    isDestroyed: () => false,
    send: (channel: string, value: PaymentViewEvent) => void toPage.emit(channel, {}, value),
  });
  const window = Object.assign(new EventEmitter(), {
    webContents: page,
    contentView: { addChildView: (view: unknown) => void children.add(view), removeChildView: (view: unknown) => void children.delete(view) },
    isDestroyed: () => false,
  });
  const openExternal = vi.fn();
  registerPaymentView<PaymentViewLike, string>(
    { handle: (channel, listener) => void handlers.set(channel, listener), on: (channel, listener) => void handlers.set(channel, listener) },
    {
      createView: (webPreferences) => {
        preferences.push(webPreferences);
        const view = fakeView(options.load ?? (async () => {}));
        views.push(view);
        return view as unknown as PaymentViewLike;
      },
      windowOf: (sender) => (sender === "app" ? (window as unknown as PaymentViewWindow<PaymentViewLike>) : null),
      openExternal,
      log: () => {},
    },
  );
  const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!({ sender: "app" }, ...args);
  const bridge = createPaymentViewBridge({
    invoke: async (channel, ...args) => call(channel, ...args),
    send: (channel, ...args) => void call(channel, ...args),
    on: (channel, listener) => toPage.on(channel, listener),
    removeListener: (channel, listener) => toPage.removeListener(channel, listener),
  });
  const events: PaymentViewEvent[] = [];
  const stopListening = bridge.onEvent((event) => events.push(event));
  const navigate = (view: FakeView, name: "will-frame-navigate" | "will-redirect", url: string, isMainFrame = true) => {
    const preventDefault = vi.fn();
    view.webContents.emit(name, { url, isMainFrame, preventDefault });
    return preventDefault;
  };
  return { bridge, views, preferences, children, events, window, page, openExternal, navigate, stopListening };
};

describe("the card form in the app's window", () => {
  it("refuses any address that is not a payment page, and an unusable place", async () => {
    const { bridge, views } = setup();
    for (const url of ["https://example.com/", "http://payment.stancer.com/x", "file:///etc/passwd", "https://payment.stancer.com.evil.com/x", "https://dashboard.stripe.com/"]) {
      expect(await bridge.open(url, AREA)).toBe(false);
    }
    expect(await bridge.open(PAGE, { ...AREA, x: Number.NaN })).toBe(false);
    expect(views).toHaveLength(0);
  });

  it("covers the place the page keeps for it, whatever the zoom, and follows it", async () => {
    const { bridge, views } = setup({ zoom: 1.5 });
    expect(await bridge.open(PAGE, AREA)).toBe(true);
    expect(views[0]!.setBounds).toHaveBeenLastCalledWith({ x: 15, y: 30, width: 450, height: 600 });
    bridge.move({ ...AREA, y: 0 });
    expect(views[0]!.setBounds).toHaveBeenLastCalledWith({ x: 15, y: 0, width: 450, height: 600 });
  });

  it("lays the form out to fit its place, at the size of the app's own text", async () => {
    const { bridge, views, preferences } = setup({ zoom: 1.5 });
    await bridge.open(PAGE, AREA);
    expect(preferences[0]!.zoomFactor).toBeCloseTo(1.35);
    views[0]!.webContents.emit("dom-ready");
    expect(views[0]!.webContents.insertCSS).toHaveBeenCalledTimes(1);
  });

  it.each(["will-frame-navigate", "will-redirect"] as const)("closes on our return address without loading it (%s)", async (name) => {
    const { bridge, views, children, events, navigate } = setup();
    await bridge.open(PAGE, AREA);
    views[0]!.webContents.emit("did-finish-load");
    expect(navigate(views[0]!, name, RETURN)).toHaveBeenCalled();
    expect(events).toEqual(["loaded", "returned"]);
    expect(children.size).toBe(0);
    expect(views[0]!.webContents.close).toHaveBeenCalledTimes(1);
  });

  it("lets the bank's check run in its frame, and never lets the page itself go elsewhere", async () => {
    const { bridge, views, events, navigate } = setup();
    await bridge.open(PAGE, AREA);
    expect(navigate(views[0]!, "will-frame-navigate", "https://3ds.bank.example/acs", false)).not.toHaveBeenCalled();
    expect(events).toEqual([]);
    expect(navigate(views[0]!, "will-frame-navigate", "https://elsewhere.example/")).toHaveBeenCalled();
    expect(events).toEqual(["failed"]);
  });

  it("tells the window when the bank's own page takes over, and only then", async () => {
    const { bridge, views, events } = setup();
    await bridge.open(PAGE, AREA);
    const landed = (url: string, isMainFrame: boolean) => views[0]!.webContents.emit("did-frame-navigate", {}, url, 200, "OK", isMainFrame);
    landed(PAGE, true);
    landed("about:blank", false);
    landed("https://payment.stancer.com/frame", false);
    expect(events).toEqual([]);
    landed("https://3ds.bank.example/acs", false);
    expect(events).toEqual(["bank-check"]);
  });

  it("shows Stripe's page as Stripe lays it out, and tells its bank check from its other frames", async () => {
    const { bridge, views, events } = setup();
    expect(await bridge.open(STRIPE_PAGE, AREA)).toBe(true);
    views[0]!.webContents.emit("dom-ready");
    expect(views[0]!.webContents.insertCSS).not.toHaveBeenCalled();
    const framed = (url: string) => views[0]!.webContents.emit("did-frame-navigate", {}, url, 200, "OK", false);
    framed("https://js.stripe.com/v3/elements-inner-payment-1.html");
    framed("https://pay.google.com/gp/p/ui/payframe");
    framed("https://newassets.hcaptcha.com/captcha/v1/1/static/hcaptcha.html");
    expect(events).toEqual([]);
    framed("https://js.stripe.com/v3/three-ds-2-challenge-1.html#x");
    expect(events).toEqual(["bank-check"]);
  });

  it("closes Stripe's page on our return address, and when the page itself goes elsewhere", async () => {
    const paid = setup();
    await paid.bridge.open(STRIPE_PAGE, AREA);
    expect(paid.navigate(paid.views[0]!, "will-frame-navigate", "https://checkout.stripe.com/g/pay/cs_test_1")).not.toHaveBeenCalled();
    expect(paid.navigate(paid.views[0]!, "will-frame-navigate", RETURN)).toHaveBeenCalled();
    expect(paid.events).toEqual(["returned"]);

    const lost = setup();
    await lost.bridge.open(STRIPE_PAGE, AREA);
    expect(lost.navigate(lost.views[0]!, "will-frame-navigate", "https://dashboard.stripe.com/")).toHaveBeenCalled();
    expect(lost.events).toEqual(["failed"]);
  });

  it("says so when the form cannot load, but not when the page only moved on while loading", async () => {
    const offline = setup({ load: () => Promise.reject(Object.assign(new Error("offline"), { code: "ERR_INTERNET_DISCONNECTED" })) });
    await offline.bridge.open(PAGE, AREA);
    await vi.waitFor(() => expect(offline.events).toEqual(["failed"]));
    expect(offline.children.size).toBe(0);

    const aborted = Promise.reject(Object.assign(new Error("aborted"), { code: "ERR_ABORTED" }));
    const moved = setup({ load: () => aborted });
    await moved.bridge.open(PAGE, AREA);
    // The view's own handler was attached first, so it has run once this one has.
    await aborted.catch(() => {});
    expect(moved.events).toEqual([]);
    expect(moved.children.size).toBe(1);
  });

  it("goes away with the page that opened it", async () => {
    const { bridge, children, events, page } = setup();
    await bridge.open(PAGE, AREA);
    page.emit("did-navigate");
    expect(children.size).toBe(0);
    expect(events).toEqual([]);
  });

  it("shows one form at a time: the first one's late news is not told", async () => {
    const { bridge, views, children, events, navigate } = setup();
    await bridge.open(PAGE, AREA);
    await bridge.open(PAGE, AREA);
    expect([...children]).toEqual([views[1]]);
    navigate(views[0]!, "will-frame-navigate", RETURN);
    expect(events).toEqual([]);
    bridge.close();
    expect(children.size).toBe(0);
  });

  it("opens the form's own links in the system browser, https only", async () => {
    const { bridge, views, openExternal } = setup();
    await bridge.open(PAGE, AREA);
    const handler = views[0]!.webContents.setWindowOpenHandler.mock.calls[0]![0] as (details: { url: string }) => unknown;
    expect(handler({ url: "https://www.stancer.com/terms" })).toEqual({ action: "deny" });
    expect(handler({ url: "file:///etc/passwd" })).toEqual({ action: "deny" });
    expect(openExternal.mock.calls).toEqual([["https://www.stancer.com/terms"]]);
  });
});

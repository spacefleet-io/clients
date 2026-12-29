/**
 * @covers packages/desktop-shell/src/app-main/returnLinks.ts
 */
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createReturnLinks } from "../src/app-main/returnLinks";
import { createAppLinks } from "../src/main-shell/appLinks";
import { dropProviderReturn, providerReturnDropPath } from "../src/main-shell/providerReturnDrop";

const CODE = "abcdefghijklmnopqrstuvwxyz012345";
const SIGN_IN = `parrot://auth/provider?signinCode=${CODE}`;
const PAYMENT_ID = "0b0e7d3a-8a53-4c7e-9a55-0d8c0f3f2a11";
const PAYMENT = `parrot://billing/return?payment=${PAYMENT_ID}`;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sf-return-links-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const launch = (input: { link?: string; primary?: boolean; ready?: boolean; window?: boolean; appLinksBySecondLaunch?: boolean }) => {
  const state = { ready: input.ready ?? true, window: input.window ?? true };
  const events: string[] = [];
  let openUrl: (event: { preventDefault(): void }, url: string) => void = () => undefined;
  const links = createReturnLinks({
    app: {
      requestSingleInstanceLock: () => {
        events.push(existsSync(providerReturnDropPath(dir)) ? "lock (link dropped)" : "lock");
        return input.primary ?? true;
      },
      quit: () => events.push("quit"),
      on: (_name, listener) => {
        openUrl = listener;
      },
      setAsDefaultProtocolClient: () => {
        events.push("register");
        return true;
      },
    },
    links: createAppLinks("parrot"),
    name: "Parrot",
    userDataDir: dir,
    argv: ["/usr/bin/parrot", ...(input.link ? [input.link] : [])],
    env: {},
    execPath: "/usr/bin/parrot",
    defaultApp: false,
    shell: { appLinksBySecondLaunch: input.appLinksBySecondLaunch ?? true },
    channels: { paymentReturnEvent: "payment", providerReturnEvent: "provider" },
    ready: () => state.ready,
    hasWindow: () => state.window,
    showWindow: () => {
      events.push("show");
      state.window = true;
    },
    send: (channel, value) => events.push(value ? `${channel} ${value}` : channel),
    completePayment: async (paymentId) => events.push(`complete ${paymentId}`),
    log: () => undefined,
  });
  return { links, events, state, openUrl: (url: string) => openUrl({ preventDefault: () => undefined }, url) };
};

describe("the browser coming back to a desktop app", () => {
  // @req ACCT-SIGNIN-05 a return link reaches a running desktop app whose main thread was busy when it came
  it("@req ACCT-SIGNIN-05 a launch that hands over leaves its link for the running app, dropped before the lock is asked for", () => {
    const { events, links } = launch({ link: SIGN_IN, primary: false });
    expect(links.primary).toBe(false);
    expect(events).toEqual(["lock (link dropped)", "quit"]);
    expect(existsSync(providerReturnDropPath(dir))).toBe(true);
  });

  // @req ACCT-SIGNIN-05
  it("@req ACCT-SIGNIN-05 a launch started by the link hands its outcome over once and leaves no copy on disk", () => {
    const { links } = launch({ link: SIGN_IN, ready: false, window: false });
    expect(existsSync(providerReturnDropPath(dir))).toBe(false);
    expect(links.takeProviderReturn()).toEqual({ code: CODE });
    expect(links.takeProviderReturn()).toBeNull();
  });

  // @req ACCT-SIGNIN-05
  it("@req ACCT-SIGNIN-05 a second launch brings the window forward, tells it, and the same code is not taken twice", () => {
    const { links, events, openUrl } = launch({});
    events.length = 0;
    dropProviderReturn(providerReturnDropPath(dir), SIGN_IN);
    expect(links.fromSecondInstance(["parrot", SIGN_IN])).toBe(true);
    expect(events).toEqual(["show", "provider"]);
    expect(existsSync(providerReturnDropPath(dir))).toBe(false);
    links.takeProviderReturn();
    openUrl(SIGN_IN);
    expect(links.takeProviderReturn()).toBeNull();
  });

  // @req ACCT-PAY-05
  it("@req ACCT-PAY-05 a payment return goes to the open window, or is completed by the app itself without one", () => {
    const open = launch({});
    open.events.length = 0;
    open.links.fromSecondInstance(["parrot", PAYMENT]);
    expect(open.events).toEqual(["show", `payment ${PAYMENT_ID}`]);
    const closed = launch({ window: false });
    closed.events.length = 0;
    closed.links.fromSecondInstance(["parrot", PAYMENT]);
    expect(closed.events).toEqual(["show", `complete ${PAYMENT_ID}`]);
  });

  // @req ACCT-PAY-05
  it("@req ACCT-PAY-05 a payment return that came before the app was ready is completed once, when it is", () => {
    const { links, events, openUrl } = launch({ ready: false, window: false, appLinksBySecondLaunch: false });
    events.length = 0;
    openUrl(PAYMENT);
    expect(events).toEqual([]);
    links.completeLaunchPayment();
    links.completeLaunchPayment();
    expect(events).toEqual([`complete ${PAYMENT_ID}`]);
  });

  it("leaves a second launch without a return link to the app", () => {
    const { links, events } = launch({});
    events.length = 0;
    expect(links.fromSecondInstance(["parrot", "--hidden"])).toBe(false);
    expect(events).toEqual([]);
  });
});

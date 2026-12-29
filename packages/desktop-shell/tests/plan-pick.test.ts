import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BillingStatus } from "@space/shared/billingCheckout";
import { opensPaymentWindow, planMoveStart } from "../src/planPick";

const billing = (over: Partial<BillingStatus> = {}) =>
  ({ provider: "stancer", subscription: null, checkoutAllowed: true, checkoutBlockedReason: null, renewNow: null, paymentDeadline: null, founder: false, ...over }) as BillingStatus;
const running = billing({
  subscription: { live: true, cancelAtPeriodEnd: false } as BillingStatus["subscription"],
  checkoutAllowed: false,
  checkoutBlockedReason: "paid_period_running",
});
const starter = { plan: "tier1", addonCount: 0 } as const;

describe("opensPaymentWindow", () => {
  it("opens for what is paid now: a first plan and a move up", () => {
    expect(opensPaymentWindow(starter, { plan: "free", addonCount: 0 }, billing())).toBe(true);
    expect(opensPaymentWindow({ plan: "tier2", addonCount: 0 }, starter, running)).toBe(true);
    expect(opensPaymentWindow({ plan: "tier3", addonCount: 2 }, { plan: "tier3", addonCount: 1 }, running)).toBe(true);
  });

  it("stays closed for what costs nothing today", () => {
    expect(opensPaymentWindow({ plan: "free", addonCount: 0 }, starter, billing())).toBe(false);
    expect(opensPaymentWindow({ plan: "mini", addonCount: 0 }, starter, running)).toBe(false);
    expect(opensPaymentWindow(starter, starter, running)).toBe(false);
    expect(opensPaymentWindow({ plan: "tier3", addonCount: 0 }, { plan: "tier3", addonCount: 1 }, running)).toBe(false);
  });

  it("stays closed until payments open", () => {
    expect(opensPaymentWindow(starter, { plan: "free", addonCount: 0 }, billing({ provider: "prelaunch" } as Partial<BillingStatus>))).toBe(false);
  });
});

describe("planMoveStart", () => {
  const NOON = new Date(2027, 1, 10, 12);
  const at = (days: number, hour = 12) => new Date(2027, 1, 10 + days, hour).toISOString();
  const later = at(20);
  const free = { plan: "free", addonCount: 0 } as const;
  const RIGHT_AWAY = { startsAt: null, paidToday: false };
  const DUE = { startsAt: null, paidToday: true };
  beforeEach(() => void vi.useFakeTimers({ now: NOON }));
  afterEach(() => void vi.useRealTimers());

  it("is the end of the paid period, and right away without one", () => {
    expect(planMoveStart(starter, running, later)).toEqual({ startsAt: later, paidToday: false });
    expect(planMoveStart(starter, running, null)).toEqual(RIGHT_AWAY);
    expect(planMoveStart(starter, billing({ paymentDeadline: later }), later)).toEqual(RIGHT_AWAY);
    expect(planMoveStart(starter, billing({ provider: "prelaunch" } as Partial<BillingStatus>), later)).toEqual(RIGHT_AWAY);
  });

  // @bugfix @req ACCT-PLAN-19
  it("with an open return to free: a paid plan starts on the date the plan had before, Free on the extended one", () => {
    const open = { ...running, keepRenewsAt: at(3) };
    expect(planMoveStart(starter, open, later)).toEqual({ startsAt: at(3), paidToday: false });
    expect(planMoveStart(free, open, later)).toEqual({ startsAt: later, paidToday: false });
  });

  // @bugfix @req ACCT-PLAN-19
  it("says a paid plan is paid today when that date is over, also with a clock behind the server's", () => {
    // The server answers its own time once the date is over: a few minutes ahead of this clock here.
    for (const keepRenewsAt of [at(-3), NOON.toISOString(), new Date(NOON.getTime() + 5 * 60_000).toISOString()]) {
      const open = { ...running, keepRenewsAt };
      console.info("[plan-pick] due", keepRenewsAt, planMoveStart(starter, open, later));
      expect(planMoveStart(starter, open, later)).toEqual(DUE);
      expect(planMoveStart(free, open, later)).toEqual({ startsAt: later, paidToday: false });
    }
  });

  it("counts a renewal later the same day as paid today, and Free never", () => {
    expect(planMoveStart(starter, running, at(0, 23))).toEqual(DUE);
    expect(planMoveStart(starter, running, at(1, 0))).toEqual({ startsAt: at(1, 0), paidToday: false });
    expect(planMoveStart(free, running, at(0, 23))).toEqual({ startsAt: at(0, 23), paidToday: false });
    expect(planMoveStart(free, running, at(-1))).toEqual(RIGHT_AWAY);
  });
});

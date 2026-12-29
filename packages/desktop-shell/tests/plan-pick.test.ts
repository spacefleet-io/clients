import { describe, expect, it } from "vitest";
import type { BillingStatus } from "@space/shared/billingCheckout";
import { opensPaymentWindow, planMoveStartsAt } from "../src/planPick";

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

describe("planMoveStartsAt", () => {
  const later = new Date(Date.now() + 86_400_000).toISOString();
  it("is the end of the paid period, and right away without one", () => {
    expect(planMoveStartsAt(running, later)).toBe(later);
    expect(planMoveStartsAt(running, null)).toBeNull();
    expect(planMoveStartsAt(running, "2020-01-01T00:00:00.000Z")).toBeNull();
    expect(planMoveStartsAt(billing({ paymentDeadline: later }), later)).toBeNull();
  });
});

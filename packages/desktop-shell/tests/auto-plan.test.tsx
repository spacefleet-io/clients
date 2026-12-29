// @vitest-environment jsdom
/**
 * The automatic plan's switch under the plan cards and its one-time offer after the first import, shared by the website
 * and the two desktop apps (ACCT-SCALE-01/02/03).
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AutoScaleApi, AutoScaleState, BillingStatus } from "@space/shared/billingCheckout";
import { AutoPlanCard, type AutoPlanCardProps } from "../src/components/auto-plan-card";
import { AutoPlanOfferWindow, type AutoPlanOfferWindowProps } from "../src/components/auto-plan-offer-window";

const GIB = 1024 ** 3;
const ON: AutoScaleState = { billingPeriod: "monthly", enabledAt: "2026-12-01T00:00:00.000Z", mayStoreAbove1080p: false, declined: null };
const CARD = { brand: "visa", last4: "4242", expMonth: 12, expYear: 2030 };

const billing = (over: Record<string, unknown> = {}): BillingStatus =>
  ({ provider: "stancer", subscription: { live: true, card: CARD }, checkoutAllowed: true, founder: false, autoScaleOffered: true, autoScale: null, ...over }) as unknown as BillingStatus;
const makeApi = () => ({
  setAutoScale: vi.fn<AutoScaleApi["setAutoScale"]>(async () => ({ autoScale: ON })),
  makeAutoScaleRoom: vi.fn<AutoScaleApi["makeAutoScaleRoom"]>(async () => ({ result: "fits" })),
});
const at = (id: string) => screen.getByTestId(id);
const tickBoth = (prefix: string) => {
  fireEvent.click(at(`${prefix}-consent-terms`));
  fireEvent.click(at(`${prefix}-consent-start-now`));
};

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("AutoPlanCard", () => {
  const show = (over: Partial<AutoPlanCardProps> = {}) => {
    const api = makeApi();
    const props: AutoPlanCardProps = {
      language: "en",
      testIdPrefix: "p",
      billing: billing(),
      current: { plan: "tier1", addonCount: 0, billingPeriod: "monthly" },
      usedBytes: 32 * GIB,
      referralBonusBytes: 0,
      api,
      onChanged: vi.fn(),
      onPayOtherCard: vi.fn(),
      ...over,
    };
    render(<AutoPlanCard {...props} />);
    return { api, props };
  };

  it("@req ACCT-SCALE-01[web] is off until both boxes are ticked, then moves an over-full library at once", async () => {
    const { api, props } = show();
    expect(at("p-auto").dataset.on).toBe("false");
    fireEvent.click(at("p-auto-switch"));
    const turnOn = at("p-auto-turn-on") as HTMLButtonElement;
    expect(turnOn.disabled).toBe(true);
    fireEvent.click(at("p-auto-period-annual"));
    tickBoth("p-auto");
    expect(api.setAutoScale).not.toHaveBeenCalled();
    fireEvent.click(turnOn);
    await waitFor(() => expect(props.onChanged).toHaveBeenCalled());
    expect(api.setAutoScale).toHaveBeenCalledWith({ enabled: true, billingPeriod: "annual", acceptTerms: true, startNow: true });
    expect(api.makeAutoScaleRoom).toHaveBeenCalledWith(0);
  });

  it("@req ACCT-SCALE-01[web] asks for a paid plan first without a saved card, and hides while payments are closed", () => {
    show({ billing: billing({ subscription: null }) });
    fireEvent.click(at("p-auto-switch"));
    expect(at("p-auto-needs-card")).toBeTruthy();
    expect(screen.queryByTestId("p-auto-turn-on")).toBeNull();
    cleanup();
    show({ billing: billing({ autoScaleOffered: false }) });
    expect(screen.queryByTestId("p-auto")).toBeNull();
  });

  it.each<[string, "tier1" | "tier2" | "tier3", boolean, string]>([
    ["keeps Standard for a small library with 4K videos", "tier2", true, "You store 34.4 GB. 4K and 2K videos need Standard or more, so you stay on Standard."],
    ["announces Starter for the same library without them", "tier2", false, "Starter is enough"],
    ["announces Standard, not Starter, from Scale", "tier3", true, "Standard is enough"],
    ["changes nothing below Standard", "tier1", true, "Starter"],
  ])("@req ACCT-SCALE-01[web] %s", (_what, plan, mayStoreAbove1080p, text) => {
    show({ billing: billing({ autoScale: { ...ON, mayStoreAbove1080p } }), current: { plan, addonCount: 0, billingPeriod: "monthly" } });
    expect(at("p-auto-text").textContent).toContain(text);
  });

  it("switches off in one click and says when that failed", async () => {
    const { api, props } = show({ billing: billing({ autoScale: ON }) });
    api.setAutoScale.mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(at("p-auto-switch"));
    expect(await screen.findByTestId("p-auto-failed")).toBeTruthy();
    fireEvent.click(at("p-auto-switch"));
    await waitFor(() => expect(props.onChanged).toHaveBeenCalledTimes(2));
    expect(api.setAutoScale).toHaveBeenLastCalledWith({ enabled: false });
    expect(api.makeAutoScaleRoom).not.toHaveBeenCalled();
    expect(screen.queryByTestId("p-auto-failed")).toBeNull();
  });

  it("@req ACCT-SCALE-03[web] @req ACCT-SCALE-03[badger-desktop] says the card was refused and offers another one", () => {
    const declined = { at: "2026-12-20T00:00:00.000Z", reason: "refused", retryAt: "2026-12-21T00:00:00.000Z" };
    const { props } = show({ billing: billing({ autoScale: { ...ON, declined } }) });
    expect(at("p-auto-declined").textContent).toContain("21");
    fireEvent.click(at("p-auto-other-card"));
    expect(props.onPayOtherCard).toHaveBeenCalledWith({ plan: "tier2", addonCount: 0, billingPeriod: "monthly" });
  });
});

describe("AutoPlanOfferWindow", () => {
  const show = (over: Partial<AutoPlanOfferWindowProps> = {}) => {
    const api = makeApi();
    const props: AutoPlanOfferWindowProps = {
      app: "badger",
      language: "en",
      uploading: "Interstellar",
      readBilling: vi.fn(async () => billing()),
      readUsage: vi.fn(async () => ({
        storage: { plan: "tier1", storageAddonCount: 0, usedBytes: 2 * GIB, reservedBytes: 10 * GIB },
        pendingLocalBytes: 20 * GIB,
        billingPeriod: "monthly" as const,
      })),
      claimOffer: vi.fn(async () => ({ offer: true })),
      api,
      onClose: vi.fn(),
      ...over,
    };
    render(<AutoPlanOfferWindow {...props} />);
    return { api, props };
  };

  it("@req ACCT-SCALE-02[web] shows the plan going up and back down, and turns on only with both boxes", async () => {
    const { api, props } = show();
    await screen.findByTestId("auto-plan-offer-dialog");
    expect([0, 1, 2].map((step) => at(`auto-plan-offer-step-${step}`).dataset.plan)).toEqual(["tier1", "tier2", "tier1"]);
    // 32 GiB, and the examples beside it, as this computer counts them (STOR-UNIT-01).
    expect([0, 1, 2].map((step) => /[\d.]+ GB/.exec(at(`auto-plan-offer-step-${step}`).textContent ?? "")?.[0])).toEqual(["34.4 GB", "161 GB", "65 GB"]);
    const turnOn = at("auto-plan-offer-turn-on") as HTMLButtonElement;
    expect(turnOn.disabled).toBe(true);
    tickBoth("auto-plan-offer");
    api.setAutoScale.mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(turnOn);
    expect(await screen.findByTestId("auto-plan-offer-failed")).toBeTruthy();
    expect(props.onClose).not.toHaveBeenCalled();
    fireEvent.click(turnOn);
    await waitFor(() => expect(props.onClose).toHaveBeenCalledTimes(1));
    expect(api.setAutoScale).toHaveBeenLastCalledWith({ enabled: true, billingPeriod: "monthly", acceptTerms: true, startNow: true });
  });

  it("closes on No thanks without turning anything on", async () => {
    const { api, props } = show();
    fireEvent.click(await screen.findByTestId("auto-plan-offer-decline"));
    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(api.setAutoScale).not.toHaveBeenCalled();
  });

  const free = async () => ({
    storage: { plan: "free", storageAddonCount: 0, usedBytes: 0, reservedBytes: 0 },
    pendingLocalBytes: 0,
    billingPeriod: "monthly" as const,
  });
  it.each<[string, Partial<AutoPlanOfferWindowProps>]>([
    ["the server does not offer it", { readBilling: async () => billing({ autoScaleOffered: false }) }],
    ["it is already on", { readBilling: async () => billing({ autoScale: ON }) }],
    ["there is no saved card", { readBilling: async () => billing({ subscription: null }) }],
    ["the plan is Free", { readUsage: free }],
    ["the storage cannot be read", { readUsage: () => Promise.reject(new Error("offline")) }],
  ])("keeps the one offer for later when %s", async (_why, over) => {
    const { props } = show(over);
    await waitFor(() => expect(props.onClose).toHaveBeenCalledTimes(1));
    expect(props.claimOffer).not.toHaveBeenCalled();
    expect(screen.queryByTestId("auto-plan-offer-dialog")).toBeNull();
  });

  it("shows nothing when the account already had its offer", async () => {
    const { props } = show({ claimOffer: vi.fn(async () => ({ offer: false })) });
    await waitFor(() => expect(props.onClose).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId("auto-plan-offer-dialog")).toBeNull();
  });
});

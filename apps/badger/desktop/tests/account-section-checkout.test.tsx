// @vitest-environment jsdom
// @req ACCT-PLAN-09[badger-desktop] @req WEB-LEGAL-18[badger-desktop] @req ACCT-INV-03[badger-desktop] @req ACCT-PAY-01 @req ACCT-PLAN-08 @req ACCT-PLAN-11 (also covers ACCT-PLAN-07/12, whose applies list does not hold badger-desktop)
/**
 * Settings → Account takes payment through the API and Stancer's hosted page (ACCT-PAY-01): a paid
 * plan opens the hosted page in the system browser (the main process turns `window.open` into
 * `shell.openExternal`), the screen waits for the payment's result and refreshes the plan without a
 * restart; a refused or cancelled payment says so; back to free shows when the paid plan ends. During a
 * paid period the server decides (ACCT-PLAN-07/08/12): a move down or a period switch is booked and shown
 * with its date, a move up pays the prorated difference on the hosted page, a plan the library does not
 * fit is refused with the amount to remove, and choosing the current plan again drops the booking; a
 * held renewal is announced with its charge date (ACCT-PLAN-11). Every billing status below is one the
 * API can answer. The real shared plan change (`@space/shared/billingCheckout`, `usePlanChange`) runs;
 * only `@/api` is faked.
 */
import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const SUITE = "account-section-checkout";

const api = vi.hoisted(() => ({
  getSubscription: vi.fn(),
  getAccountStorage: vi.fn(),
  getSponsorships: vi.fn(),
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
  updateSubscription: vi.fn(),
  getMe: vi.fn(),
  getBillingStatus: vi.fn(),
  startCheckout: vi.fn(),
  getCheckoutQuote: vi.fn(),
  completeStancerPayment: vi.fn(),
  getGuarantee: vi.fn(),
  finishGuaranteeFree: vi.fn(),
  getAccountOverQuotaTitles: vi.fn(),
}));
const auth = vi.hoisted(() => ({ setUser: vi.fn() }));
/** Stable, like the real context value: the panels read again whenever a function changes. */
const library = vi.hoisted(() => ({ getTitlesAbove1080p: vi.fn(), fetchMediaDetails: vi.fn() }));
const libraryData = vi.hoisted(() => ({ media: [{ id: "m1" }] }));

vi.mock("@/lib/libraryContext", () => ({
  useOptionalLibraryActions: () => library,
  useLibraryActions: () => library,
  useLibraryData: () => libraryData,
}));
const profileDeps = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/components/profiles/profileScreenDeps", () => ({ useProfileScreenDeps: () => profileDeps.current }));
vi.mock("@/lib/useClientConfig", () => ({ useClientConfig: () => ({}) }));
// Imported here because vi.mock runs before the static imports below are ready.
vi.mock("@/api", async () => ({ ...api, ApiError: (await import("@space/sdk")).ApiError }));
vi.mock("@/auth", () => ({
  useAuth: () => ({ token: "tok-1", user: { id: "u1", preferences: {} }, setUser: auth.setUser }),
}));
// `t` and `i18n` must be referentially stable: the section re-fetches whenever `t` changes.
const i18n = vi.hoisted(() => ({
  t: (key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key),
  i18n: { language: "en" },
}));
vi.mock("react-i18next", () => ({ useTranslation: () => i18n }));
vi.mock("@space/ui", () => ({
  cn: (...classes: unknown[]) => classes.filter(Boolean).join(" "),
  Button: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { size?: string; variant?: string }) => {
    const { size: _size, variant: _variant, ...rest } = props;
    return <button {...rest}>{children}</button>;
  },
  Switch: ({ checked, onCheckedChange }: { checked: boolean; onCheckedChange: (checked: boolean) => void }) => (
    <button role="switch" aria-checked={checked} onClick={() => onCheckedChange(!checked)} />
  ),
  // The dialog renders its content only while open, like the real one; no portal in jsdom.
  Dialog: ({ open, children }: { open?: boolean; children?: React.ReactNode }) => (open ? <div role="dialog">{children}</div> : null),
  DialogContent: ({ children, ...props }: { children?: React.ReactNode }) => <div {...props}>{children}</div>,
  DialogHeader: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  DialogFooter: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children }: { children?: React.ReactNode }) => <h2>{children}</h2>,
  DialogDescription: ({ children, ...props }: { children?: React.ReactNode }) => <p {...props}>{children}</p>,
}));
vi.mock("@space/desktop-shell/components", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@space/desktop-shell/components")>()),
  AccountStorageCard: () => <div />,
}));
vi.mock("../src/renderer/src/components/settings/kit", () => ({
  SettingHint: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  SettingPanel: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  SettingRow: ({ title, control }: { title?: React.ReactNode; control?: React.ReactNode }) => <div>{title}{control}</div>,
}));

import { ApiError } from "@space/sdk";
import AccountSection from "../src/renderer/src/components/settings/sections/AccountSection";
import { announcePlanChanged } from "@space/shared/billingCheckout";
import { formatLocalizedStorage } from "@space/shared/format";
import { formatAccessDate } from "@space/shared/effectiveAccess";
import { NO_LIBRARY_MOVES, createProfileStore } from "@space/shared/profileStore";
import type { ApiProfile } from "@space/shared/profiles";

const HOSTED_URL = "https://payment.stancer.com/ptest_1/pi_desktop";
/** Always ahead: once it passes, the account reads as unpaid instead. */
const PAID_UNTIL = new Date(Date.now() + 14 * 86_400_000).toISOString();
const PAID_ACCESS = {
  state: "paid",
  paidUntil: PAID_UNTIL,
  billingPeriod: "monthly",
  wipeAt: null,
  qosTier: "paid",
};
const FREE_ACCESS = { state: "free", paidUntil: null, billingPeriod: null, wipeAt: null, qosTier: "free" };
const CARD = { brand: "visa", last4: "4242", expMonth: 12, expYear: 2030 };
/** Free account under Stancer: the first payment is allowed. */
const STATUS_FREE = { provider: "stancer", checkoutAllowed: true, checkoutBlockedReason: null, subscription: null };
const STATUS_STANDIN = { provider: "standin", checkoutAllowed: false, checkoutBlockedReason: "billing_provider_standin", subscription: null };
/** A paid period runs and renews. */
const STATUS_RENEWING = {
  provider: "stancer",
  checkoutAllowed: false,
  checkoutBlockedReason: "paid_period_running",
  subscription: { cancelAtPeriodEnd: false, live: true, card: CARD },
};
/** A paid period runs but ends after "back to free": not live, and still no checkout. */
const STATUS_ENDING = {
  provider: "stancer",
  checkoutAllowed: false,
  checkoutBlockedReason: "paid_period_running",
  subscription: { cancelAtPeriodEnd: true, live: false, card: CARD },
};
/** A granted paid period (no card on file): not live, and still no checkout. */
const STATUS_GRANTED = { provider: "stancer", checkoutAllowed: false, checkoutBlockedReason: "paid_period_running", subscription: null };
/** The period ended and its renewal is being charged. */
const STATUS_RENEWAL_PENDING = {
  provider: "stancer",
  checkoutAllowed: false,
  checkoutBlockedReason: "renewal_pending",
  subscription: { cancelAtPeriodEnd: false, live: false, card: CARD },
};
const subscription = (plan: string, access?: typeof PAID_ACCESS) => ({
  plan,
  storageLimitGb: plan === "free" ? 10 : 100,
  storageUsedGb: 1,
  storageAddonCount: 0,
  ...(access ? { access } : {}),
});

const GIB = 1024 ** 3;
const guarantee = (over: Record<string, unknown> = {}) => ({
  covered: [],
  withdrawal: null,
  usedBytes: 0,
  freeLimitBytes: 10 * GIB,
  bytesToRemove: 0,
  creditCents: 0,
  ...over,
});
const OPEN_REQUEST = { id: "wd_1", requestedAt: "2026-12-20T10:00:00.000Z", deadlineAt: PAID_UNTIL, finishedAt: null, lastError: null };
const ABOVE_1080P = [
  { id: "m1", title: "Dune", episodes: [] },
  { id: "m2", title: "Lodgers", episodes: [{ season: 1, episode: 2 }, { season: 1, episode: 3 }] },
];

/** Anna, and Ben with `count` 2, on a real profile store with a fake server; returns the server's delete call. */
async function withProfiles(count: 1 | 2) {
  const profile = (id: string, name: string, day: number) =>
    ({ id, name, avatar: 0, avatarId: "fox", isMain: id === "a", features: {}, createdAt: `2026-01-0${day}T00:00:00.000Z` }) as unknown as ApiProfile;
  let server = [profile("a", "Anna", 1), profile("b", "Ben", 2)].slice(0, count);
  const remove = vi.fn(async (_token: string, id: string) => {
    server = server.filter((entry) => entry.id !== id);
    return { profiles: server, maxProfiles: 5 };
  });
  const saved = new Map<string, string>();
  const log = (event: string, data: Record<string, unknown>) => console.info(`[${SUITE}] ${event}`, JSON.stringify(data));
  const store = createProfileStore({
    storage: {
      getItem: async (key) => saved.get(key) ?? null,
      setItem: async (key, value) => void saved.set(key, value),
      removeItem: async (key) => void saved.delete(key),
    },
    api: { list: async () => ({ profiles: server, maxProfiles: 5 }), create: vi.fn(), update: vi.fn(), remove },
    applyScope: () => undefined,
    log,
  });
  await store.startSession({ userId: "u1", token: "tok-1", askEveryStart: true });
  await store.selectProfile("a");
  profileDeps.current = { store, deleteProfile: (id: string) => store.deleteProfile(id, NO_LIBRARY_MOVES), log, t: i18n.t };
  return remove;
}

describe("AccountSection checkout (ACCT-PAY-01)", () => {
  let container: HTMLDivElement;
  let root: Root;
  let openSpy: ReturnType<typeof vi.fn>;

  const flush = async () => {
    for (let i = 0; i < 6; i += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  };
  const mount = async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(<AccountSection />);
    });
    await flush();
  };
  const byTestId = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const planButton = (plan: string) => byTestId(`account-plan-choose-${plan}`) as HTMLButtonElement | null;
  const click = async (element: HTMLElement | null, label: string) => {
    if (!element) {
      dump(`missing:${label}`);
      throw new Error(`[${SUITE}] nothing to click: ${label}`);
    }
    console.info(`[${SUITE}] click ${label}`);
    await act(async () => element.click());
    await flush();
  };
  const switchPeriod = () => click(byTestId("account-plan-period-annual"), "yearly");
  const terms = () => byTestId("import-quota-consent-terms") as HTMLInputElement;
  const startNow = () => byTestId("import-quota-consent-start-now") as HTMLInputElement;
  const payButton = () => byTestId("import-quota-upgrade") as HTMLButtonElement;
  /** Chooses the plan, then goes through what opens: the payment window (both boxes, WEB-LEGAL-18) or the small confirmation. */
  const choosePlan = async (plan: string) => {
    await click(planButton(plan), `${plan} (choose)`);
    if (payButton()) {
      if (terms()) {
        await click(terms(), "terms box");
        await click(startNow(), "start-now box");
      }
      await click(payButton(), `${plan} (pay)`);
    } else if (byTestId("account-plan-move-confirm")) {
      await click(byTestId("account-plan-move-confirm"), `${plan} (confirm)`);
    }
  };
  /** The user comes back from the browser: the payment is checked again. */
  const backFromBrowser = async () => {
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await flush();
  };
  const dump = (label: string) => {
    console.info(
      `[${SUITE}:${label}] buttons`,
      Array.from(container.querySelectorAll("button")).map(
        (b) => `${b.dataset.testid ?? "?"}=${b.textContent}${b.disabled ? " (disabled)" : ""}`,
      ),
    );
    console.info(`[${SUITE}:${label}] message=${byTestId("account-plan-message")?.textContent ?? "-"}`);
    console.info(`[${SUITE}:${label}] window=${byTestId("import-quota-dialog")?.textContent ?? "-"}`);
    console.info(`[${SUITE}:${label}] unavailable=${byTestId("account-plans-unavailable")?.textContent ?? "-"}`);
    console.info(`[${SUITE}:${label}] api calls`, Object.fromEntries(Object.entries(api).map(([k, fn]) => [k, fn.mock.calls])));
  };

  beforeEach(async () => {
    Object.values(api).forEach((fn) => fn.mockReset());
    auth.setUser.mockReset();
    await withProfiles(1);
    openSpy = vi.fn(() => null);
    window.open = openSpy as unknown as typeof window.open;
    api.getSubscription.mockResolvedValue(subscription("free"));
    api.getAccountStorage.mockResolvedValue(null);
    api.getSponsorships.mockResolvedValue({ sponsorCode: null, sponsorships: [] });
    api.getSettings.mockResolvedValue({ preferences: {} });
    api.getMe.mockResolvedValue({ user: { id: "u1", plan: "free" }, access: FREE_ACCESS });
    api.getBillingStatus.mockResolvedValue(STATUS_FREE);
    api.startCheckout.mockResolvedValue({ url: HOSTED_URL, paymentId: "pay_1" });
    api.getCheckoutQuote.mockRejectedValue(new Error("no quote"));
    api.completeStancerPayment.mockResolvedValue({ outcome: "pending" });
    api.getGuarantee.mockResolvedValue(guarantee());
    api.getAccountOverQuotaTitles.mockResolvedValue({ atRisk: [], refund: null });
    library.getTitlesAbove1080p.mockReset();
    library.getTitlesAbove1080p.mockResolvedValue([]);
  });
  afterEach((context) => {
    if (context.task.result?.state === "fail") dump("failure");
    act(() => root.unmount());
    container.remove();
  });

  it("ACCT-INV-03: the Billing block opens the website's Plan & billing page, where the invoices and the guarantee are", async () => {
    await mount();
    expect(openSpy).not.toHaveBeenCalled();
    await click(byTestId("account-billing-website"), "billing on the website");
    expect(openSpy.mock.calls).toEqual([["https://spacefleet.io/en/account/billing", "_blank", "noopener,noreferrer"]]);
  });

  it("ACCT-SCALE-01: shows the new plan when the plan moved outside this page, during an import", async () => {
    api.getSubscription.mockResolvedValue(subscription("tier1", PAID_ACCESS));
    api.getBillingStatus.mockResolvedValue(STATUS_RENEWING);
    await mount();
    expect([planButton("tier1")?.disabled, planButton("tier2")?.disabled]).toEqual([true, false]);
    api.getSubscription.mockResolvedValue(subscription("tier2", PAID_ACCESS));
    await act(async () => announcePlanChanged());
    await flush();
    expect([planButton("tier1")?.disabled, planButton("tier2")?.disabled]).toEqual([false, true]);
  });

  it("WEB-LEGAL-18: paying stays closed until both boxes are ticked, a move to Free has none, and the ticks are asked again next time", async () => {
    api.getSubscription.mockResolvedValue(subscription("tier1", PAID_ACCESS));
    api.getBillingStatus.mockResolvedValue(STATUS_RENEWING);
    await mount();
    expect(terms()).toBeNull();
    await click(planButton("tier2"), "tier2 (choose)");
    dump("unticked");
    expect([terms().checked, startNow().checked]).toEqual([false, false]);
    expect(byTestId("import-quota-consent")?.querySelector("a")?.getAttribute("href")).toMatch(/^https:\/\/.+\/en\/terms\/$/);
    expect(payButton().disabled).toBe(true);
    await click(terms(), "terms box");
    expect(payButton().disabled).toBe(true);
    await click(startNow(), "start-now box");
    expect(payButton().disabled).toBe(false);
    await click(terms(), "terms box (untick)");
    expect(payButton().disabled).toBe(true);
    await click(byTestId("import-quota-cancel"), "not now");
    expect(byTestId("import-quota-dialog")).toBeNull();

    await click(planButton("free"), "free (choose)");
    expect(byTestId("account-plan-move")?.dataset.plan).toBe("free");
    expect(terms()).toBeNull();
    expect(byTestId("account-plan-move")?.querySelector("input")).toBeNull();
    await click(byTestId("account-plan-move-cancel"), "cancel the move");

    await click(planButton("tier2"), "tier2 (choose again)");
    expect([terms().checked, startNow().checked]).toEqual([false, false]);
    expect(api.updateSubscription).not.toHaveBeenCalled();
    expect(api.startCheckout).not.toHaveBeenCalled();
  });

  it.each(["free", "mini", "tier1"])("ACCT-PLAN-09: a move down to %s is refused with the videos above 1080p, and goes on once they are gone", async (plan) => {
    api.getSubscription.mockResolvedValue(subscription("tier2", PAID_ACCESS));
    api.getBillingStatus.mockResolvedValue(STATUS_RENEWING);
    api.updateSubscription.mockResolvedValue({ user: { id: "u1" }, outcome: "booked", effectiveAt: PAID_UNTIL });
    library.getTitlesAbove1080p.mockResolvedValue(ABOVE_1080P);
    await mount();
    await choosePlan(plan);
    dump("refused");
    expect(byTestId("account-plan-move")).toBeNull();
    expect(byTestId("import-quota-dialog")).toBeNull();
    expect(byTestId("account-plan-message")?.textContent).toBe(`account.above1080p.refused {"plan":"account.plans.${plan}.title"}`);
    expect(Array.from(byTestId("above-1080p-list")?.querySelectorAll("li") ?? []).map((li) => li.textContent)).toEqual([
      "Dune",
      "Lodgers S01E02, S01E03",
    ]);
    expect(api.updateSubscription).not.toHaveBeenCalled();

    library.getTitlesAbove1080p.mockResolvedValue([]);
    await choosePlan(plan);
    dump("cleared");
    expect(byTestId("above-1080p-list")).toBeNull();
    expect(api.updateSubscription).toHaveBeenCalledTimes(1);
  });

  it("ACCT-PLAN-09: a move down is refused while the library cannot be read", async () => {
    api.getSubscription.mockResolvedValue(subscription("tier2", PAID_ACCESS));
    api.getBillingStatus.mockResolvedValue(STATUS_RENEWING);
    library.getTitlesAbove1080p.mockRejectedValue(new Error("library still loading"));
    await mount();
    await choosePlan("free");
    expect(byTestId("account-plan-message")?.textContent).toBe('account.above1080p.unreadable {"plan":"account.plans.free.title"}');
    expect(api.updateSubscription).not.toHaveBeenCalled();
  });

  it("ACCT-PLAN-09: Scale to Standard, and a move up from Free, are not checked", async () => {
    library.getTitlesAbove1080p.mockResolvedValue(ABOVE_1080P);
    await mount();
    await choosePlan("mini");
    expect(api.startCheckout).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
    container.remove();

    api.getSubscription.mockResolvedValue(subscription("tier3", PAID_ACCESS));
    api.getBillingStatus.mockResolvedValue(STATUS_RENEWING);
    api.updateSubscription.mockResolvedValue({ user: { id: "u1" }, outcome: "booked", effectiveAt: PAID_UNTIL });
    await mount();
    await choosePlan("tier2");
    expect(api.updateSubscription).toHaveBeenCalledTimes(1);
    expect(library.getTitlesAbove1080p).not.toHaveBeenCalled();
  });

  it("back to free under the guarantee: lists what must go, and offers the refund only once size and quality are clear", async () => {
    api.getSubscription.mockResolvedValue(subscription("tier2", PAID_ACCESS));
    api.getBillingStatus.mockResolvedValue(STATUS_RENEWING);
    api.getGuarantee.mockResolvedValue(guarantee({ withdrawal: OPEN_REQUEST, bytesToRemove: 5 * GIB }));
    await mount();
    expect(byTestId("back-to-free-remove")).not.toBeNull();
    expect(byTestId("back-to-free-finish")).toBeNull();
    act(() => root.unmount());
    container.remove();

    api.getGuarantee.mockResolvedValue(guarantee({ withdrawal: OPEN_REQUEST }));
    library.getTitlesAbove1080p.mockResolvedValue(ABOVE_1080P);
    await mount();
    expect(byTestId("back-to-free-above-1080p")?.textContent).toContain("Dune");
    expect(byTestId("back-to-free-finish")).toBeNull();
    act(() => root.unmount());
    container.remove();

    library.getTitlesAbove1080p.mockRejectedValue(new Error("library still loading"));
    await mount();
    expect(byTestId("back-to-free-unreadable")).not.toBeNull();
    expect(byTestId("back-to-free-finish")).toBeNull();
    library.getTitlesAbove1080p.mockResolvedValue([]);
    await click(byTestId("back-to-free-unreadable")?.querySelector("button") ?? null, "check again");
    api.finishGuaranteeFree.mockResolvedValue({ completed: true, guarantee: guarantee() });
    await click(byTestId("back-to-free-finish"), "finish");
    dump("finished");
    expect(api.finishGuaranteeFree).toHaveBeenCalledWith("tok-1");
    expect(byTestId("back-to-free-done")).not.toBeNull();
  });

  // @req ACCT-PLAN-19[badger-desktop]
  it("ACCT-PLAN-19: booking a smaller plan takes the back-to-free notice away without a restart", async () => {
    api.getSubscription.mockResolvedValue(subscription("tier3", PAID_ACCESS));
    api.getBillingStatus.mockResolvedValue(STATUS_RENEWING);
    api.getGuarantee.mockResolvedValue(guarantee({ withdrawal: OPEN_REQUEST }));
    api.updateSubscription.mockImplementation(async () => {
      api.getGuarantee.mockResolvedValue(guarantee());
      return { user: { id: "u1" }, outcome: "booked", effectiveAt: PAID_UNTIL };
    });
    await mount();
    expect(byTestId("back-to-free")).not.toBeNull();
    await choosePlan("tier2");
    dump("booked");
    expect(api.updateSubscription).toHaveBeenCalledTimes(1);
    expect(byTestId("back-to-free")).toBeNull();
  });

  it("ACCT-PLAN-10: back to free names the titles the server deletes at the deadline; without the list the amount still shows", async () => {
    api.getSubscription.mockResolvedValue(subscription("tier2", PAID_ACCESS));
    api.getBillingStatus.mockResolvedValue(STATUS_RENEWING);
    api.getGuarantee.mockResolvedValue(guarantee({ withdrawal: OPEN_REQUEST, bytesToRemove: 5 * GIB }));
    library.fetchMediaDetails.mockResolvedValue({
      id: "m1",
      title: "Arrival",
      type: "movie",
      episodes: [],
      files: [],
      formats: [{ fileId: null, initKey: "media/pl-arrival/init.mp4", chunks: [{ key: "media/pl-arrival/chunk-0.m4s" }] }],
      audioTracks: [],
      subtitleTracks: [],
    });
    api.getAccountOverQuotaTitles.mockResolvedValue({
      atRisk: [],
      refund: {
        deadlineAt: PAID_UNTIL,
        excessBytes: 5 * GIB,
        atRisk: [{ placementId: "pl-arrival", bytes: 5 * GIB, createdAt: "2026-12-01T00:00:00.000Z" }],
        remainingOverBytes: 0,
      },
    });
    await mount();
    dump("titles to delete");
    const list = byTestId("back-to-free-at-risk");
    expect(list?.textContent).toContain("Arrival");
    expect(list?.textContent).toContain(formatAccessDate(PAID_UNTIL, "en"));
    expect(byTestId("over-quota-download-pl-arrival")).not.toBeNull();
    act(() => root.unmount());
    container.remove();

    api.getAccountOverQuotaTitles.mockRejectedValue(new Error("offline"));
    await mount();
    expect(byTestId("back-to-free-remove")).not.toBeNull();
    expect(byTestId("back-to-free-at-risk")).toBeNull();
  });

  it("back to free: a 4K video added since stops the refund, a refusal for size shows the size, an unreachable bank says it retries", async () => {
    api.getSubscription.mockResolvedValue(subscription("tier2", PAID_ACCESS));
    api.getBillingStatus.mockResolvedValue(STATUS_RENEWING);
    api.getGuarantee.mockResolvedValue(guarantee({ withdrawal: OPEN_REQUEST }));
    await mount();
    api.finishGuaranteeFree.mockRejectedValueOnce(new ApiError(503, { error: "billing_unavailable" }));
    await click(byTestId("back-to-free-finish"), "finish (bank down)");
    expect(byTestId("back-to-free-message")?.textContent).toBe("account.backToFree.finishRetry");

    api.finishGuaranteeFree.mockRejectedValueOnce(new ApiError(409, { error: "library_too_big" }));
    api.getGuarantee.mockResolvedValue(guarantee({ withdrawal: OPEN_REQUEST, bytesToRemove: 5 * GIB }));
    await click(byTestId("back-to-free-finish"), "finish (too big)");
    expect(byTestId("back-to-free-remove")).not.toBeNull();
    expect(byTestId("back-to-free-finish")).toBeNull();
    act(() => root.unmount());
    container.remove();

    api.getGuarantee.mockResolvedValue(guarantee({ withdrawal: OPEN_REQUEST }));
    await mount();
    api.finishGuaranteeFree.mockClear();
    library.getTitlesAbove1080p.mockResolvedValue(ABOVE_1080P);
    await click(byTestId("back-to-free-finish"), "finish (4K added)");
    expect(api.finishGuaranteeFree).not.toHaveBeenCalled();
    expect(byTestId("above-1080p-list")?.textContent).toContain("Dune");
  });

  it("WEB-LEGAL-18: before payments open no box shows and a paid plan stays open", async () => {
    api.getBillingStatus.mockResolvedValue({ ...STATUS_STANDIN, provider: "prelaunch", checkoutBlockedReason: "payments_not_open" });
    await mount();
    await click(planButton("tier2"), "tier2 (choose)");
    expect(byTestId("account-prelaunch-confirm")).not.toBeNull();
    expect(container.querySelector('input[type="checkbox"]')).toBeNull();
    expect((byTestId("account-prelaunch-confirm-start") as HTMLButtonElement).disabled).toBe(false);
  });

  it("opens Stancer's hosted page, waits, and shows the paid plan without a restart", async () => {
    await mount();
    await choosePlan("tier2");
    dump("waiting");
    expect(api.startCheckout).toHaveBeenCalledWith("tok-1", { plan: "tier2", billingPeriod: "monthly", addonCount: 0, lang: "en", acceptTerms: true, startNow: true, returnApp: "badger", stripePage: "hosted" });
    expect(api.updateSubscription).not.toHaveBeenCalled();
    expect(openSpy).toHaveBeenCalledWith(HOSTED_URL, "_blank", "noopener,noreferrer");
    expect(byTestId("import-quota-payment-waiting")).not.toBeNull();

    // The user pays in the browser and comes back: the payment is paid, the plan is tier2.
    api.completeStancerPayment.mockResolvedValue({ outcome: "paid" });
    api.getSubscription.mockResolvedValue(subscription("tier2", PAID_ACCESS));
    api.getMe.mockResolvedValue({ user: { id: "u1", plan: "tier2" }, access: PAID_ACCESS });
    api.getBillingStatus.mockResolvedValue(STATUS_RENEWING);
    await backFromBrowser();
    dump("paid");

    expect(api.completeStancerPayment).toHaveBeenCalledWith("tok-1", "pay_1");
    expect(byTestId("import-quota-payment-waiting")).toBeNull();
    expect(byTestId("import-quota-paid-import")?.textContent).toBe("Back to my account");
    expect(auth.setUser).toHaveBeenCalledWith({ id: "u1", plan: "tier2", access: PAID_ACCESS });
    // The page behind already follows, and stays once the window closes.
    expect(planButton("tier2")?.textContent).toBe("Current plan");
    await click(byTestId("import-quota-paid-import"), "back to my account");
    expect(byTestId("import-quota-dialog")).toBeNull();
    expect(container.textContent).toContain("account.plans.tier2.title");
  });

  it("checks the payment when the window gets the focus back, and says a refused card was not charged", async () => {
    await mount();
    await choosePlan("tier1");
    api.completeStancerPayment.mockResolvedValue({ outcome: "refused" });
    await backFromBrowser();
    dump("refused");
    expect(byTestId("import-quota-error")?.textContent).toBe("account.subscription.paymentRefused");
    expect(api.getMe).not.toHaveBeenCalled();
    expect(planButton("free")?.textContent).toBe("Current plan");
  });

  it("says a cancelled payment was not charged", async () => {
    await mount();
    await choosePlan("tier1");
    api.completeStancerPayment.mockResolvedValue({ outcome: "canceled" });
    await backFromBrowser();
    expect(byTestId("import-quota-error")?.textContent).toBe("account.subscription.paymentCancelled");
  });

  it("opens the payment page again, and stops waiting on request", async () => {
    await mount();
    await choosePlan("tier1");
    await click(byTestId("import-quota-payment-reopen"), "reopen");
    expect(openSpy).toHaveBeenCalledTimes(2);
    await click(byTestId("import-quota-payment-stop"), "stop");
    expect(byTestId("import-quota-payment-waiting")).toBeNull();
    expect(byTestId("import-quota-error")).toBeNull();
    expect(payButton()).not.toBeNull();
  });

  it("says payments are unavailable when the API cannot reach Stancer", async () => {
    api.startCheckout.mockRejectedValue(new Error("billing_unavailable"));
    await mount();
    await choosePlan("tier3");
    expect(openSpy).not.toHaveBeenCalled();
    expect(byTestId("import-quota-error")?.textContent).toBe("account.subscription.paymentsUnavailable");
  });

  it("with the stand-in provider, applies the plan directly (nothing charged, no browser)", async () => {
    api.getBillingStatus.mockResolvedValue(STATUS_STANDIN);
    api.updateSubscription.mockResolvedValue({ user: { id: "u1" }, outcome: "applied" });
    await mount();
    await choosePlan("tier1");
    expect(api.updateSubscription).toHaveBeenCalledWith("tok-1", "tier1", { billingPeriod: "monthly", addonCount: 0 });
    expect(api.startCheckout).not.toHaveBeenCalled();
    expect(openSpy).not.toHaveBeenCalled();
    expect(byTestId("import-quota-paid-import")).not.toBeNull();
  });

  const STATUS_PRELAUNCH = { ...STATUS_STANDIN, provider: "prelaunch", renewNow: null, paymentDeadline: null, founder: false };

  // @req ACCT-PAY-07
  it("before payments open: says so, asks first for a paid plan, then applies it directly with no checkout", async () => {
    api.getBillingStatus.mockResolvedValue(STATUS_PRELAUNCH);
    api.updateSubscription.mockResolvedValue({ user: { id: "u1" }, outcome: "applied" });
    await mount();
    expect(byTestId("account-payments-not-open")?.textContent).toBe("account.subscription.paymentsNotOpen");
    await choosePlan("tier2");
    const dialog = byTestId("account-prelaunch-confirm");
    console.info("[account-section-checkout:prelaunch] dialog", dialog?.textContent);
    expect(dialog).not.toBeNull();
    expect(byTestId("account-prelaunch-confirm-free")?.textContent).toBe(
      'account.subscription.prelaunchConfirm.free {"plan":"Standard"}',
    );
    expect(byTestId("account-prelaunch-confirm-email")?.textContent).toBe("account.subscription.prelaunchConfirm.emailMonth");
    expect(api.updateSubscription).not.toHaveBeenCalled();
    await click(byTestId("account-prelaunch-confirm-start"), "prelaunch start");
    console.info("[account-section-checkout:prelaunch] update", api.updateSubscription.mock.calls[0]);
    expect(byTestId("account-prelaunch-confirm")).toBeNull();
    expect(api.updateSubscription).toHaveBeenCalledWith("tok-1", "tier2", { billingPeriod: "monthly", addonCount: 0 });
    expect(api.startCheckout).not.toHaveBeenCalled();
    expect(openSpy).not.toHaveBeenCalled();
  });

  // @req ACCT-PAY-07
  it("before payments open: \"Choose another plan\" applies nothing, and the founders sentence shows only for a founder", async () => {
    api.getBillingStatus.mockResolvedValue({ ...STATUS_PRELAUNCH, founder: true });
    await mount();
    await choosePlan("tier1");
    console.info("[account-section-checkout:prelaunch] founder dialog", byTestId("account-prelaunch-confirm-email")?.textContent);
    expect(byTestId("account-prelaunch-confirm-email")?.textContent).toBe(
      "account.subscription.prelaunchConfirm.emailMonth account.subscription.prelaunchConfirm.founder",
    );
    await click(byTestId("account-prelaunch-confirm-cancel"), "prelaunch cancel");
    expect(byTestId("account-prelaunch-confirm")).toBeNull();
    expect(api.updateSubscription).not.toHaveBeenCalled();
    expect(api.startCheckout).not.toHaveBeenCalled();
    act(() => root.unmount());
    container.remove();

    api.getBillingStatus.mockResolvedValue({ ...STATUS_PRELAUNCH, founder: null });
    await mount();
    await choosePlan("tier1");
    console.info("[account-section-checkout:prelaunch] unknown-founder dialog", byTestId("account-prelaunch-confirm-email")?.textContent);
    expect(byTestId("account-prelaunch-confirm-email")?.textContent).toBe("account.subscription.prelaunchConfirm.emailMonth");
  });

  // @req ACCT-PAY-07
  it("before payments open: a paid plan reads the three-line note, and moving to Free asks once, with no word of paying", async () => {
    api.getBillingStatus.mockResolvedValue(STATUS_PRELAUNCH);
    api.getSubscription.mockResolvedValue({ ...subscription("tier2"), billingPeriod: "annual" });
    api.updateSubscription.mockResolvedValue({ user: { id: "u1" }, outcome: "applied" });
    await mount();
    const note = byTestId("account-payments-not-open");
    console.info("[account-section-checkout:prelaunch] paid note", note?.outerHTML);
    expect(Array.from(note!.querySelectorAll("p")).map((p) => p.textContent)).toEqual([
      'account.subscription.prelaunchNote.free {"plan":"account.plans.tier2.title"}',
      "account.subscription.prelaunchNote.emailYear",
      "account.subscription.prelaunchNote.unpaid",
    ]);
    await choosePlan("free");
    expect(byTestId("account-plan-move")).toBeNull();
    expect(byTestId("account-prelaunch-confirm")).toBeNull();
    expect(api.updateSubscription).toHaveBeenCalledWith("tok-1", "free", { billingPeriod: "annual", addonCount: 0 });
  });

  // @req ACCT-PAY-07
  it("payments open with a deadline: says the plan is free until the deadline, never paid until", async () => {
    // A deadline still ahead: once it passes, the account reads as unpaid instead (a fixed date here broke on 2026-11-26).
    const DEADLINE = new Date(Date.now() + 14 * 86_400_000).toISOString();
    api.getBillingStatus.mockResolvedValue({
      ...STATUS_FREE,
      renewNow: { reason: "payments_open", cardExpired: false },
      paymentDeadline: DEADLINE,
      founder: null,
    });
    api.getSubscription.mockResolvedValue({ ...subscription("tier1", { ...PAID_ACCESS, paidUntil: DEADLINE }), billingPeriod: "monthly" });
    await mount();
    const notice = byTestId("account-access-notice");
    console.info("[account-section-checkout:grace] notice", notice?.textContent);
    expect(notice?.textContent).toBe(
      `account.subscription.freeUntilMonth ${JSON.stringify({ date: formatAccessDate(DEADLINE, "en"), plan: "account.plans.tier1.title" })}`,
    );
    expect(container.textContent).not.toContain("account.subscription.paidUntil");
    expect(container.textContent).not.toContain("account.subscription.endsOn");
    expect(byTestId("account-payments-not-open")).toBeNull();
  });

  // @req ACCT-PAY-07
  it("payments open with a deadline: the current plan offers Pay now, which starts a checkout of that plan and period", async () => {
    const DEADLINE = new Date(Date.now() + 14 * 86_400_000).toISOString();
    api.getBillingStatus.mockResolvedValue({
      ...STATUS_FREE,
      renewNow: { reason: "payments_open", cardExpired: false },
      paymentDeadline: DEADLINE,
      founder: null,
    });
    api.getSubscription.mockResolvedValue({ ...subscription("tier1", { ...PAID_ACCESS, paidUntil: DEADLINE }), billingPeriod: "monthly" });
    await mount();
    const button = planButton("tier1");
    console.info("[account-section-checkout:grace-pay] button", button?.textContent, "disabled", button?.disabled);
    expect(button?.textContent).toBe("account.subscription.payNow");
    expect(button?.disabled).toBe(false);
    await choosePlan("tier1");
    dump("grace-pay");
    expect(api.startCheckout).toHaveBeenCalledWith("tok-1", { plan: "tier1", billingPeriod: "monthly", addonCount: 0, lang: "en", acceptTerms: true, startNow: true, returnApp: "badger", stripePage: "hosted" });
    expect(api.updateSubscription).not.toHaveBeenCalled();
    expect(openSpy).toHaveBeenCalledWith(HOSTED_URL, "_blank", "noopener,noreferrer");
  });

  it("greys out every plan change, with why, when the billing status cannot be read", async () => {
    api.getBillingStatus.mockRejectedValue(new Error("request_failed"));
    await mount();
    dump("billing-unknown");
    expect(byTestId("account-plans-unavailable")?.dataset.reason).toBe("billing_unknown");
    for (const plan of ["mini", "tier1", "tier2", "tier3"]) expect(planButton(plan)?.disabled).toBe(true);
    expect(api.startCheckout).not.toHaveBeenCalled();
  });

  it("ACCT-PLAN-07: offers every plan during a paid period, and back to free shows when the paid plan ends", async () => {
    api.getSubscription.mockResolvedValue(subscription("tier1", PAID_ACCESS));
    api.getBillingStatus.mockResolvedValue(STATUS_RENEWING);
    api.updateSubscription.mockResolvedValue({ user: { id: "u1" }, outcome: "booked", effectiveAt: PAID_UNTIL });
    await mount();
    dump("live");
    expect(byTestId("account-plans-unavailable")).toBeNull();
    for (const plan of ["free", "tier2", "tier3"]) expect(planButton(plan)?.disabled, plan).toBe(false);

    api.getBillingStatus.mockResolvedValue(STATUS_ENDING);
    await choosePlan("free");
    dump("back-to-free");
    expect(api.updateSubscription).toHaveBeenCalledWith("tok-1", "free", { billingPeriod: "monthly", addonCount: 0 });
    expect(api.startCheckout).not.toHaveBeenCalled();
    expect(byTestId("account-plan-message")?.textContent).toMatch(/^account\.subscription\.endsOn \{"date":".+"\}$/);
    expect(byTestId("account-access-notice")?.textContent).toMatch(/^account\.subscription\.endsOn/);
  });

  // @bugfix
  // @regression-proof
  it("ACCT-PLAN-07: lets the server decide while a paid period runs that does not renew (live false)", async () => {
    for (const [name, status] of [
      ["ending after back to free", STATUS_ENDING],
      ["granted, no card", STATUS_GRANTED],
    ] as const) {
      api.getSubscription.mockResolvedValue(subscription("tier2", PAID_ACCESS));
      api.getBillingStatus.mockResolvedValue(status);
      await mount();
      dump(`running-not-live:${name}`);
      expect(byTestId("account-plans-unavailable"), name).toBeNull();
      for (const plan of ["tier1", "tier3"]) expect(planButton(plan)?.disabled, `${name} ${plan}`).toBe(false);
      act(() => root.unmount());
      container.remove();
    }
    await mount();
  });

  it("ACCT-PLAN-07: a move down during a paid period is booked, shown with its date, and dropped by keeping the current plan", async () => {
    const booked = {
      plan: "tier1",
      billingPeriod: "monthly",
      addonCount: 0,
      storageLimitGb: 100,
      effectiveAt: PAID_UNTIL,
      fits: true,
      excessBytes: 0,
    };
    api.getSubscription.mockResolvedValue({ ...subscription("tier2", PAID_ACCESS), billingPeriod: "monthly" });
    api.getBillingStatus.mockResolvedValue(STATUS_RENEWING);
    api.updateSubscription.mockResolvedValueOnce({ user: { id: "u1" }, outcome: "booked", effectiveAt: booked.effectiveAt });
    await mount();
    api.getSubscription.mockResolvedValue({ ...subscription("tier2", PAID_ACCESS), billingPeriod: "monthly", scheduledChange: booked });
    await choosePlan("tier1");
    dump("booked");
    expect(api.updateSubscription).toHaveBeenCalledWith("tok-1", "tier1", { billingPeriod: "monthly", addonCount: 0 });
    expect(api.startCheckout).not.toHaveBeenCalled();
    expect(byTestId("account-plan-message")?.textContent).toMatch(/^account\.subscription\.booked \{"date":".+"\}$/);
    expect(byTestId("account-scheduled-change")?.dataset.fits).toBe("true");
    expect(byTestId("account-scheduled-change")?.textContent).toMatch(/^Your plan changes to Starter on /);
    expect(byTestId("account-scheduled-too-large")).toBeNull();

    // Keep my current plan: the current plan chosen again, the server drops the booking.
    api.updateSubscription.mockResolvedValueOnce({ user: { id: "u1" }, outcome: "booking_cancelled" });
    api.getSubscription.mockResolvedValue({ ...subscription("tier2", PAID_ACCESS), billingPeriod: "monthly", scheduledChange: null });
    await click(byTestId("account-cancel-booking"), "keep current plan");
    expect(api.updateSubscription).toHaveBeenLastCalledWith("tok-1", "tier2", { billingPeriod: "monthly", addonCount: 0 });
    expect(byTestId("account-plan-message")?.textContent).toBe("account.subscription.bookingCancelled");
    expect(byTestId("account-scheduled-change")).toBeNull();
  });

  it("@req ACCT-PLAN-08 a plan the library does not fit is refused with the amount to remove, and nothing changes", async () => {
    api.getSubscription.mockResolvedValue({ ...subscription("tier2", PAID_ACCESS), billingPeriod: "monthly" });
    api.getBillingStatus.mockResolvedValue(STATUS_RENEWING);
    api.updateSubscription.mockRejectedValue(
      Object.assign(new Error("library_too_large"), { status: 409, payload: { error: "library_too_large", excessBytes: 5_000_000_000 } }),
    );
    await mount();
    await choosePlan("tier1");
    dump("too-large");
    expect(byTestId("account-plan-message")?.textContent).toBe(
      `account.subscription.tooLarge ${JSON.stringify({ excess: formatLocalizedStorage(5_000_000_000, "en") })}`,
    );
    expect(api.startCheckout).not.toHaveBeenCalled();
    expect(api.getMe).not.toHaveBeenCalled();
    expect(planButton("tier2")?.textContent).toBe("Current plan");
  });

  it("@req ACCT-PLAN-08 @req ACCT-PLAN-11 shows a booked plan the library does not fit, and a held renewal with its charge date", async () => {
    api.getSubscription.mockResolvedValue({
      ...subscription("tier2", PAID_ACCESS),
      billingPeriod: "monthly",
      scheduledChange: {
        plan: "tier1",
        billingPeriod: "monthly",
        addonCount: 0,
        storageLimitGb: 100,
        effectiveAt: PAID_UNTIL,
        fits: false,
        excessBytes: 2_000_000_000,
      },
      renewalHold: { chargeAt: new Date(Date.now() + 17 * 86_400_000).toISOString() },
    });
    api.getBillingStatus.mockResolvedValue(STATUS_RENEWING);
    await mount();
    dump("hold");
    expect(byTestId("account-scheduled-change")?.dataset.fits).toBe("false");
    expect(byTestId("account-scheduled-too-large")?.textContent).toContain(
      `account.subscription.scheduledTooLarge {"excess":"${formatLocalizedStorage(2_000_000_000, "en")}"`,
    );
    expect(byTestId("account-renewal-hold")?.textContent).toMatch(/^account\.subscription\.renewalHold \{"date":".+"\}$/);
    expect(byTestId("account-cancel-booking")).not.toBeNull();
  });

  it("ACCT-PLAN-07: a move up during a paid period pays the prorated difference on Stancer's hosted page", async () => {
    api.getSubscription.mockResolvedValue({ ...subscription("tier1", PAID_ACCESS), billingPeriod: "monthly" });
    api.getBillingStatus.mockResolvedValue(STATUS_RENEWING);
    api.updateSubscription.mockRejectedValue(Object.assign(new Error("checkout_required"), { status: 409, payload: { error: "checkout_required" } }));
    await mount();
    await choosePlan("tier3");
    dump("move-up");
    expect(api.updateSubscription).toHaveBeenCalledWith("tok-1", "tier3", { billingPeriod: "monthly", addonCount: 0 });
    expect(api.startCheckout).toHaveBeenCalledWith("tok-1", { plan: "tier3", billingPeriod: "monthly", addonCount: 0, lang: "en", acceptTerms: true, startNow: true, returnApp: "badger", stripePage: "hosted" });
    expect(openSpy).toHaveBeenCalledWith(HOSTED_URL, "_blank", "noopener,noreferrer");
    expect(byTestId("import-quota-payment-waiting")).not.toBeNull();
  });

  it("ACCT-PLAN-12: the current plan on the other billing period is a switch the server books", async () => {
    api.getSubscription.mockResolvedValue({ ...subscription("tier2", PAID_ACCESS), billingPeriod: "monthly" });
    api.getBillingStatus.mockResolvedValue(STATUS_RENEWING);
    api.updateSubscription.mockResolvedValue({ user: { id: "u1" }, outcome: "booked", effectiveAt: PAID_UNTIL });
    await mount();
    expect(planButton("tier2")?.disabled).toBe(true);
    await switchPeriod();
    expect(planButton("tier2")?.disabled).toBe(false);
    expect(planButton("tier2")?.textContent).toBe("Switch to yearly");
    await choosePlan("tier2");
    expect(api.updateSubscription).toHaveBeenCalledWith("tok-1", "tier2", { billingPeriod: "annual", addonCount: 0 });
    expect(byTestId("account-plan-message")?.textContent).toMatch(/^account\.subscription\.booked/);
  });

  // @bugfix
  it("greys out paid plans while the renewal is being charged, and says so", async () => {
    api.getSubscription.mockResolvedValue(subscription("tier1", PAID_ACCESS));
    api.getBillingStatus.mockResolvedValue(STATUS_RENEWAL_PENDING);
    await mount();
    dump("renewal-pending");
    expect(byTestId("account-plans-unavailable")?.dataset.reason).toBe("renewal_pending");
    expect(byTestId("account-plans-unavailable")?.textContent).toContain("account.subscription.renewalPending");
    expect(planButton("tier2")?.disabled).toBe(true);
    expect(api.startCheckout).not.toHaveBeenCalled();
  });

  // @bugfix
  it("says a payment is already under way when the server refuses a second hosted page", async () => {
    api.startCheckout.mockRejectedValue(new Error("checkout_in_progress"));
    await mount();
    await choosePlan("tier2");
    expect(openSpy).not.toHaveBeenCalled();
    expect(byTestId("import-quota-error")?.textContent).toBe("account.subscription.checkoutInProgress");
  });

  // @bugfix
  // @regression-proof
  it("opens nothing when the API hands back a page that is not Stancer's", async () => {
    api.startCheckout.mockResolvedValue({ url: "https://evil.example/pay", paymentId: "pay_1" });
    await mount();
    await choosePlan("tier1");
    dump("bad-url");
    expect(openSpy).not.toHaveBeenCalled();
    expect(api.completeStancerPayment).not.toHaveBeenCalled();
    expect(byTestId("import-quota-payment-waiting")).toBeNull();
  });

  // Prices are compared by their digits only: the currency format follows the runtime locale.
  const digits = (id: string) => byTestId(id)?.textContent?.replace(/\D/g, "") ?? null;

  // @req WAIT-FOUND-01
  it("a founder sees the founder price on every paid plan, list price struck through, monthly and yearly", async () => {
    api.getBillingStatus.mockResolvedValue({ ...STATUS_FREE, founder: true });
    await mount();
    const monthly = ["free", "mini", "tier1", "tier2", "tier3"].map((p) => ({
      p,
      list: byTestId(`account-plan-list-price-${p}`)?.textContent ?? null,
      price: byTestId(`account-plan-price-${p}`)?.textContent ?? null,
      label: byTestId(`account-plan-founder-${p}`)?.textContent ?? null,
    }));
    console.info(`[${SUITE}:founder] monthly`, JSON.stringify(monthly));
    expect([digits("account-plan-list-price-tier1"), digits("account-plan-price-tier1")]).toEqual(["299", "209"]);
    expect([digits("account-plan-list-price-tier2"), digits("account-plan-price-tier2")]).toEqual(["599", "419"]);
    expect([digits("account-plan-list-price-tier3"), digits("account-plan-price-tier3")]).toEqual(["1399", "979"]);
    expect(byTestId("account-plan-list-price-tier2")?.className).toContain("line-through");
    expect(byTestId("account-plan-founder-tier2")?.textContent).toBe("Founder price, −30% for life");
    expect(byTestId("account-plan-founder-free")).toBeNull();
    expect([digits("account-plan-list-price-mini"), digits("account-plan-price-mini")]).toEqual(["149", "104"]);
    expect(byTestId("account-plan-list-price-free")).toBeNull();
    act(() => root.unmount());
    container.remove();

    // An account already on yearly billing opens on the yearly prices.
    api.getSubscription.mockResolvedValue({ ...subscription("free"), billingPeriod: "annual" });
    await mount();
    // Standard yearly: list 4.99 a month, founder 59.90 − 17.97 = 41.93 a year (3.49 a month).
    expect([digits("account-plan-list-price-tier2"), digits("account-plan-price-tier2")]).toEqual(["499", "349"]);
    expect(digits("account-plan-billed-tier2")).toBe("4193");
  });

  // @req WAIT-FOUND-01
  it("a non-founder sees the list price, with no founder line", async () => {
    api.getBillingStatus.mockResolvedValue({ ...STATUS_FREE, founder: false });
    await mount();
    console.info(`[${SUITE}:non-founder]`, digits("account-plan-price-tier2"), byTestId("account-plan-list-price-tier2")?.textContent ?? "-");
    expect(digits("account-plan-price-tier2")).toBe("599");
    expect(byTestId("account-plan-list-price-tier2")).toBeNull();
    expect(byTestId("account-plan-founder-tier2")).toBeNull();
  });

  // @bugfix
  // @req ACCT-PLAN-15
  it("on yearly billing the Free card shows its price alone: no struck 0,00 €, no yearly total", async () => {
    for (const founder of [false, true]) {
      api.getBillingStatus.mockResolvedValue({ ...STATUS_FREE, founder });
      await mount();
      await switchPeriod();
      const freeCard = byTestId("account-plan-card-free");
      console.info(`[${SUITE}:free-annual] founder=${founder}`, freeCard?.textContent);
      expect(digits("account-plan-price-free")).toBe("000");
      expect(byTestId("account-plan-list-price-free")).toBeNull();
      expect(freeCard?.querySelector(".line-through")).toBeNull();
      expect(byTestId("account-plan-billed-free")).toBeNull();
      // The paid plans state their yearly total; a price is struck only when the founder price replaces it.
      for (const plan of ["mini", "tier1", "tier2", "tier3"]) {
        expect(byTestId(`account-plan-billed-${plan}`), plan).not.toBeNull();
        expect(byTestId(`account-plan-list-price-${plan}`) !== null, plan).toBe(founder);
      }
      // afterEach unmounts the last render.
      if (!founder) {
        act(() => root.unmount());
        container.remove();
      }
    }
  });

  // @req ACCT-PROF-01[badger-desktop]
  it("going back to Free with several profiles asks which one stays, deletes the others, then sends the change again", async () => {
    const remove = await withProfiles(2);
    api.getSubscription.mockResolvedValue(subscription("tier1", PAID_ACCESS));
    api.getBillingStatus.mockResolvedValue(STATUS_RENEWING);
    api.updateSubscription.mockRejectedValue(new ApiError(409, { error: "too_many_profiles", profileCount: 2, maxProfiles: 1 }));

    await mount();
    await choosePlan("free");
    dump("keep");
    expect(byTestId("account-plan-keep")?.textContent).toContain("Ben");
    await click(byTestId("account-plan-keep-cancel"), "not now");
    expect(byTestId("account-plan-keep")).toBeNull();
    expect(remove).not.toHaveBeenCalled();

    await choosePlan("free");
    api.updateSubscription.mockReset().mockResolvedValue({ outcome: "applied" });
    await click(byTestId("account-plan-keep-confirm"), "delete the others and go back to Free");
    expect(remove.mock.calls).toEqual([["tok-1", "b"]]);
    expect(api.updateSubscription).toHaveBeenCalledOnce();
    expect(byTestId("account-plan-keep")).toBeNull();
    expect(byTestId("account-plan-message")?.textContent).toBeTruthy();
  });

  // @req ACCT-PROF-01[badger-desktop]
  it("back to free: says which profile stays at the deadline, only with several profiles", async () => {
    api.getSubscription.mockResolvedValue(subscription("tier2", PAID_ACCESS));
    api.getBillingStatus.mockResolvedValue(STATUS_RENEWING);
    api.getGuarantee.mockResolvedValue(guarantee({ withdrawal: OPEN_REQUEST }));
    await mount();
    expect(byTestId("back-to-free")).not.toBeNull();
    expect(byTestId("back-to-free-profiles")).toBeNull();
    act(() => root.unmount());
    container.remove();

    await withProfiles(2);
    await mount();
    console.info(`[${SUITE}] profiles line=${byTestId("back-to-free-profiles")?.textContent}`);
    expect(byTestId("back-to-free-profiles")?.textContent).toContain("Anna");
    expect(byTestId("back-to-free-profiles")?.textContent).toContain(formatAccessDate(PAID_UNTIL, "en"));
    expect(byTestId("back-to-free-profiles")?.textContent).not.toContain("Ben");
  });

  // @req ACCT-PROF-01[badger-desktop]
  it("finishing the refund with several profiles asks which one stays, deletes the others, then finishes again @bugfix @regression-proof", async () => {
    const remove = await withProfiles(2);
    api.getSubscription.mockResolvedValue(subscription("tier2", PAID_ACCESS));
    api.getBillingStatus.mockResolvedValue(STATUS_RENEWING);
    api.getGuarantee.mockResolvedValue(guarantee({ withdrawal: OPEN_REQUEST }));
    library.getTitlesAbove1080p.mockResolvedValue([]);
    api.finishGuaranteeFree.mockReset().mockRejectedValue(new ApiError(409, { error: "too_many_profiles", profileCount: 2, maxProfiles: 1 }));

    await mount();
    await click(byTestId("back-to-free-finish"), "finish (two profiles)");
    dump("refund keep");
    expect(byTestId("back-to-free-keep")?.textContent).toContain("Ben");
    expect(byTestId("back-to-free-message")).toBeNull();
    await click(byTestId("back-to-free-keep-cancel"), "not now");
    expect(byTestId("back-to-free-keep")).toBeNull();
    expect(remove).not.toHaveBeenCalled();

    // The bank fails after the profiles are gone: the window closes and the panel says the refund is tried again.
    await click(byTestId("back-to-free-finish"), "finish again");
    api.finishGuaranteeFree.mockReset().mockRejectedValueOnce(new ApiError(503, { error: "billing_unavailable" }));
    await click(byTestId("back-to-free-keep-confirm"), "delete the others and finish");
    expect(remove.mock.calls).toEqual([["tok-1", "b"]]);
    expect(api.finishGuaranteeFree).toHaveBeenCalledOnce();
    expect(byTestId("back-to-free-keep")).toBeNull();
    expect(byTestId("back-to-free-message")?.textContent).toBe("account.backToFree.finishRetry");
    expect(byTestId("back-to-free-profiles")).toBeNull();

    api.finishGuaranteeFree.mockResolvedValue({ completed: true, guarantee: guarantee() });
    await click(byTestId("back-to-free-finish"), "finish with one profile");
    expect(byTestId("back-to-free-done")).not.toBeNull();
  });
});

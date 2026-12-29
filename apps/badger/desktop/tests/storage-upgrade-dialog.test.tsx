// @vitest-environment jsdom
/**
 * Badger's side of the shared upgrade window (spec INGS-QUOTA-01, INGS-QUOTA-02): the signed-in account's plan change,
 * payment page and storage figures. The window itself is tested in `packages/desktop-shell`.
 * Figures follow the device's file manager (STOR-UNIT-01): plan GB are 1024³ bytes, shown in 1000-based GB on a
 * Mac, a phone or a non-KDE Linux desktop and in 1024-based GB on Windows; a plan's name keeps its round number.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountStorageSummary, CheckoutQuote } from "@space/shared/api";
import { setStorageUnitBase } from "@space/shared/format";
import StorageUpgradeDialog, { type StorageUpgradeItem } from "../src/renderer/src/components/StorageUpgradeDialog";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const GIB = 1024 ** 3;
const PAGE = "https://payment.stancer.com/ptest_1/pi_quota";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
}));

const setUser = vi.hoisted(() => vi.fn());
vi.mock("../src/renderer/src/auth", () => ({
  useAuth: () => ({ token: "token", user: { id: "user-1" }, setUser }),
}));

const api = vi.hoisted(() => ({
  updateSubscription: vi.fn(),
  getAccountStorage: vi.fn(),
  getMe: vi.fn(),
  getBillingStatus: vi.fn(),
  getCheckoutQuote: vi.fn(),
  startCheckout: vi.fn(),
  completeStancerPayment: vi.fn(),
}));
vi.mock("../src/renderer/src/api", () => api);

const storage = (plan: string, limitGb: number, usedGb: number): AccountStorageSummary => ({
  plan,
  storageAddonCount: 0,
  limitBytes: limitGb * GIB,
  usedBytes: usedGb * GIB,
  reservedBytes: 0,
  usageRatio: usedGb / limitGb,
  warningLevel: "ok" as const,
  apps: [],
  lastReconciledAt: null,
});

// `GET /billing/status` answers the API can give: `checkoutAllowed` is the server's own checkout rule.
const STATUS_STANDIN = { provider: "standin", checkoutAllowed: false, checkoutBlockedReason: "billing_provider_standin", subscription: null };
const STATUS_FREE = { provider: "stancer", checkoutAllowed: true, checkoutBlockedReason: null, subscription: null };
const FIRST_QUOTE: CheckoutQuote = {
  kind: "first",
  amountCents: 299,
  listPriceCents: 299,
  discountCents: 0,
  creditUsedCents: 0,
  currency: "eur",
  renewal: { billingPeriod: "monthly", amountCents: 299 },
  card: null,
  referralBenefit: null,
};

let container: HTMLDivElement;
let root: Root;

const byTestId = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.body.querySelector<T>(`[data-testid="import-quota-${id}"]`);
const upgradeButton = () => byTestId<HTMLButtonElement>("upgrade");

const click = async (id: string) => {
  const target = byTestId(id);
  if (!target) throw new Error(`nothing to click for ${id}: ${document.body.textContent}`);
  await act(async () => target.click());
};
const waitUntil = (check: () => void) => vi.waitFor(() => act(async () => check()), { timeout: 2_000 });

/** WEB-LEGAL-18: the upgrade stays closed until both boxes are ticked. */
const giveConsent = async () => {
  expect(upgradeButton()?.disabled).toBe(true);
  await click("consent-terms");
  expect(upgradeButton()?.disabled).toBe(true);
  await click("consent-start-now");
  await waitUntil(() => expect(upgradeButton()?.disabled).toBe(false));
};

const render = async (items: StorageUpgradeItem[], account: AccountStorageSummary) => {
  const onContinue = vi.fn();
  const onCancel = vi.fn();
  await act(async () =>
    root.render(
      <StorageUpgradeDialog kind="film" items={items} storage={account} pendingLocalBytes={0} onContinue={onContinue} onCancel={onCancel} />,
    ),
  );
  await waitUntil(() => expect(api.getBillingStatus).toHaveBeenCalled());
  return { onContinue, onCancel };
};

const film = { id: "movie", label: "Lantern Harbor", bytes: 30 * GIB };

beforeEach(() => {
  // A Mac, a phone or a GNOME desktop: 1000-based units. The Windows case sets 1024 itself.
  setStorageUnitBase(1000);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  for (const mock of Object.values(api)) mock.mockReset();
  api.getBillingStatus.mockResolvedValue(STATUS_STANDIN);
  api.getCheckoutQuote.mockResolvedValue(FIRST_QUOTE);
  setUser.mockReset();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("StorageUpgradeDialog", () => {
  it.each([
    { device: "a Mac", unit: 1000 as const, needed: "32.2 GB", left: "5.4 GB" },
    { device: "Windows", unit: 1024 as const, needed: "30.0 GB", left: "5.0 GB" },
  ])("@req INGS-QUOTA-01 @req STOR-UNIT-01 one movie that does not fit on $device: needed, left, the plan and its price, or cancel", async ({ unit, needed, left }) => {
    setStorageUnitBase(unit);
    const { onCancel, onContinue } = await render([film], storage("free", 20, 15));
    expect(byTestId("dialog")?.dataset.mode).toBe("single");
    expect(byTestId("dialog")?.textContent).toContain(`It takes about ${needed}, and you have ${left} left.`);
    expect(byTestId("summary")?.textContent).toContain(left);
    // The plan's name keeps its round number whatever the device's unit.
    expect(byTestId("offer")?.dataset.plan).toBe("tier1");
    expect(byTestId("offer")?.textContent).toContain("100 GB");
    expect(byTestId("offer")?.textContent).toContain("€2.99");
    expect(document.body.textContent?.toLowerCase()).not.toContain("delete");
    await click("cancel");
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onContinue).not.toHaveBeenCalled();
  });

  it("@req INGS-QUOTA-01 switches the signed-in account's plan with the blocks it needs, then carries on", async () => {
    const after = storage("tier3", 2500, 390);
    const access = { state: "active" };
    api.updateSubscription.mockResolvedValue({ user: { id: "user-1", plan: "tier3", access: null }, access, outcome: "applied" });
    api.getMe.mockResolvedValue({ user: { id: "user-1", plan: "tier3", access: null }, access });
    api.getAccountStorage.mockResolvedValue(after);
    const { onContinue } = await render(
      [
        { id: "s1", label: "Show – S01E01", bytes: 1000 * GIB },
        { id: "s2", label: "Show – S01E02", bytes: 1000 * GIB },
      ],
      storage("tier2", 400, 390),
    );
    await waitUntil(() => expect(upgradeButton()?.disabled).toBe(false));
    await click("upgrade");
    await waitUntil(() => expect(onContinue).toHaveBeenCalledWith(["s1", "s2"], "upgraded", after));
    expect(api.updateSubscription).toHaveBeenCalledWith("token", "tier3", { billingPeriod: "monthly", addonCount: 3 });
    expect(setUser).toHaveBeenCalledWith({ id: "user-1", plan: "tier3", access });
  });

  it("@req INGS-QUOTA-02 fits but over 90%: the next plan with its price, or carry on with the current one", async () => {
    const { onContinue } = await render([{ id: "movie", label: "Quiet Orchard", bytes: 8 * GIB }], storage("tier1", 100, 85));
    expect(byTestId("dialog")?.dataset.mode).toBe("high-usage");
    expect(byTestId("offer")?.dataset.plan).toBe("tier2");
    expect(byTestId("offer")?.textContent).toContain("€5.99");
    await click("continue");
    expect(onContinue).toHaveBeenCalledWith(["movie"], "current-plan");
    expect(api.updateSubscription).not.toHaveBeenCalled();
  });

  it("@req WEB-LEGAL-18[badger-desktop] @req ACCT-PAY-01 pays on Stancer's page after both ticks, then carries on", async () => {
    const after = storage("tier1", 100, 15);
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    api.getBillingStatus.mockResolvedValue(STATUS_FREE);
    api.startCheckout.mockResolvedValue({ url: PAGE, paymentId: "pay_q" });
    api.completeStancerPayment.mockResolvedValue({ outcome: "paid" });
    api.getMe.mockResolvedValue({ user: { id: "user-1", plan: "tier1" }, access: { state: "paid" } });
    api.getAccountStorage.mockResolvedValue(after);
    const { onContinue } = await render([film], storage("free", 20, 15));
    await waitUntil(() => expect(byTestId("consent-terms")).not.toBeNull());
    await giveConsent();
    await click("upgrade");
    // Without the embedded payment view, the page opens in the system browser by itself.
    await waitUntil(() => expect(byTestId("payment-waiting")).not.toBeNull());
    expect(api.getCheckoutQuote).toHaveBeenCalledWith("token", { plan: "tier1", billingPeriod: "monthly", addonCount: 0 });
    expect(api.startCheckout).toHaveBeenCalledWith("token", {
      plan: "tier1",
      billingPeriod: "monthly",
      addonCount: 0,
      lang: "en",
      acceptTerms: true,
      startNow: true,
      returnApp: "badger",
      stripePage: "hosted",
    });
    expect(open).toHaveBeenCalledWith(PAGE, "_blank", "noopener,noreferrer");
    await act(async () => window.dispatchEvent(new Event("focus")));
    await waitUntil(() => expect(byTestId("paid-import")).not.toBeNull());
    expect(api.completeStancerPayment).toHaveBeenCalledWith("token", "pay_q");
    await click("paid-import");
    expect(onContinue).toHaveBeenCalledWith(["movie"], "upgraded", after);
  });

  it("@req ACCT-PAY-01 a refused card says so and keeps the window open", async () => {
    vi.spyOn(window, "open").mockReturnValue(null);
    api.getBillingStatus.mockResolvedValue(STATUS_FREE);
    api.startCheckout.mockResolvedValue({ url: PAGE, paymentId: "pay_q" });
    api.completeStancerPayment.mockResolvedValue({ outcome: "refused" });
    const { onContinue } = await render([film], storage("free", 20, 15));
    await waitUntil(() => expect(byTestId("consent-terms")).not.toBeNull());
    await giveConsent();
    await click("upgrade");
    await waitUntil(() => expect(byTestId("payment-waiting")).not.toBeNull());
    await act(async () => window.dispatchEvent(new Event("focus")));
    await waitUntil(() => expect(byTestId("error")?.textContent).toBe("account.subscription.paymentRefused"));
    expect(byTestId("dialog")).not.toBeNull();
    expect(onContinue).not.toHaveBeenCalled();
  });
});

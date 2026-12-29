// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CheckoutQuote } from "@space/shared/api";
import type { BillingStatus } from "@space/shared/billingCheckout";
import { PlanChangeRefusal } from "@space/shared/billingCheckout";
import type { PaymentViewEvent } from "../src/main-shell/paymentViewBridge";
import { StorageUpgradeWindow, type StorageUpgradeWindowProps } from "../src/components/storage-upgrade-window";

const { loadStripe } = vi.hoisted(() => ({ loadStripe: vi.fn() }));
vi.mock("@stripe/stripe-js/pure", () => ({ loadStripe }));

const GIB = 1024 ** 3;
const PAGE = "https://payment.stancer.com/pi_1";

const billing = (over: Partial<BillingStatus> = {}): BillingStatus =>
  ({ provider: "stancer", subscription: null, checkoutAllowed: true, checkoutBlockedReason: null, renewNow: null, paymentDeadline: null, founder: false, autoScaleOffered: true, ...over }) as BillingStatus;

const quote = (over: Partial<CheckoutQuote> = {}): CheckoutQuote => ({
  kind: "first",
  amountCents: 299,
  listPriceCents: 299,
  discountCents: 0,
  creditUsedCents: 0,
  currency: "eur",
  renewal: { billingPeriod: "monthly", amountCents: 299 },
  card: null,
  referralBenefit: null,
  ...over,
});
const savedCard = { brand: "visa", last4: "4242", expMonth: 12, expYear: 2030 };
const upgradeQuote = (over: Partial<CheckoutQuote> = {}) =>
  quote({ kind: "upgrade", amountCents: 150, renewal: { billingPeriod: "monthly", amountCents: 599 }, card: savedCard, ...over });

const free = { plan: "free", storageAddonCount: 0, limitBytes: 10 * GIB, usedBytes: 0.5 * GIB, reservedBytes: 0 };
const starter = { plan: "tier1", storageAddonCount: 0, limitBytes: 100 * GIB, usedBytes: 26.5 * GIB, reservedBytes: 0 };
const film = { id: "a", label: "Interstellar.mkv", name: "Interstellar", bytes: 31.7 * GIB };
const films = [
  { id: "a", label: "Dune.mkv", name: "Dune", bytes: 60 * GIB },
  { id: "b", label: "Gravity.mkv", name: "Gravity", bytes: 45 * GIB },
  { id: "c", label: "Arrival.mkv", name: "Arrival", bytes: 40 * GIB },
];

const setup = (over: Partial<StorageUpgradeWindowProps> = {}) => {
  let emit: (event: PaymentViewEvent) => void = () => {};
  const paymentView = {
    open: vi.fn(async () => true),
    move: vi.fn(),
    close: vi.fn(),
    onEvent: vi.fn((listener: (event: PaymentViewEvent) => void) => {
      emit = listener;
      return () => {};
    }),
  };
  const startCheckout = vi.fn(async () => ({ url: PAGE, paymentId: "p1", paid: false, savedCard: null }) as Awaited<ReturnType<StorageUpgradeWindowProps["api"]["startCheckout"]>>);
  const completePayment = vi.fn(async () => ({ outcome: "paid" as const }) as Awaited<ReturnType<StorageUpgradeWindowProps["api"]["completePayment"]>>);
  const updateSubscription = vi.fn(async () => ({ outcome: "applied" as const, effectiveAt: null }));
  const fresh = { ...starter, usageRatio: 0, warningLevel: "ok" as const, apps: [], lastReconciledAt: null };
  const props: StorageUpgradeWindowProps = {
    app: "badger",
    language: "en",
    kind: "film",
    items: [film],
    storage: free,
    pendingLocalBytes: 0,
    billingPeriod: "monthly",
    billing: billing(),
    billingLoaded: true,
    api: { startCheckout, completePayment, updateSubscription },
    getQuote: vi.fn(async () => quote()),
    readStorage: vi.fn(async () => fresh),
    openInBrowser: vi.fn(),
    paymentView,
    resultMessage: (result) => `message:${result.kind}`,
    unavailableMessage: (reason) => `unavailable:${reason}`,
    onContinue: vi.fn(),
    onCancel: vi.fn(),
    ...over,
  };
  render(<StorageUpgradeWindow {...props} />);
  return { props, paymentView, startCheckout, completePayment, updateSubscription, fresh, emit: (event: PaymentViewEvent) => emit(event) };
};

const id = (name: string) => screen.getByTestId(`import-quota-${name}`);
const button = () => id("upgrade") as HTMLButtonElement;
const tickBoth = () => {
  fireEvent.click(id("consent-terms"));
  fireEvent.click(id("consent-start-now"));
};
const pay = async (label: string) => {
  await screen.findByText(label);
  tickBoth();
  await waitFor(() => expect(button().disabled).toBe(false));
  fireEvent.click(button());
};
/** Paid from an account with a running paid period: the server asks for a prorated checkout. */
const running = () => billing({ subscription: { live: true, cancelAtPeriodEnd: false } as BillingStatus["subscription"] });

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("StorageUpgradeWindow", () => {
  it("@req ACCT-PAY-15[badger-desktop] @req ACCT-PAY-15[parrot] sells the first plan through the card form, then imports from the paid screen", async () => {
    const t = setup();
    expect(screen.getByText("Interstellar needs a bigger home")).toBeTruthy();
    await screen.findByText("Upgrade for €2.99 a month");
    expect(button().disabled).toBe(true);
    expect(id("consent-required").textContent).toBe("Tick both boxes to continue");
    await pay("Upgrade for €2.99 a month");

    await waitFor(() => expect(t.paymentView.open).toHaveBeenCalledWith(PAGE, expect.anything()));
    expect(t.props.openInBrowser).not.toHaveBeenCalled();
    expect(t.startCheckout.mock.calls[0]).toEqual([
      expect.not.objectContaining({ savedCardAmountCents: expect.anything() }),
    ]);
    t.emit("loaded");
    expect(await screen.findByText("€2.99 a month. Your card is asked once.")).toBeTruthy();
    t.emit("bank-check");
    expect(await screen.findByText("Your bank confirms it is really you.")).toBeTruthy();
    t.emit("returned");
    await screen.findByText("It's paid. Interstellar fits now!");
    expect(t.props.onContinue).not.toHaveBeenCalled();
    fireEvent.click(id("paid-import"));
    expect(t.props.onContinue).toHaveBeenCalledWith(["a"], "upgraded", t.fresh);
  });

  it("@req ACCT-PAY-14[badger-desktop] @req ACCT-PAY-14[parrot] charges the saved card the amount shown and goes straight on", async () => {
    const t = setup({ items: films, storage: starter, billing: running(), getQuote: async () => upgradeQuote() });
    t.startCheckout.mockResolvedValue({ url: "", paymentId: "p1", paid: true, savedCard: "paid" });
    expect(screen.getByText("Three great films, one small gap")).toBeTruthy();
    await screen.findByText("Pay €1.50 now with card •••• 4242");
    expect(id("offer").textContent).toContain("€5.99");
    expect(id("today").textContent).toContain("€1.50");
    expect(screen.queryByTestId("import-quota-period-annual")).toBeNull();
    await pay("Pay €1.50 now with card •••• 4242");
    await waitFor(() => expect(t.props.onContinue).toHaveBeenCalledWith(["a", "b", "c"], "upgraded", t.fresh));
    expect(t.startCheckout).toHaveBeenCalledWith(expect.objectContaining({ plan: "tier2", savedCardAmountCents: 150 }));
    expect(t.paymentView.open).not.toHaveBeenCalled();
  });

  it("@req ACCT-PAY-14[badger-desktop] @req ACCT-PAY-14[parrot] opens the card form in the same click when the bank refuses the saved card late", async () => {
    const t = setup({ storage: starter, items: films, getQuote: async () => upgradeQuote() });
    t.startCheckout.mockResolvedValueOnce({ url: "", paymentId: "p1", paid: false, savedCard: "pending" });
    t.completePayment.mockResolvedValueOnce({ outcome: "refused" });
    await pay("Pay €1.50 now with card •••• 4242");
    await screen.findByTestId("import-quota-checking");
    fireEvent.focus(window);
    await waitFor(() => expect(t.paymentView.open).toHaveBeenCalled());
    expect(id("card-refused").textContent).toContain("4242");
    expect(t.startCheckout).toHaveBeenLastCalledWith(expect.not.objectContaining({ savedCardAmountCents: expect.anything() }));
  });

  it("@req ACCT-PAY-14[badger-desktop] @req ACCT-PAY-14[parrot] shows the new price when it changed, and charges nothing", async () => {
    const getQuote = vi.fn(async () => upgradeQuote({ amountCents: 200 }));
    getQuote.mockResolvedValueOnce(upgradeQuote());
    const t = setup({ storage: starter, items: films, getQuote });
    t.startCheckout.mockRejectedValueOnce(new PlanChangeRefusal("amount_changed"));
    await pay("Pay €1.50 now with card •••• 4242");
    await screen.findByText("Pay €2.00 now with card •••• 4242");
    expect(id("error").textContent).toBe("The price has changed. Here is the new one.");
    expect(t.props.onContinue).not.toHaveBeenCalled();
  });

  it("@req ACCT-PAY-15[badger-desktop] @req ACCT-PAY-15[parrot] offers the browser when the card form cannot open, and Back returns to the offer", async () => {
    const t = setup();
    t.paymentView.open.mockResolvedValue(false);
    await pay("Upgrade for €2.99 a month");
    fireEvent.click(await screen.findByTestId("import-quota-pay-in-browser"));
    expect(t.props.openInBrowser).toHaveBeenCalledWith(PAGE);
    expect(id("payment-waiting")).toBeTruthy();
    fireEvent.click(id("payment-stop"));
    await waitFor(() => expect(button()).toBeTruthy());
    expect(screen.queryByTestId("import-quota-error")).toBeNull();
    expect(t.props.onCancel).not.toHaveBeenCalled();
  });

  it("imports only the ticked films when they fit, and offers a plan for them when they do not", async () => {
    const t = setup({ items: films, storage: starter });
    fireEvent.click(id("choose"));
    const boxes = screen.getAllByRole("checkbox");
    fireEvent.click(boxes[0]!);
    fireEvent.click(id("see-plan"));
    expect(screen.getByText("Two great films, one small gap")).toBeTruthy();
    fireEvent.click(id("choose"));
    fireEvent.click(screen.getAllByRole("checkbox")[1]!);
    expect(id("import-selected").textContent).toBe("Import Arrival");
    fireEvent.click(id("import-selected"));
    expect(t.props.onContinue).toHaveBeenCalledWith(["c"], "selection");
  });

  it("lets a nearly full account go on with its plan", () => {
    const t = setup({ storage: { ...starter, usedBytes: 60 * GIB }, items: [{ ...film, bytes: 33 * GIB }] });
    expect(screen.getByText("Interstellar fits, but it's getting tight")).toBeTruthy();
    expect(id("continue").textContent).toBe("Continue with Starter");
    fireEvent.click(id("continue"));
    expect(t.props.onContinue).toHaveBeenCalledWith(["a"], "current-plan");
  });

  it("changes the plan with no boxes and no quote while payments are closed", async () => {
    const getQuote = vi.fn();
    const t = setup({ billing: billing({ provider: "prelaunch" }), getQuote });
    expect(screen.queryByTestId("import-quota-consent")).toBeNull();
    fireEvent.click(button());
    await waitFor(() => expect(t.props.onContinue).toHaveBeenCalledWith(["a"], "upgraded", t.fresh));
    expect(getQuote).not.toHaveBeenCalled();
    expect(t.updateSubscription).toHaveBeenCalled();
  });

  it("@req ACCT-PAY-16[badger-desktop] @req ACCT-PAY-16[parrot] asks for the yearly price when yearly is chosen", async () => {
    const getQuote = vi.fn(async (input: { billingPeriod: "monthly" | "annual" }) =>
      input.billingPeriod === "annual" ? quote({ amountCents: 2990, renewal: { billingPeriod: "annual", amountCents: 2990 } }) : quote(),
    );
    setup({ getQuote });
    fireEvent.click(id("period-annual"));
    await screen.findByText("Upgrade for €29.90 a year");
    expect(id("offer").textContent).toContain("€2.49 a month, paid once a year");
  });

  describe("a referred friend's first purchase", () => {
    /** The server's quotes: the free month on a monthly plan unless it is skipped, one month less on a yearly one. */
    const referredQuote = () =>
      vi.fn(async (input: { billingPeriod: "monthly" | "annual"; skipFreeMonth?: boolean }) => {
        if (input.billingPeriod === "annual") {
          return quote({ amountCents: 2741, listPriceCents: 2990, discountCents: 249, renewal: { billingPeriod: "annual", amountCents: 2990 }, referralBenefit: "yearly_discount" });
        }
        return input.skipFreeMonth ? quote() : quote({ amountCents: 0, discountCents: 299, referralBenefit: "free_month" });
      });
    const cardUsed = { outcome: "refused" as const, reason: "referral_card_used" as const };

    it("@req ACCT-REF-03[badger-desktop] @req ACCT-REF-03[parrot] starts the free month with a card and nothing to pay today", async () => {
      const t = setup({ getQuote: referredQuote() });
      expect((await screen.findByTestId("import-quota-gift")).textContent).toBe("Your first month is free, a gift from a friend. Then it’s €2.99 a month.");
      expect(id("today").textContent).toContain("€0.00");
      await pay("Start my free month");
      await waitFor(() => expect(t.paymentView.open).toHaveBeenCalledWith(PAGE, expect.anything()));
      expect(t.startCheckout).toHaveBeenCalledWith(expect.not.objectContaining({ skipFreeMonth: expect.anything() }));
      t.emit("returned");
      await screen.findByText("Your free month has started!");
      fireEvent.click(id("paid-import"));
      expect(t.props.onContinue).toHaveBeenCalledWith(["a"], "upgraded", t.fresh);
    });

    it("@req ACCT-REF-03[badger-desktop] @req ACCT-REF-03[parrot] offers to pay today when the card already had its free month", async () => {
      const getQuote = referredQuote();
      const t = setup({ getQuote });
      t.completePayment.mockResolvedValueOnce(cardUsed);
      await pay("Start my free month");
      await waitFor(() => expect(t.paymentView.open).toHaveBeenCalled());
      t.emit("returned");
      expect((await screen.findByTestId("import-quota-free-month-card-used")).textContent).toContain("nothing was charged");
      expect(screen.queryByTestId("import-quota-error")).toBeNull();
      await screen.findByText("Pay €2.99 today");
      expect(getQuote).toHaveBeenLastCalledWith(expect.objectContaining({ skipFreeMonth: true }));
      expect(screen.queryByTestId("import-quota-gift")).toBeNull();
      expect(t.props.onContinue).not.toHaveBeenCalled();

      await waitFor(() => expect(button().disabled).toBe(false));
      fireEvent.click(button());
      await waitFor(() => expect(t.startCheckout).toHaveBeenCalledTimes(2));
      expect(t.startCheckout).toHaveBeenLastCalledWith(expect.objectContaining({ skipFreeMonth: true }));
      t.emit("returned");
      await screen.findByText("It's paid. Interstellar fits now!");
    });

    it.each([
      ["another card", async () => void fireEvent.click(id("other-card"))],
      ["the yearly plan and back", async () => {
        fireEvent.click(id("period-annual"));
        await screen.findByText("One month is taken off, a gift from a friend.");
        fireEvent.click(id("period-monthly"));
      }],
    ])("@req ACCT-REF-03[badger-desktop] @req ACCT-REF-03[parrot] offers the free month again after a used card, with %s", async (_name, choose) => {
      const t = setup({ getQuote: referredQuote() });
      t.completePayment.mockResolvedValueOnce(cardUsed);
      await pay("Start my free month");
      await waitFor(() => expect(t.paymentView.open).toHaveBeenCalled());
      t.emit("returned");
      await screen.findByText("Pay €2.99 today");
      await choose();
      await screen.findByText("Start my free month");
      expect(screen.queryByTestId("import-quota-free-month-card-used")).toBeNull();
      await waitFor(() => expect(button().disabled).toBe(false));
      fireEvent.click(button());
      await waitFor(() => expect(t.startCheckout).toHaveBeenCalledTimes(2));
      expect(t.startCheckout).toHaveBeenLastCalledWith(expect.not.objectContaining({ skipFreeMonth: expect.anything() }));
    });

    it("@req ACCT-REF-04[badger-desktop] @req ACCT-REF-04[parrot] takes one month off the first year and shows what is paid today", async () => {
      setup({ getQuote: referredQuote(), billingPeriod: "annual" });
      expect((await screen.findByTestId("import-quota-gift")).textContent).toBe("One month is taken off, a gift from a friend.");
      expect(id("today").textContent).toContain("€27.41");
      expect(id("offer").textContent).toContain("€29.90");
    });
  });

  it("sells room for the library itself when nothing is being imported", async () => {
    const t = setup({ items: [], storage: { ...free, usedBytes: 9.5 * GIB }, pendingLocalBytes: 40 * GIB });
    expect(screen.getByText("Your library needs more room")).toBeTruthy();
    expect(screen.getByText("Everything you have takes about 53.2 GB, and Starter holds 100 GB.")).toBeTruthy();
    await pay("Upgrade for €2.99 a month");
    await waitFor(() => expect(t.paymentView.open).toHaveBeenCalled());
    t.emit("returned");
    await screen.findByText("It's paid. Your library has room now!");
    fireEvent.click(id("paid-import"));
    expect(t.props.onContinue).toHaveBeenCalledWith([], "upgraded", t.fresh);
  });

  it("@req ACCT-PAY-14[badger-desktop] @req ACCT-PAY-14[parrot] @req ACCT-PAY-16[badger-desktop] @req ACCT-PAY-16[parrot] pays the plan picked on the plans page with the saved card, then says what the account now holds", async () => {
    const onPaid = vi.fn();
    const t = setup({
      items: [],
      storage: starter,
      chosen: { plan: "tier2", addonCount: 0, billingPeriod: "monthly" },
      billing: running(),
      getQuote: async () => upgradeQuote(),
      onPaid,
    });
    t.startCheckout.mockResolvedValue({ url: "", paymentId: "p1", paid: true, savedCard: "paid" });
    expect(screen.getByText("Four times the room")).toBeTruthy();
    expect(id("sizes").textContent).toMatch(/100 GB.*400 GB/);
    expect(id("offer").textContent).toContain("€5.99");
    await waitFor(() => expect(id("today").textContent).toContain("€1.50"));
    expect(screen.queryByTestId("import-quota-period-annual")).toBeNull();
    await pay("Pay €1.50 now with card •••• 4242");
    await screen.findByText("Back to my account");
    expect(t.startCheckout).toHaveBeenCalledWith(expect.objectContaining({ plan: "tier2", savedCardAmountCents: 150 }));
    expect(t.paymentView.open).not.toHaveBeenCalled();
    expect(onPaid).toHaveBeenCalledTimes(1);
    fireEvent.click(id("paid-import"));
    expect(t.props.onContinue).toHaveBeenCalledWith([], "upgraded", t.fresh);
  });

  it("@req ACCT-PAY-16[badger-desktop] @req ACCT-PAY-16[parrot] says a monthly account pays for the rest of the month when it picks a yearly plan", async () => {
    setup({
      items: [],
      storage: starter,
      billingPeriod: "monthly",
      chosen: { plan: "tier2", addonCount: 0, billingPeriod: "annual" },
      billing: running(),
      getQuote: async () => upgradeQuote({ renewal: { billingPeriod: "annual", amountCents: 5990 } }),
    });
    expect((await screen.findByTestId("import-quota-today")).textContent).toContain("for the rest of this month");
    expect(id("offer").textContent).toContain("€59.90");
  });

  it("asks to pay for the plan the account already has without promising more room", () => {
    setup({ items: [], storage: starter, chosen: { plan: "tier1", addonCount: 0, billingPeriod: "monthly" } });
    expect(screen.getByText("Pay for Starter")).toBeTruthy();
    expect(screen.queryByTestId("import-quota-sizes")).toBeNull();
  });

  it("promises 4K at sign-up only on the plans that take it", () => {
    const signUp = { onParrot: vi.fn() };
    setup({ items: [], signUp, chosen: { plan: "tier1", addonCount: 0, billingPeriod: "monthly" } });
    expect(screen.getByText("Videos up to 1080p")).toBeTruthy();
    cleanup();
    setup({ items: [], signUp, chosen: { plan: "tier2", addonCount: 0, billingPeriod: "monthly" } });
    expect(screen.getByText("Videos up to 4K")).toBeTruthy();
  });

  it("frames the card form on the website, and closing the welcome screen goes on like its button", async () => {
    const onParrot = vi.fn();
    const t = setup({ items: [], signUp: { onParrot }, paymentView: "frame", chosen: { plan: "tier2", addonCount: 0, billingPeriod: "monthly" } });
    await pay("Continue to the card");
    const frame = (await screen.findByTestId("payment-frame")) as HTMLIFrameElement;
    expect(frame.getAttribute("src")).toBe(PAGE);
    window.dispatchEvent(
      new MessageEvent("message", { source: frame.contentWindow, origin: window.location.origin, data: { type: "spacefleet:payment-return", paymentId: "p1" } }),
    );
    await screen.findByText("It's paid. Welcome aboard!");
    fireEvent.click(id("paid-parrot"));
    expect(onParrot).toHaveBeenCalledOnce();
    fireEvent.click(id("close"));
    expect(t.props.onContinue).toHaveBeenCalledOnce();
    expect(t.props.onCancel).not.toHaveBeenCalled();
  });

  it("mounts Stripe's form on the website, lets a blocked one be tried again, and never sends the buyer to its address", async () => {
    let complete = () => {};
    loadStripe.mockRejectedValueOnce(new Error("blocked")).mockResolvedValue({
      createEmbeddedCheckoutPage: async ({ onComplete }: { onComplete: () => void }) => {
        complete = onComplete;
        return { mount: () => {}, destroy: () => {} };
      },
    });
    const t = setup({ items: [], signUp: { onParrot: vi.fn() }, paymentView: "frame", chosen: { plan: "tier2", addonCount: 0, billingPeriod: "monthly" } });
    t.startCheckout.mockResolvedValue({
      url: "https://spacefleet.media/en/start?billing=return&payment=p1",
      paymentId: "p1",
      paid: false,
      savedCard: null,
      embeddedPage: { clientSecret: "cs_test_1_secret", publishableKey: "pk_test_1" },
    });
    await pay("Continue to the card");
    fireEvent.click(await screen.findByTestId("import-quota-form-retry"));
    await waitFor(() => expect(loadStripe).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId("embedded-payment")).toBeTruthy();
    expect(screen.queryByTestId("payment-frame")).toBeNull();
    expect(screen.queryByTestId("import-quota-pay-in-browser")).toBeNull();
    await waitFor(() => {
      complete();
      expect(t.completePayment).toHaveBeenCalledWith("p1");
    });
    expect(t.props.openInBrowser).not.toHaveBeenCalled();
  });

  it("offers the next plan up when the library already fits its own", () => {
    setup({ items: [], storage: { ...starter, usedBytes: 99 * GIB } });
    expect(id("offer").dataset.plan).toBe("tier2");
    fireEvent.click(id("cancel"));
  });

  describe("the automatic plan as the other way out", () => {
    const withAuto = (result: "moved" | "declined" | "unavailable") => {
      const auto = {
        setAutoScale: vi.fn(async () => ({ autoScale: null })),
        makeAutoScaleRoom: vi.fn(async () => ({ result })),
      };
      const saved = billing({ autoScale: null, subscription: { live: true, cancelAtPeriodEnd: false, card: savedCard } as BillingStatus["subscription"] });
      const t = setup({ billing: saved, storage: { ...starter, usedBytes: 90 * GIB }, getQuote: vi.fn(async () => upgradeQuote()), autoScale: auto });
      return { ...t, auto };
    };
    const turnOn = async () => {
      const option = id("auto-scale") as HTMLButtonElement;
      expect(option.disabled).toBe(true);
      tickBoth();
      await waitFor(() => expect(option.disabled).toBe(false));
      fireEvent.click(option);
    };

    it("turns it on with both boxes, makes room for the import and goes on", async () => {
      const t = withAuto("moved");
      await turnOn();
      await waitFor(() => expect(t.props.onContinue).toHaveBeenCalledWith(["a"], "upgraded", t.fresh));
      expect(t.auto.setAutoScale).toHaveBeenCalledWith({ enabled: true, billingPeriod: "monthly", acceptTerms: true, startNow: true });
      expect(t.startCheckout).not.toHaveBeenCalled();
    });

    it("stays open and says so when the bank refuses the card", async () => {
      const t = withAuto("declined");
      await turnOn();
      expect((await screen.findByTestId("import-quota-card-refused")).textContent).toContain("Your bank refused card •••• 4242");
      expect(t.props.onContinue).not.toHaveBeenCalled();
    });

    it("does not blame the bank when no payment was tried", async () => {
      const t = withAuto("unavailable");
      await turnOn();
      const error = (await screen.findByTestId("import-quota-error")).textContent;
      expect(error).toContain("The automatic plan is on");
      expect(error).not.toContain("bank");
      expect(t.props.onContinue).not.toHaveBeenCalled();
    });

    it("@req ACCT-SCALE-03[web] @req ACCT-SCALE-03[badger-desktop] asks for another card, never the one the bank refused for the automatic move", async () => {
      const declined = { at: "2026-12-28T00:00:00Z", reason: "other" as const, retryAt: null };
      const t = setup({
        billing: billing({
          autoScale: { billingPeriod: "monthly", enabledAt: "2026-12-01T00:00:00Z", mayStoreAbove1080p: false, declined },
          subscription: { live: true, cancelAtPeriodEnd: false, card: savedCard } as BillingStatus["subscription"],
        }),
        storage: { ...starter, usedBytes: 90 * GIB },
        getQuote: vi.fn(async () => upgradeQuote()),
      });
      expect((await screen.findByTestId("import-quota-card-refused")).textContent).toBe("Your bank refused card •••• 4242. Enter another card.");
      await pay("Upgrade for €5.99 a month");
      await waitFor(() => expect(t.paymentView.open).toHaveBeenCalled());
      expect(t.startCheckout).toHaveBeenCalledTimes(1);
      expect(t.startCheckout).toHaveBeenCalledWith(expect.not.objectContaining({ savedCardAmountCents: expect.anything() }));
    });

    it("asks for another card right after the bank refuses the one it was turned on with", async () => {
      const t = withAuto("declined");
      await turnOn();
      await screen.findByTestId("import-quota-card-refused");
      await waitFor(() => expect(button().disabled).toBe(false));
      fireEvent.click(button());
      await waitFor(() => expect(t.startCheckout).toHaveBeenCalledTimes(1));
      expect(t.startCheckout).toHaveBeenCalledWith(expect.not.objectContaining({ savedCardAmountCents: expect.anything() }));
    });

    it("is not offered without a saved card", () => {
      setup({ billing: billing({ autoScale: null }), autoScale: { setAutoScale: vi.fn(), makeAutoScaleRoom: vi.fn() } });
      expect(screen.queryByTestId("import-quota-auto-scale")).toBeNull();
    });
  });

  describe("busy servers", () => {
    const busy = { title: "Too much traffic right now", body: "Paid plans keep priority.", onSeePlans: vi.fn() };

    it("@req STOR-BW-10[badger-desktop] offers the cheapest plan that holds the library, then says to press play again", async () => {
      const t = setup({ items: [], busy });
      expect(screen.getByText(busy.title)).toBeTruthy();
      expect(id("offer").getAttribute("data-plan")).toBe("mini");
      expect(screen.getByText("Keeps playing when servers are busy")).toBeTruthy();
      expect(id("period-annual")).toBeTruthy();
      expect(screen.queryByTestId("import-quota-summary")).toBeNull();
      t.startCheckout.mockResolvedValue({ url: "", paymentId: "p1", paid: true, savedCard: "paid" });
      await pay("Upgrade for €2.99 a month");
      await screen.findByText("It's paid. Press play again!");
      expect(t.props.onContinue).not.toHaveBeenCalled();
      fireEvent.click(id("paid-import"));
      expect(t.props.onContinue).toHaveBeenCalledTimes(1);
    });

    it("@req STOR-BW-10[badger-desktop] offers the plan it is given, with a way to all plans", () => {
      setup({ items: [], storage: starter, busy: { ...busy, plan: "tier3" } });
      expect(id("offer").getAttribute("data-plan")).toBe("tier3");
      fireEvent.click(id("see-plans"));
      expect(busy.onSeePlans).toHaveBeenCalledTimes(1);
    });
  });

  describe("videos above 1080p", () => {
    const above = { itemIds: ["a"], resolution: "4K", time: null, estimating: false, onImport1080p: vi.fn() };
    const small = { ...film, bytes: 4 * GIB };

    it.each([
      ["Free", free],
      ["Starter", starter],
    ])("@req INGS-QUAL-06[badger-desktop] offers Standard from %s although there is room, with the 1080p version as the other way", (_name, storage) => {
      const onImport1080p = vi.fn();
      setup({ items: [small], storage, above1080p: { ...above, onImport1080p } });
      expect(screen.getByText("Interstellar is in 4K")).toBeTruthy();
      expect(id("offer").getAttribute("data-plan")).toBe("tier2");
      expect(screen.queryByTestId("import-quota-summary")).toBeNull();
      expect(screen.queryByTestId("import-quota-continue")).toBeNull();
      fireEvent.click(id("1080p"));
      expect(onImport1080p).toHaveBeenCalledTimes(1);
    });

    it("@req INGS-QUAL-06[badger-desktop] offers Scale when Standard is too small for the import", () => {
      setup({ items: [{ ...film, bytes: 500 * GIB }], storage: starter, above1080p: above });
      expect(id("offer").getAttribute("data-plan")).toBe("tier3");
    });

    it("@req INGS-QUAL-06[badger-desktop] says how long the 1080p version takes once it is known", () => {
      setup({ items: [small], above1080p: { ...above, estimating: true } });
      const estimating = id("1080p").textContent;
      cleanup();
      setup({ items: [small], above1080p: { ...above, time: "about 25 minutes" } });
      expect(id("1080p").textContent).toContain("about 25 minutes");
      cleanup();
      setup({ items: [small], above1080p: above });
      expect(estimating).toContain(id("1080p").textContent);
      expect(estimating).not.toBe(id("1080p").textContent);
    });
  });

  it("keeps the button closed while the billing state is unknown", () => {
    setup({ billing: billing({ checkoutAllowed: false, checkoutBlockedReason: "renewal_pending" }) });
    expect(button().disabled).toBe(true);
    expect(id("upgrade-unavailable").textContent).toBe("unavailable:renewal_pending");
  });
});

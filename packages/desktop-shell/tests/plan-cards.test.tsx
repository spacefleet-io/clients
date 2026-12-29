// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PlanCards, type PlanCardsProps } from "../src/components/plan-cards";
import { planBookingText } from "../src/components/plan-booking-text";
import { PlanMoveDialog, type PlanMoveDialogProps } from "../src/components/plan-move-dialog";

const GIB = 1024 ** 3;
afterEach(cleanup);

const cards = (over: Partial<PlanCardsProps> = {}) => {
  const props: PlanCardsProps = {
    app: "badger",
    language: "en",
    testIdPrefix: "p",
    current: { plan: "tier1", addonCount: 0, billingPeriod: "monthly", limitBytes: 100 * GIB, referralBonusBytes: 0, usedBytes: 32 * GIB },
    period: "monthly",
    onPeriod: vi.fn(),
    scaleBlocks: 0,
    onScaleBlocks: vi.fn(),
    founder: false,
    busy: false,
    paidUnavailable: false,
    freeUnavailable: false,
    onChoose: vi.fn(),
    ...over,
  };
  render(<PlanCards {...props} />);
  return props;
};
const id = (name: string) => screen.getByTestId(`p-${name}`);
const choose = (plan: string) => id(`choose-${plan}`) as HTMLButtonElement;

describe("PlanCards", () => {
  it("@req ACCT-PAY-16[badger-desktop] @req ACCT-PAY-16[parrot] shows each plan's lasting price and one button, and hands over the plan picked", () => {
    const props = cards();
    expect(id("price-tier2").textContent).toBe("€5.99 a month");
    expect(screen.queryByTestId("p-billed-tier2")).toBeNull();
    expect(choose("tier1").disabled).toBe(true);
    expect(choose("tier1").textContent).toBe("Current plan");
    expect(id("card-tier2").contains(id("next-step"))).toBe(true);
    fireEvent.click(choose("tier2"));
    expect(props.onChoose).toHaveBeenCalledWith({ plan: "tier2", addonCount: 0, billingPeriod: "monthly" });
  });

  it("offers the other period on the current plan, with the yearly total", () => {
    const props = cards({ period: "annual" });
    expect(id("billed-tier1").textContent).toBe("€29.90 a year");
    expect(screen.queryByTestId("p-billed-free")).toBeNull();
    expect(choose("tier1").textContent).toBe("Switch to yearly");
    fireEvent.click(choose("tier1"));
    expect(props.onChoose).toHaveBeenCalledWith({ plan: "tier1", addonCount: 0, billingPeriod: "annual" });
  });

  it("puts Starter forward on Free, and keeps an older Free account's own size", () => {
    cards({ current: { plan: "free", addonCount: 0, billingPeriod: null, limitBytes: 20 * GIB, referralBonusBytes: 0, usedBytes: 0 } });
    expect(id("card-tier1").contains(id("next-step"))).toBe(true);
    expect(id("storage-free").textContent).toBe("20 GB");
  });

  it("lets a Scale account change its blocks", () => {
    const props = cards({ current: { plan: "tier3", addonCount: 1, billingPeriod: "monthly", limitBytes: 1500 * GIB, referralBonusBytes: 0, usedBytes: 0 }, scaleBlocks: 2 });
    expect(id("storage-tier3").textContent).toBe("2000 GB");
    fireEvent.click(choose("tier3"));
    expect(props.onChoose).toHaveBeenCalledWith({ plan: "tier3", addonCount: 2, billingPeriod: "monthly" });
    fireEvent.change(id("scale-blocks"), { target: { value: "-3" } });
    expect(props.onScaleBlocks).toHaveBeenCalledWith(0);
  });

  it("lets the current plan be paid when it is due, and closes the greyed plans", () => {
    const props = cards({ payLabel: "Pay now", freeUnavailable: true });
    expect(choose("tier1").textContent).toBe("Pay now");
    fireEvent.click(choose("tier1"));
    expect(props.onChoose).toHaveBeenCalledTimes(1);
    expect(choose("free").disabled).toBe(true);
  });
});

describe("PlanMoveDialog", () => {
  const body = (over: Partial<PlanMoveDialogProps>) => {
    render(
      <PlanMoveDialog
        language="en"
        testIdPrefix="p"
        pick={{ plan: "mini", addonCount: 0, billingPeriod: "monthly" }}
        current={{ plan: "tier1", addonCount: 0 }}
        founder={false}
        startsAt="2027-02-10T12:00:00.000Z"
        paidToday={false}
        working={false}
        onConfirm={() => {}}
        onCancel={() => {}}
        {...over}
      />,
    );
    const text = id("move-body").textContent;
    cleanup();
    return text;
  };

  it("says when the change starts and that nothing is paid today", () => {
    const later = body({});
    expect(later).toMatch(/You keep Starter until .*2027, then Mini with 30 GB for €1\.49 a month\. Nothing to pay today\./);
    expect(body({ startsAt: null })).toContain("Mini starts right away, with 30 GB. Nothing to pay today.");
    expect(body({ pick: { plan: "tier1", addonCount: 0, billingPeriod: "annual" } })).toContain("€29.90 a year");
  });

  // @bugfix @req ACCT-PLAN-19
  it("gives the price and says it is paid today when the renewal is due, in every language", () => {
    const due = { startsAt: null, paidToday: true };
    expect(body(due)).toBe("Mini starts today, with 30 GB, for €1.49 a month. Your saved card is charged today.");
    expect(body({ ...due, pick: { plan: "tier1", addonCount: 0, billingPeriod: "annual" } })).toBe(
      "Starter starts today, with 100 GB, for €29.90 a year. Your saved card is charged today.",
    );
    const nothingToPay = { en: /Nothing to pay/, fr: /Rien à payer/, nl: /betaal je niets/, de: /zahlst du nichts/, es: /no pagas nada/ } as const;
    for (const language of ["en", "fr", "nl", "de", "es"] as const) {
      const text = body({ ...due, language });
      console.info("[plan-move] due", language, text);
      expect(text).toContain("Mini");
      expect(text).toMatch(/1[.,]49/);
      expect(text).not.toMatch(nothingToPay[language]);
      expect(text).not.toMatch(/[{}]/);
    }
  });

  it("calls a switch of period on Scale a switch, and fewer blocks a smaller plan", () => {
    const pick = { plan: "tier3", addonCount: 1, billingPeriod: "annual" } as const;
    expect(body({ pick, current: { plan: "tier3", addonCount: 1 } })).toMatch(/^You pay for Scale by the month until /);
    expect(body({ pick, current: { plan: "tier3", addonCount: 2 } })).toMatch(/^You keep Scale until .*then Scale with 1500 GB/);
  });
});

describe("planBookingText", () => {
  const booked = { plan: "tier3", addonCount: 0, billingPeriod: "annual", effectiveAt: "2027-02-10T12:00:00.000Z" };

  it("@req ACCT-PLAN-12 says what a booked change really changes: the plan, its size or how it is paid", () => {
    expect(planBookingText("en", { plan: "tier3", addonCount: 0 }, booked)).toMatch(/^You pay for Scale by the year from .*2027/);
    expect(planBookingText("en", { plan: "tier3", addonCount: 0 }, { ...booked, billingPeriod: "monthly" })).toMatch(/^You pay for Scale by the month from /);
    expect(planBookingText("en", { plan: "tier3", addonCount: 2 }, booked)).toMatch(/^Your plan changes to Scale \(1000 GB\) on /);
    expect(planBookingText("en", { plan: "tier3", addonCount: 0 }, { ...booked, plan: "tier1" })).toMatch(/^Your plan changes to Starter on /);
  });
});

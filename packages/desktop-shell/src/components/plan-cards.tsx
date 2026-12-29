import type { ReactNode } from "react";
import { cn } from "@space/ui";
import { formatLocalizedStorage, storageUnitName } from "@space/shared/format";
import type { ClientUiLanguage } from "@space/shared/i18n";
import {
  FOUNDER_DISCOUNT_PERCENT,
  PLAN_CONFIG,
  PLAN_ORDER,
  hasFounderPrice,
  isPlanId,
  planMonthlyPrice,
  planStorageGb,
  planYearlyPrice,
  type BillingPeriod,
  type PlanId,
} from "@space/shared/storagePlans";
import badgerWave from "../assets/badger-wave.webp";
import parrotSit from "../assets/parrot-sit.webp";
import type { PlanPick } from "../planPick";
import { planCardsText } from "./plan-cards-strings";
import { storageUpgradeText } from "./storage-upgrade-strings";

/** What yearly billing saves at most, from the list prices, rounded down. */
const MAX_YEARLY_SAVING_PERCENT = Math.max(
  ...PLAN_ORDER.filter((plan) => plan !== "free").map((plan) => {
    const yearOfMonths = planMonthlyPrice({ plan, addonCount: 0 }, "monthly") * 12;
    return Math.floor((1 - planYearlyPrice({ plan, addonCount: 0 }) / yearOfMonths) * 100);
  }),
);

/** "save up to 32%", next to every monthly / yearly switch (WEB-PRICE-02). */
export const yearlySavingText = (language: ClientUiLanguage) =>
  planCardsText(language)("saveUpTo", { percent: MAX_YEARLY_SAVING_PERCENT });

export type PlanCardsProps = {
  app: "badger" | "parrot";
  language: ClientUiLanguage;
  testIdPrefix: string;
  /** The account's plan; `billingPeriod` null when it has none. `limitBytes` includes `referralBonusBytes` (ACCT-REF-02). */
  current: {
    plan: string;
    addonCount: number;
    billingPeriod: BillingPeriod | null;
    limitBytes: number;
    referralBonusBytes: number;
    usedBytes: number;
  };
  /** The period shown. */
  period: BillingPeriod;
  onPeriod: (period: BillingPeriod) => void;
  /** Extra 500 GB blocks shown on Scale. */
  scaleBlocks: number;
  onScaleBlocks: (blocks: number) => void;
  founder: boolean;
  busy: boolean;
  paidUnavailable: boolean;
  freeUnavailable: boolean;
  /** Set when the current plan itself can be paid (a renewal, the end of the free months): its button's label. */
  payLabel?: string;
  /** Notes and account state, between the heading and the cards. */
  children?: ReactNode;
  onChoose: (pick: PlanPick) => void;
};

/** The five plans with their lasting price and one button each (ACCT-PAY-16, ACCT-PLAN-04/15). */
export function PlanCards({
  app,
  language,
  testIdPrefix,
  current,
  period,
  onPeriod,
  scaleBlocks,
  onScaleBlocks,
  founder,
  busy,
  paidUnavailable,
  freeUnavailable,
  payLabel,
  children,
  onChoose,
}: PlanCardsProps) {
  const text = planCardsText(language);
  const windowText = storageUpgradeText(language);
  const money = new Intl.NumberFormat(language, { style: "currency", currency: "EUR" });
  const gb = (size: number) => `${size} ${storageUnitName("GB", language)}`;
  const usage = {
    used: formatLocalizedStorage(current.usedBytes, language),
    limit: formatLocalizedStorage(current.limitBytes, language),
  };
  const currentIndex = isPlanId(current.plan) ? PLAN_ORDER.indexOf(current.plan) : 0;
  // Mini is a small step from Free: Starter is the one put forward.
  const nextStep: PlanId | undefined = currentIndex < 2 ? "tier1" : PLAN_ORDER[currentIndex + 1];

  const renderCard = (plan: PlanId) => {
    const pick: PlanPick = { plan, addonCount: plan === "tier3" ? scaleBlocks : 0, billingPeriod: period };
    const onThisPlan = plan === current.plan && (plan !== "tier3" || scaleBlocks === current.addonCount);
    const samePeriod = plan === "free" || current.billingPeriod === null || current.billingPeriod === period;
    const isCurrent = onThisPlan && samePeriod;
    const payable = isCurrent && plan !== "free" && payLabel !== undefined;
    const greyed = plan === "free" ? freeUnavailable : paidUnavailable;
    const best = plan === nextStep && !greyed;
    const asFounder = founder && hasFounderPrice(plan);
    // An account opened before Free went to 10 GB keeps its 20 GB (ACCT-FREE-01).
    const size = isCurrent && plan === "free" ? gb(Math.round((current.limitBytes - current.referralBonusBytes) / 1024 ** 3)) : gb(planStorageGb(pick));
    const label = payable
      ? payLabel
      : isCurrent
        ? text("current")
        : onThisPlan
          ? text(period === "annual" ? "toYearly" : "toMonthly")
          : plan === "free"
            ? text("backToFree")
            : text("choose", { plan: PLAN_CONFIG[plan].title });
    return (
      <div
        key={plan}
        data-testid={`${testIdPrefix}-card-${plan}`}
        data-greyed={greyed ? "true" : "false"}
        className={cn(
          "relative flex flex-col rounded-[18px] border-2 bg-[hsl(232_22%_18%)] px-[18px] pb-[18px] pt-6",
          best ? "border-primary" : "border-transparent",
          greyed && "opacity-50",
        )}
      >
        {best ? (
          <span
            data-testid={`${testIdPrefix}-next-step`}
            className="absolute -top-3 right-3.5 rounded-[9px] bg-primary px-2.5 py-0.5 text-xs font-bold text-[hsl(231_40%_10%)]"
          >
            {text("nextStep")}
          </span>
        ) : null}
        <div className="font-semibold">{PLAN_CONFIG[plan].title}</div>
        <div className="mt-1 whitespace-nowrap text-[30px] font-bold leading-tight" data-testid={`${testIdPrefix}-storage-${plan}`}>
          {size}
        </div>
        <div className="mt-3 text-xl font-bold" data-testid={`${testIdPrefix}-price-${plan}`}>
          {text("perMonth", { price: money.format(planMonthlyPrice(pick, period, asFounder)) })}
        </div>
        {asFounder ? (
          <>
            <div className="text-sm text-[hsl(228_20%_76%)] line-through" data-testid={`${testIdPrefix}-list-price-${plan}`}>
              {text("perMonth", { price: money.format(planMonthlyPrice(pick, period)) })}
            </div>
            <div className="text-xs font-semibold text-primary" data-testid={`${testIdPrefix}-founder-${plan}`}>
              {text("founder", { percent: FOUNDER_DISCOUNT_PERCENT })}
            </div>
          </>
        ) : null}
        <div className="min-h-5 text-sm text-[hsl(228_20%_76%)]">
          {plan !== "free" && period === "annual" ? (
            <span data-testid={`${testIdPrefix}-billed-${plan}`}>
              {text("perYear", { price: money.format(planYearlyPrice(pick, asFounder)) })}
            </span>
          ) : null}
        </div>
        {plan === "tier3" ? (
          <label className="mb-4 mt-2 block text-xs text-[hsl(228_20%_76%)]">
            {text("blocks", { size: gb(PLAN_CONFIG.tier3.addon.stepGb) })}
            <span className="mt-1 flex items-center gap-2">
              <input
                type="number"
                min={0}
                step={1}
                value={scaleBlocks}
                disabled={busy || greyed}
                onChange={(event) => onScaleBlocks(Math.max(0, Math.trunc(Number(event.target.value) || 0)))}
                data-testid={`${testIdPrefix}-scale-blocks`}
                className="w-14 rounded-lg bg-[hsl(231_18%_28%)] px-2 py-1 text-sm text-foreground"
              />
              {text("blocksPrice", {
                price: money.format(period === "annual" ? PLAN_CONFIG.tier3.addon.annualPerStep / 12 : PLAN_CONFIG.tier3.addon.monthly),
              })}
            </span>
          </label>
        ) : null}
        <button
          type="button"
          disabled={busy || greyed || (isCurrent && !payable)}
          onClick={() => onChoose(pick)}
          data-testid={`${testIdPrefix}-choose-${plan}`}
          className={cn(
            "mt-auto w-full rounded-xl px-2 py-2.5 text-sm font-bold transition enabled:hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
            best || payable ? "bg-primary text-[hsl(231_40%_10%)]" : "bg-[hsl(231_18%_28%)] text-foreground",
            isCurrent && !payable && "text-[hsl(228_20%_76%)]",
          )}
        >
          {label}
        </button>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-5">
        <img src={app === "badger" ? badgerWave : parrotSit} alt="" className="h-[110px] w-auto" />
        <div className="min-w-[220px] flex-1">
          <h2 className="text-[28px] font-bold leading-tight">{text("title")}</h2>
          <p className="mt-1 text-[hsl(228_20%_78%)]" data-testid={`${testIdPrefix}-usage`}>
            {isPlanId(current.plan) && current.plan !== "free"
              ? text("usageOn", { ...usage, plan: PLAN_CONFIG[current.plan].title })
              : text("usage", usage)}
          </p>
        </div>
        <div role="radiogroup" aria-label={text("period")} className="flex rounded-xl bg-[hsl(231_18%_26%)] p-1 text-sm">
          {(["monthly", "annual"] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={period === value}
              onClick={() => onPeriod(value)}
              data-testid={`${testIdPrefix}-period-${value}`}
              className={cn(
                "rounded-[9px] px-4 py-[7px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                period === value && "bg-primary text-[hsl(231_40%_10%)]",
              )}
            >
              {value === "monthly" ? (
                windowText("monthly")
              ) : (
                <>
                  {windowText("yearly")} <b>{yearlySavingText(language)}</b>
                </>
              )}
            </button>
          ))}
        </div>
      </div>
      {children}
      {/* Five in a row when they fit, else three then two: never one card alone under four. */}
      <div className="@container pt-1">
        <div className="grid grid-cols-2 gap-4 @min-[540px]:grid-cols-3 @min-[889px]:grid-cols-5">{PLAN_ORDER.map(renderCard)}</div>
      </div>
    </div>
  );
}

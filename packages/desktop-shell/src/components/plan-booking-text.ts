import { formatAccessDate } from "@space/shared/effectiveAccess";
import { storageUnitName } from "@space/shared/format";
import type { ClientUiLanguage } from "@space/shared/i18n";
import { PLAN_CONFIG, isPlanId, planStorageGb } from "@space/shared/storagePlans";
import { planCardsText } from "./plan-cards-strings";

type HeldPlan = { plan: string; addonCount: number };

/** The same plan with the same blocks: only the billing period can differ. */
export const isSamePlan = (a: HeldPlan, b: HeldPlan) => a.plan === b.plan && a.addonCount === b.addonCount;

/** The change booked for the next payment (ACCT-PLAN-07/12): another plan, another size of Scale, or the other period. */
export const planBookingText = (
  language: ClientUiLanguage,
  current: HeldPlan,
  booked: HeldPlan & { billingPeriod: string | null; effectiveAt: string },
): string => {
  const text = planCardsText(language);
  const title = isPlanId(booked.plan) ? PLAN_CONFIG[booked.plan].title : booked.plan;
  const date = formatAccessDate(booked.effectiveAt, language) ?? "";
  if (isSamePlan(current, booked)) return text(booked.billingPeriod === "annual" ? "bookedYearly" : "bookedMonthly", { plan: title, date });
  // Fewer blocks keep the plan's name: the size says what changes.
  const plan =
    current.plan === booked.plan && isPlanId(booked.plan)
      ? `${title} (${planStorageGb({ plan: booked.plan, addonCount: booked.addonCount })} ${storageUnitName("GB", language)})`
      : title;
  return text("bookedPlan", { plan, date });
};

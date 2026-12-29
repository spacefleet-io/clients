import { paymentsNotOpen, resolvePlanAction, type BillingStatus, type PaidPlanId } from "@space/shared/billingCheckout";
import { planStorageGb, type BillingPeriod, type PlanChoice } from "@space/shared/storagePlans";

/** A plan picked on a plans page, with the period shown there. */
export type PlanPick = PlanChoice & { billingPeriod: BillingPeriod };

/**
 * Whether a picked plan opens the payment window (ACCT-PAY-14): a paid plan that is paid now, either because no paid
 * period runs (first payment, renewal, the end of the free months) or because it is a move up. The sizes compared are
 * the catalogue's: an account's own limit can differ from its plan's. A move down, a period switch and Free
 * take the short confirmation.
 */
export const opensPaymentWindow = <T extends PlanChoice>(
  pick: T,
  current: PlanChoice,
  billing: BillingStatus | null,
): pick is T & { plan: PaidPlanId } =>
  pick.plan !== "free" &&
  !paymentsNotOpen(billing) &&
  (resolvePlanAction(pick.plan, billing).kind === "checkout" || planStorageGb(pick) > planStorageGb(current));

/**
 * When a change confirmed without the payment window starts (ACCT-PLAN-07): the end of the running paid period, or null
 * for right away. A paid plan cancels an open return to free, which gives back the end date the request had extended
 * (ACCT-PLAN-19). When that date is over, or comes later today, the renewal charges the saved card today: `paidToday`.
 */
export const planMoveStart = (
  pick: PlanChoice,
  billing: BillingStatus | null,
  paidUntil: string | null | undefined,
): { startsAt: string | null; paidToday: boolean } => {
  const paid = pick.plan !== "free";
  const date = billing?.provider === "stancer" && !billing.paymentDeadline ? ((paid ? billing.keepRenewsAt : null) ?? paidUntil) : null;
  if (!date) return { startsAt: null, paidToday: false };
  const paidToday = paid && Date.parse(date) < new Date().setHours(24, 0, 0, 0);
  return { startsAt: !paidToday && Date.parse(date) > Date.now() ? date : null, paidToday };
};

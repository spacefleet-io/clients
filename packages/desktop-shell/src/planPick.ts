import { paymentsNotOpen, resolvePlanAction, type BillingStatus, type PaidPlanId } from "@space/shared/billingCheckout";
import { planStorageGb, type BillingPeriod, type PlanChoice } from "@space/shared/storagePlans";

/** A plan picked on a plans page, with the period shown there. */
export type PlanPick = PlanChoice & { billingPeriod: BillingPeriod };

/**
 * Whether a picked plan opens the payment window (ACCT-PAY-14): a paid plan that is paid now, either because no paid
 * period runs (first payment, renewal, the end of the free months) or because it is a move up. The sizes compared are
 * the catalogue's: an account's own limit can differ from its plan's. A move down, a period switch and Free cost
 * nothing today and take the short confirmation.
 */
export const opensPaymentWindow = <T extends PlanChoice>(
  pick: T,
  current: PlanChoice,
  billing: BillingStatus | null,
): pick is T & { plan: PaidPlanId } =>
  pick.plan !== "free" &&
  !paymentsNotOpen(billing) &&
  (resolvePlanAction(pick.plan, billing).kind === "checkout" || planStorageGb(pick) > planStorageGb(current));

/** When a change that costs nothing today starts (ACCT-PLAN-07): the end of the running paid period, or null for right away. */
export const planMoveStartsAt = (billing: BillingStatus | null, paidUntil: string | null | undefined): string | null =>
  billing?.provider === "stancer" && !billing.paymentDeadline && paidUntil && Date.parse(paidUntil) > Date.now() ? paidUntil : null;

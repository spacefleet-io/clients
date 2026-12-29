/** The window's side of the account's plan (ACCT-PAY-01, ACCT-PLAN-07), one version for every desktop app (REL-FAM-02). */
export { createPlanClient, planChangeLog, unwrapBilling, useBridgePlanChange, type PlanClient } from "./client";
export { planResultText, planUnavailableText } from "./strings";
export type { AccountSubscription, BillingResult, CheckoutInput, DesktopBillingBridge, PlanOptions, QuoteInput } from "./types";

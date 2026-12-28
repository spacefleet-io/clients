import { usePlanChange } from "@space/desktop-shell/hooks";
import {
  PlanChangeRefusal,
  isStancerPaymentUrl,
  planChangeMessage,
  type AutoScaleApi,
  type PlanChangeApi,
  type PlanChangeResult,
  type PlanUnavailableReason,
} from "@space/shared/billingCheckout";
import { formatAccessDate } from "@space/shared/effectiveAccess";
import { formatLocalizedStorage } from "@space/shared/format";
import type { ParrotBillingResult, ParrotLanguage } from "../../shared/ipc";
import type { ParrotStringKey, Translate } from "./i18n";

export const planChangeLog = {
  info: (message: string, details?: Record<string, unknown>) => console.info(`[plan-change] ${message}`, details ?? {}),
  warn: (message: string, details?: Record<string, unknown>) => console.warn(`[plan-change] ${message}`, details ?? {}),
};

/** A main-process billing result as the shared plan change expects it: the value, or a refusal carrying the API code. */
export const unwrapBilling = async <T>(call: Promise<ParrotBillingResult<T>>): Promise<T> => {
  const result = await call;
  if (!result.ok) throw new PlanChangeRefusal(result.code, result.excessBytes);
  return result.value;
};

export const planChangeApi: PlanChangeApi = {
  updateSubscription: (plan, options) => unwrapBilling(window.parrot.updateSubscription(plan, options)),
  startCheckout: (input) => unwrapBilling(window.parrot.startCheckout(input)),
  completePayment: (paymentId) => unwrapBilling(window.parrot.completePayment(paymentId)),
};

export const autoScaleApi: AutoScaleApi = {
  setAutoScale: (input) => unwrapBilling(window.parrot.setAutoScale(input)),
  makeAutoScaleRoom: (bytes) => unwrapBilling(window.parrot.makeAutoScaleRoom(bytes)),
};

/** `window.open` goes to the system browser (main's window-open handler); only Stancer's page is opened as a checkout. */
export const openPaymentPage = (url: string) => {
  if (!isStancerPaymentUrl(url)) {
    planChangeLog.warn("open-hosted-page-refused", { host: URL.canParse(url) ? new URL(url).host : null });
    return;
  }
  planChangeLog.info("open-hosted-page", { host: new URL(url).host });
  window.open(url, "_blank", "noopener,noreferrer");
};

/** ACCT-PAY-05: main hands over `parrot://billing/return` links; the plan change then checks that payment at once. */
export const subscribePaymentReturn = (listener: (paymentId: string) => void) => window.parrot.onPaymentReturn(listener);

/** The shared plan change bound to main's billing calls: the plan screen and setup's Renew (ACCT-UNPAID-06) use it. */
export const useParrotPlanChange = () =>
  usePlanChange({ api: planChangeApi, openUrl: openPaymentPage, onPaymentReturn: subscribePaymentReturn, log: planChangeLog });

export const UNAVAILABLE_KEYS: Record<PlanUnavailableReason, ParrotStringKey> = {
  billing_unknown: "plan.unavailable.billingUnknown",
  renewal_pending: "plan.unavailable.renewalPending",
};

/** What happened, in words, for a finished plan change (which message: the shared `planChangeMessage`). */
export const planResultText = (t: Translate, result: PlanChangeResult, language: ParrotLanguage): string => {
  const message = planChangeMessage(result);
  switch (message.id) {
    case "changed":
      return t("plan.result.changed");
    case "paid":
      return t("plan.result.paid");
    case "refused":
      return t("plan.result.refused");
    case "canceled":
      return t("plan.result.canceled");
    case "endsAt": {
      const date = formatAccessDate(message.effectiveAt, language);
      return date ? t("plan.endsOn", { date }) : t("plan.result.changed");
    }
    case "booked": {
      const date = formatAccessDate(message.effectiveAt, language);
      return date ? t("plan.booked", { date }) : t("plan.result.changed");
    }
    case "bookingCancelled":
      return t("plan.bookingCancelled");
    case "unchanged":
      return t("plan.unchanged");
    case "tooLarge":
      return t("plan.tooLarge", { excess: formatLocalizedStorage(message.excessBytes, language) });
    case "stopped":
      return t("plan.result.stopped");
    case "timeout":
      return t("plan.result.timeout");
    case "unavailable":
      return t(UNAVAILABLE_KEYS[message.reason]);
    case "paymentsUnavailable":
      return t("plan.error.paymentsUnavailable");
    case "checkoutInProgress":
      return t("plan.error.checkoutInProgress");
    case "generic":
      return t("plan.error.generic");
  }
};

import { PlanChangeRefusal, isPaymentPageUrl, type AutoScaleApi, type PlanChangeApi } from "@space/shared/billingCheckout";
import { usePlanChange } from "../hooks";
import type { BillingResult, DesktopBillingBridge } from "./types";

export const planChangeLog = {
  info: (message: string, details?: Record<string, unknown>) => console.info(`[plan-change] ${message}`, details ?? {}),
  warn: (message: string, details?: Record<string, unknown>) => console.warn(`[plan-change] ${message}`, details ?? {}),
};

/** A main-process billing result as the shared plan change expects it: the value, or a refusal carrying the API code. */
export const unwrapBilling = async <T>(call: Promise<BillingResult<T>>): Promise<T> => {
  const result = await call;
  if (!result.ok) throw new PlanChangeRefusal(result.code, result.excessBytes);
  return result.value;
};

export type PlanClient = {
  planChangeApi: PlanChangeApi;
  autoScaleApi: AutoScaleApi;
  /** `window.open` goes to the system browser (main's window-open handler); only the payment provider's page is opened as a checkout. */
  openPaymentPage: (url: string) => void;
  /** ACCT-PAY-05: main hands over `<scheme>://billing/return` links; the plan change then checks that payment at once. */
  subscribePaymentReturn: (listener: (paymentId: string) => void) => () => void;
};

/** The shared plan change's calls on an app's bridge, read at each call. Make one per window: hooks keep its functions. */
export const createPlanClient = (bridge: () => DesktopBillingBridge): PlanClient => ({
  planChangeApi: {
    updateSubscription: (plan, options) => unwrapBilling(bridge().updateSubscription(plan, options)),
    startCheckout: (input) => unwrapBilling(bridge().startCheckout(input)),
    completePayment: (paymentId) => unwrapBilling(bridge().completePayment(paymentId)),
  },
  autoScaleApi: {
    setAutoScale: (input) => unwrapBilling(bridge().setAutoScale(input)),
    makeAutoScaleRoom: (bytes) => unwrapBilling(bridge().makeAutoScaleRoom(bytes)),
  },
  openPaymentPage: (url) => {
    if (!isPaymentPageUrl(url)) {
      planChangeLog.warn("open-hosted-page-refused", { host: URL.canParse(url) ? new URL(url).host : null });
      return;
    }
    planChangeLog.info("open-hosted-page", { host: new URL(url).host });
    window.open(url, "_blank", "noopener,noreferrer");
  },
  subscribePaymentReturn: (listener) => bridge().onPaymentReturn(listener),
});

/** The shared plan change bound to main's billing calls: the plan screen and setup's Renew (ACCT-UNPAID-06) use it. */
export const useBridgePlanChange = (client: PlanClient) =>
  usePlanChange({ api: client.planChangeApi, openUrl: client.openPaymentPage, onPaymentReturn: client.subscribePaymentReturn, log: planChangeLog });

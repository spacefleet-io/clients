import {
  ApiError,
  claimAutoScaleOffer,
  completeStancerPayment,
  getAccountStorage,
  getBillingStatus,
  getCheckoutQuote,
  getMe,
  getSubscription,
  listAccountNotices,
  makeAutoScaleRoom,
  setAutoScale,
  startCheckout,
  updateSubscription,
} from "@space/shared/api";
import { paymentPageLang, type AutoScaleInput } from "@space/shared/billingCheckout";
import type { CheckoutReturnApp } from "@space/shared/checkoutReturn";
import { isNetworkFailure } from "@space/shared/signInError";
import { isPlanId, type BillingPeriod } from "@space/shared/storagePlans";
import type { IpcHandler } from "../account-main/signInIpc";
import type { AccountSubscription, BillingResult, CheckoutInput, PlanOptions, QuoteInput } from "../plan/types";

export type BillingFailure = {
  /** The line for the app's log file. */
  line: string;
  /** Sent as an error report of its own while reports are on (REL-LOG-06): only a failure that is a fault. */
  reported: boolean;
  result: Extract<BillingResult<never>, { ok: false }>;
};

/**
 * What a failed billing call (ACCT-PAY-01) logs and gives the window. The API's error code travels back as `code`
 * (`request_failed` for anything else), with `excessBytes` for a `library_too_large` refusal (ACCT-PLAN-08). A call
 * that never reached the server (the device's network: "fetch failed", DNS, refused) is not a fault: its line stays in
 * the app's log file and is never reported, and `unreachable` lets the window log its own line at info too.
 */
export const billingFailure = (name: string, error: unknown): BillingFailure => {
  const message = error instanceof Error ? error.message : String(error);
  const code = /^[a-z][a-z0-9_]*$/.test(message) ? message : "request_failed";
  const detail = `${code}${code === message ? "" : ` (${message})`}`;
  if (isNetworkFailure(error)) {
    return { line: `[billing] ${name} could not reach the server: ${detail}`, reported: false, result: { ok: false, code, unreachable: true } };
  }
  const excessBytes = error instanceof ApiError ? Number(error.payload.excessBytes) : Number.NaN;
  const result = Number.isFinite(excessBytes) && excessBytes > 0 ? { ok: false as const, code, excessBytes } : { ok: false as const, code };
  return { line: `[billing] ${name} failed: ${detail}`, reported: true, result };
};

/** The channel of each call, the app's own names. */
export type BillingChannels = Record<
  | "getSubscription"
  | "getAccountStorage"
  | "getAccountAccess"
  | "listAccountNotices"
  | "getBillingStatus"
  | "updateSubscription"
  | "setAutoScale"
  | "makeAutoScaleRoom"
  | "claimAutoScaleOffer"
  | "getCheckoutQuote"
  | "startCheckout"
  | "completePayment",
  string
>;

export type BillingDeps = {
  token: () => string | null;
  /** ACCT-PAY-05: the app the payment page comes back to. */
  returnApp: CheckoutReturnApp;
  log: (line: string) => void;
  fail: (line: string) => void;
};

const billingPeriodOf = (value: unknown): BillingPeriod => (value === "monthly" ? "monthly" : "annual");
const addonCountOf = (value: unknown): number => {
  const count = Math.trunc(Number(value));
  return Number.isFinite(count) ? Math.max(count, 0) : 0;
};

/** A desktop app's billing calls in its main process, which alone holds the session token (ACCT-PAY-01). */
export const createBilling = ({ token: sessionToken, returnApp, log, fail }: BillingDeps) => {
  /**
   * A billing call with the session token (ACCT-PAY-01). The API's error code travels back as `code`
   * (an Error thrown across IPC would lose it), worded and logged by `billingFailure`.
   */
  const call = async <T>(name: string, request: (token: string) => Promise<T>): Promise<BillingResult<T>> => {
    const token = sessionToken();
    if (!token) return { ok: false, code: "auth_required" };
    try {
      return { ok: true, value: await request(token) };
    } catch (error) {
      const failure = billingFailure(name, error);
      if (failure.reported) fail(failure.line);
      else log(failure.line);
      return failure.result;
    }
  };

  const completePayment = (paymentId: string) =>
    call("complete", async (token) => {
      const result = await completeStancerPayment(token, paymentId);
      log(`[billing] payment ${result.outcome}${result.reason ? ` reason=${result.reason}` : ""}`);
      return result;
    });

  const registerIpc = (ipc: IpcHandler, channels: BillingChannels): void => {
    ipc.handle(channels.getSubscription, () =>
      call("subscription", async (token): Promise<AccountSubscription> => {
        const sub = await getSubscription(token);
        return {
          plan: sub.plan,
          storageLimitGb: sub.storageLimitGb,
          referralBonusGb: sub.referralBonusGb ?? 0,
          storageUsedGb: sub.storageUsedGb,
          storageAddonCount: sub.storageAddonCount ?? 0,
          paidUntil: sub.paidUntil ?? null,
          billingPeriod: sub.billingPeriod ?? null,
          scheduledChange: sub.scheduledChange ?? null,
          renewalHold: sub.renewalHold ?? null,
        };
      }),
    );
    ipc.handle(channels.getAccountStorage, () =>
      call("account storage", async (token) => {
        const storage = await getAccountStorage(token);
        log(`[account] storage usedBytes=${storage.usedBytes} limitBytes=${storage.limitBytes ?? "unlimited"} apps=${storage.apps.map((a) => `${a.appId}:${a.usedBytes}`).join(",")}`);
        return storage;
      }),
    );
    ipc.handle(channels.getAccountAccess, () =>
      call("access", async (token) => {
        const me = await getMe(token);
        const access = me.access ?? me.user.access ?? null;
        log(`[account] access: ${access?.state ?? "none"}`);
        return access;
      }),
    );
    // UX-NOTICE-05: the account's news for the bell, read by the window now, every minute and when it comes back.
    ipc.handle(channels.listAccountNotices, () => call("notices", (token) => listAccountNotices(token)));
    ipc.handle(channels.getBillingStatus, () =>
      call("status", async (token) => {
        const status = await getBillingStatus(token);
        log(`[billing] status: provider=${status.provider} checkoutAllowed=${status.checkoutAllowed} reason=${status.checkoutBlockedReason ?? "none"}`);
        return status;
      }),
    );
    ipc.handle(channels.updateSubscription, (_event: unknown, plan: unknown, options: Partial<PlanOptions> | undefined) => {
      if (!isPlanId(plan)) return { ok: false, code: "invalid_plan" };
      const billingPeriod = billingPeriodOf(options?.billingPeriod);
      const addonCount = plan === "tier3" ? addonCountOf(options?.addonCount) : 0;
      log(`[billing] plan change: ${plan} ${billingPeriod} +${addonCount}`);
      return call("update", async (token) => {
        const result = await updateSubscription(token, plan, { billingPeriod, addonCount });
        log(`[billing] plan change answered: ${result.outcome}${result.effectiveAt ? ` at ${result.effectiveAt}` : ""}`);
        return { outcome: result.outcome, effectiveAt: result.effectiveAt ?? null };
      });
    });
    ipc.handle(channels.setAutoScale, (_event: unknown, input: Partial<AutoScaleInput> | undefined) => {
      const enabled = input?.enabled === true;
      const billingPeriod = billingPeriodOf(input?.billingPeriod);
      // WEB-LEGAL-18: only a box really ticked in the window counts as accepted.
      const ticks = { acceptTerms: input?.acceptTerms === true, startNow: input?.startNow === true };
      log(`[billing] auto-scale: enabled=${enabled} ${billingPeriod} terms=${ticks.acceptTerms} startNow=${ticks.startNow}`);
      return call("auto-scale", (token) => setAutoScale(token, enabled ? { enabled, billingPeriod, ...ticks } : { enabled }));
    });
    ipc.handle(channels.makeAutoScaleRoom, (_event: unknown, bytes: unknown) => {
      if (typeof bytes !== "number" || !Number.isSafeInteger(bytes) || bytes < 0) return { ok: false, code: "invalid_bytes" };
      return call("auto-scale room", async (token) => {
        const answer = await makeAutoScaleRoom(token, bytes);
        log(`[billing] auto-scale room: bytes=${bytes} result=${answer.result}`);
        return answer;
      });
    });
    ipc.handle(channels.claimAutoScaleOffer, () => call("auto-scale offer", (token) => claimAutoScaleOffer(token)));
    ipc.handle(channels.getCheckoutQuote, (_event: unknown, input: Partial<QuoteInput> | undefined) => {
      const plan: unknown = input?.plan;
      if (!isPlanId(plan) || plan === "free") return { ok: false, code: "invalid_plan" };
      const billingPeriod = billingPeriodOf(input?.billingPeriod);
      const addonCount = plan === "tier3" ? addonCountOf(input?.addonCount) : 0;
      const skipFreeMonth = input?.skipFreeMonth === true;
      return call("quote", async (token) => {
        const quote = await getCheckoutQuote(token, { plan, billingPeriod, addonCount, skipFreeMonth });
        log(`[billing] quote: ${plan} ${billingPeriod} +${addonCount} kind=${quote.kind} amountCents=${quote.amountCents} savedCard=${quote.card !== null} referralBenefit=${quote.referralBenefit} skipFreeMonth=${skipFreeMonth}`);
        return quote;
      });
    });
    ipc.handle(channels.startCheckout, (_event: unknown, input: Partial<CheckoutInput> | undefined) => {
      const plan: unknown = input?.plan;
      if (!isPlanId(plan) || plan === "free") return { ok: false, code: "invalid_plan" };
      const billingPeriod = billingPeriodOf(input?.billingPeriod);
      const addonCount = plan === "tier3" ? addonCountOf(input?.addonCount) : 0;
      const lang = paymentPageLang(typeof input?.lang === "string" ? input.lang : undefined);
      // WEB-LEGAL-18: only a box really ticked in the window counts as accepted.
      const acceptTerms = input?.acceptTerms === true;
      const startNow = input?.startNow === true;
      // ACCT-PAY-14: the amount the window showed for the saved card; without it the bank's page asks for the card.
      const agreed: unknown = input?.savedCardAmountCents;
      if (agreed !== undefined && !(typeof agreed === "number" && Number.isSafeInteger(agreed) && agreed > 0)) return { ok: false, code: "invalid_amount" };
      const skipFreeMonth = input?.skipFreeMonth === true;
      log(`[billing] checkout: ${plan} ${billingPeriod} +${addonCount} terms=${acceptTerms} startNow=${startNow} savedCardAmountCents=${agreed ?? "none"} skipFreeMonth=${skipFreeMonth}`);
      // ACCT-PAY-05: the payment page comes back to the app (`<scheme>://billing/return`), not to the website.
      return call("checkout", async (token) => {
        const answer = await startCheckout(token, {
          plan,
          billingPeriod,
          addonCount,
          lang,
          acceptTerms,
          startNow,
          returnApp,
          stripePage: "hosted",
          savedCardAmountCents: agreed,
          skipFreeMonth,
        });
        log(`[billing] checkout answered: paid=${answer.paid} savedCard=${answer.savedCard ?? "none"}`);
        return answer;
      });
    });
    ipc.handle(channels.completePayment, (_event: unknown, paymentId: unknown) => {
      if (typeof paymentId !== "string" || !paymentId) return { ok: false, code: "payment_not_found" };
      return completePayment(paymentId);
    });
  };

  return { call, completePayment, registerIpc };
};

export type Billing = ReturnType<typeof createBilling>;

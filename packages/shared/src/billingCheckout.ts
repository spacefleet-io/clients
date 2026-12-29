/**
 * Choosing a plan (ACCT-PAY-01), the part every app that takes payment shares: the website and the
 * desktop apps (Badger, Parrot). No UI and no framework here; the desktop React hook lives in
 * `@space/desktop-shell/hooks` (`usePlanChange`); `planChangeMessage` says which message a result shows
 * and each app translates it with its own strings.
 *
 * What a plan choice does depends on the server's billing provider (`GET /billing/status`):
 * - `stancer` (real payments, through Stripe or Stancer) with no paid period running (`checkoutAllowed`): a paid plan
 *   is paid on the provider's page. The app opens that page (only an https page of Stripe's checkout or of Stancer) or,
 *   on the website, mounts Stripe's form; then it asks the API for the payment's result
 *   (`POST /billing/payments/{id}/complete`, safe to repeat) until it is settled: the provider sends the browser back
 *   to the website with no payment details, so the app never waits on that return.
 * - otherwise (`standin`, `prelaunch`, a running paid period, or `free`): `PATCH /account/subscription` decides
 *   (ACCT-PLAN-06/07/08/11/12). It applies the plan, books a move down or a period switch for the next payment,
 *   drops a booking when the current plan is chosen again, refuses a plan the library does not fit
 *   (409 `library_too_large` with `excessBytes`) or that allows fewer profiles than the account has
 *   (409 `too_many_profiles`, ACCT-PROF-01), or answers 409 `checkout_required` for a move up, which is then
 *   paid prorated on the hosted page like a first payment.
 *
 * `prelaunch` (ACCT-PAY-07): payments are not open yet; any plan applies at once, nothing is charged, and the apps
 * say so (`paymentsNotOpen`).
 */
import type { GetBillingStatusResponse, MakeAutoScaleRoomResponse, UpdateSubscriptionResponse } from "@space/sdk";
import type { BillingPeriod } from "./accountAccess";
import { DEFAULT_ACCOUNT_LANGUAGE, isAccountLanguage, type AccountLanguage } from "./i18n";

export type PlanId = "free" | "mini" | "tier1" | "tier2" | "tier3";
export type PaidPlanId = Exclude<PlanId, "free">;

/** `GET /billing/status`: the billing provider, and with Stancer the account's subscription. */
export type BillingStatus = GetBillingStatusResponse;

/** Launch without payments (ACCT-PAY-07): the apps say a paid plan is free until payments open, then an email follows. */
export const paymentsNotOpen = (billing: Pick<BillingStatus, "provider"> | null | undefined): boolean => billing?.provider === "prelaunch";

/** ACCT-SCALE-01: the setting and the calls behind it. Turning it on needs both boxes of WEB-LEGAL-18; changing its period does not. */
export type AutoScaleState = NonNullable<BillingStatus["autoScale"]>;
export type AutoScaleInput = { enabled: boolean; billingPeriod?: BillingPeriod } & Partial<CheckoutConsentTicks>;
export type AutoScaleRoom = MakeAutoScaleRoomResponse["result"];
export type AutoScaleApi = {
  setAutoScale: (input: AutoScaleInput) => Promise<{ autoScale: AutoScaleState | null }>;
  /** Moves the plan up now when `bytes` more do not fit; does nothing when they do. */
  makeAutoScaleRoom: (bytes: number) => Promise<{ result: AutoScaleRoom }>;
};

/** The answers after which an upload would still be refused: nothing moved, and nothing will by itself. */
const NO_ROOM_MADE: ReadonlySet<AutoScaleRoom> = new Set<AutoScaleRoom>(["off", "declined", "unavailable"]);

const planChangedListeners = new Set<() => void>();

/** The plan, or the automatic plan's state, changed outside the plans page: from an import or a window over the app. */
export const announcePlanChanged = () => {
  for (const listener of planChangedListeners) listener();
};

/** An open plans page reloads its figures on this; returns the unsubscribe. */
export const onPlanChanged = (listener: () => void): (() => void) => {
  planChangedListeners.add(listener);
  return () => {
    planChangedListeners.delete(listener);
  };
};

/**
 * INGS-QUOTA-01/02 with the automatic plan on: whether an import goes ahead without the upgrade window. One that does not
 * fit moves the plan up first, once for the whole import; a call that fails leaves it to the upload's own check.
 */
export const autoScaleTakesImport = async ({
  autoScale,
  verdict,
  bytes,
  makeRoom,
}: {
  autoScale: AutoScaleState | null | undefined;
  verdict: "fits" | "high-usage" | "does-not-fit";
  /** The import, with what this computer still has to upload. */
  bytes: number;
  makeRoom: AutoScaleApi["makeAutoScaleRoom"];
}): Promise<boolean> => {
  if (!autoScale) return false;
  if (verdict !== "does-not-fit") return true;
  try {
    const { result } = await makeRoom(bytes);
    console.info("[auto-plan] room for an import", { bytes, result });
    if (result === "moved" || result === "declined") announcePlanChanged();
    return !NO_ROOM_MADE.has(result);
  } catch (error) {
    console.warn("[auto-plan] room not asked, the upload's own check decides", { bytes, error: error instanceof Error ? error.message : String(error) });
    return true;
  }
};

/** Whether the automatic plan can be shown (ACCT-SCALE-01): the server offers it once payments are open and the terms describe it. */
export const autoScaleAvailable = (billing: Pick<BillingStatus, "autoScaleOffered"> | null | undefined): boolean => billing?.autoScaleOffered === true;

export type PaymentOutcome = "paid" | "refused" | "canceled" | "pending";

/** What `PATCH /account/subscription` did with the choice. */
export type SubscriptionChangeOutcome = UpdateSubscriptionResponse["outcome"];

/** Why a plan cannot be chosen right now; the app greys the choice out and says why. */
export type PlanUnavailableReason =
  /** The billing status could not be read (old server, network), so nothing that may need payment is offered. */
  | "billing_unknown"
  /** The renewal of the paid period is being charged right now. */
  | "renewal_pending";

export type PlanAction =
  /** Stancer, no paid period running: the plan is paid on the hosted page (a first payment, or an unpaid account's renewal). */
  | { kind: "checkout" }
  /** `PATCH /account/subscription` decides: applies, books for the next payment, drops a booking, or asks for a checkout. */
  | { kind: "change" }
  | { kind: "unavailable"; reason: PlanUnavailableReason };

/**
 * What choosing `plan` does under `billing` (null = the status could not be read). Whether a first
 * payment is possible is the server's `checkoutAllowed`, computed by the rule the checkout itself
 * enforces, so the apps never open a payment the server would refuse.
 */
export const resolvePlanAction = (plan: string, billing: BillingStatus | null | undefined): PlanAction => {
  if (!billing) return { kind: "unavailable", reason: "billing_unknown" };
  if (billing.provider !== "stancer" || plan === "free") return { kind: "change" };
  if (billing.checkoutAllowed) return { kind: "checkout" };
  if (billing.checkoutBlockedReason === "renewal_pending") return { kind: "unavailable", reason: "renewal_pending" };
  // A running paid period: the server books a move down or a switch, and asks for a prorated checkout on a move up.
  if (billing.checkoutBlockedReason === "paid_period_running") return { kind: "change" };
  // A server without `checkoutAllowed` (older API): it cannot say, so nothing that needs payment is offered.
  return { kind: "unavailable", reason: "billing_unknown" };
};

/** The hosted payment pages of Stancer and Stripe (ACCT-PAY-01); the apps open nothing else as a checkout. */
export const isPaymentPageUrl = (url: string): boolean => {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol !== "https:" || parsed.username !== "" || parsed.password !== "") return false;
  return host === "checkout.stripe.com" || host === "stancer.com" || host.endsWith(".stancer.com");
};

export type PlanChangeRequest = {
  plan: string;
  billingPeriod: BillingPeriod;
  /** Extra 500 GB blocks, Scale (`tier3`) only. */
  addonCount: number;
  /** The payment page's language (`paymentPageLang`). */
  lang: string;
  /** WEB-LEGAL-18: the two boxes as ticked on the screen; sent with the checkout when the change is paid. */
  consent: CheckoutConsentTicks;
  /**
   * ACCT-PAY-14: charge the saved card this amount, the one the screen shows (`GET /billing/quote`), instead of opening
   * Stancer's page. The API answers `amount_changed` when the price is no longer that one. Left out, the page opens.
   */
  savedCardAmountCents?: number;
  /** ACCT-REF-03: pay the first month today instead of the referral free month, once `referral_card_used` was answered. */
  skipFreeMonth?: boolean;
};

/** The two boxes ticked before any payment (WEB-LEGAL-18): the terms accepted, and the immediate start asked for. */
export type CheckoutConsentTicks = { acceptTerms: boolean; startNow: boolean };

/** What `PATCH /account/subscription` answers: what it did, and for a booking when it takes effect. */
export type SubscriptionChangeAnswer = { outcome: SubscriptionChangeOutcome; effectiveAt?: string | null };

/**
 * What became of the saved card's charge (ACCT-PAY-14): `refused` means the bank said no and Stancer's page is the way to
 * pay, `pending` that no answer came yet, null that the card was not charged. An older API leaves it out.
 */
export type SavedCardAnswer = "paid" | "refused" | "pending" | null;

/** Stripe's card form mounted inside a page of the website: what Stripe's own script needs to show it. */
export type EmbeddedPaymentPage = { clientSecret: string; publishableKey: string };

/**
 * What `POST /billing/checkout` answers. `refusedAttemptId`: the page was already open and a card was refused on it
 * (ACCT-PAY-08); `PaymentResultAnswer` repeats that refusal, with the same id, until another card is tried. With
 * `embeddedPage` there is no page to open: `url` is only where Stripe's form returns to.
 */
export type CheckoutAnswer = {
  url: string;
  paymentId: string;
  paid: boolean;
  savedCard?: SavedCardAnswer;
  refusedAttemptId?: string;
  embeddedPage?: EmbeddedPaymentPage;
};

/** The card was accepted for the referral free month, but already had one (ACCT-REF-03): nothing charged. */
export type PaymentRefusalReason = "referral_card_used";

/** A payment's result. `refusedAttemptId` is set while its page still takes another card. */
export type PaymentResultAnswer = { outcome: PaymentOutcome; refusedAttemptId?: string; reason?: PaymentRefusalReason };

/** The API calls a plan change needs, already bound to the signed-in account. */
export type PlanChangeApi = {
  updateSubscription: (plan: string, options: { billingPeriod: BillingPeriod; addonCount: number }) => Promise<SubscriptionChangeAnswer>;
  startCheckout: (input: {
    plan: PaidPlanId;
    billingPeriod: BillingPeriod;
    addonCount: number;
    lang: string;
    acceptTerms: boolean;
    startNow: boolean;
    savedCardAmountCents?: number;
    skipFreeMonth?: boolean;
  }) => Promise<CheckoutAnswer>;
  completePayment: (paymentId: string) => Promise<PaymentResultAnswer>;
};

/**
 * An API refusal that crossed a boundary as plain data (Parrot's IPC), shaped like the SDK's `ApiError`
 * (`message` = the error code, `payload.excessBytes` for `library_too_large`), so the plan change reads both alike.
 */
export class PlanChangeRefusal extends Error {
  readonly payload: { error: string; excessBytes?: number };
  constructor(code: string, excessBytes?: number) {
    super(code);
    this.payload = excessBytes === undefined ? { error: code } : { error: code, excessBytes };
  }
}

export type PlanChangeResult =
  /** The plan is applied now (stand-in, a move up there, or a move during the ACCT-PLAN-11 hold). */
  | { kind: "changed" }
  /** Stancer: paid, the plan is applied. */
  | { kind: "paid" }
  /** Stancer: the card was refused; nothing charged. `reason` when it was not the bank's refusal. */
  | { kind: "refused"; reason?: PaymentRefusalReason }
  /** Stancer: the payment was cancelled on the hosted page; nothing charged. */
  | { kind: "canceled" }
  /** Back to free recorded; the paid plan runs until `effectiveAt` (null = at once). */
  | { kind: "endsAt"; effectiveAt: string | null }
  /** A move down or a period switch booked for the next payment, `effectiveAt` (ACCT-PLAN-07/12). */
  | { kind: "booked"; effectiveAt: string | null }
  /** The current plan was chosen again: the booked change is dropped. */
  | { kind: "bookingCancelled" }
  /** Nothing to change. */
  | { kind: "unchanged" }
  /** The library does not fit the plan: `excessBytes` must be removed first (ACCT-PLAN-08). */
  | { kind: "tooLarge"; excessBytes: number }
  /** The account has more profiles than the plan allows: the app asks which one stays (ACCT-PROF-01). */
  | { kind: "tooManyProfiles" }
  /** The user stopped waiting. A payment made later is still applied by the server (webhook, website return). */
  | { kind: "stopped" }
  /** No result within the wait; the payment may still settle later. */
  | { kind: "timeout" }
  | { kind: "unavailable"; reason: PlanUnavailableReason }
  /** An API error code (`billing_unavailable`, `subscription_active`, ...) or `request_failed`. */
  | { kind: "error"; code: string };

/**
 * Which message a finished plan change shows; each app translates the id with its own strings. `endsAt` and
 * `booked` carry the date (null = unknown / at once) for the app to format in its language; `tooLarge` carries
 * the bytes to remove (`formatStorageBytes`); `unavailable` carries the reason a plan cannot be chosen.
 */
export type PlanChangeMessage =
  | { id: "changed" | "paid" | "refused" | "canceled" | "stopped" | "timeout" | "bookingCancelled" | "unchanged" | "tooManyProfiles" }
  | { id: "endsAt" | "booked"; effectiveAt: string | null }
  | { id: "tooLarge"; excessBytes: number }
  | { id: "unavailable"; reason: PlanUnavailableReason }
  | { id: "paymentsUnavailable" | "checkoutInProgress" | "generic" };

export const planChangeMessage = (result: PlanChangeResult): PlanChangeMessage => {
  switch (result.kind) {
    case "endsAt":
    case "booked":
      return { id: result.kind, effectiveAt: result.effectiveAt };
    case "tooLarge":
      return { id: "tooLarge", excessBytes: result.excessBytes };
    case "unavailable":
      return { id: "unavailable", reason: result.reason };
    case "error":
      if (result.code === "billing_unavailable") return { id: "paymentsUnavailable" };
      if (result.code === "checkout_in_progress") return { id: "checkoutInProgress" };
      return { id: "generic" };
    default:
      return { id: result.kind };
  }
};

/** The language the payment page is shown in, from the app's language (`fr-BE` is `fr`); English for any other. */
export const paymentPageLang = (language: string | undefined): AccountLanguage => {
  const code = language?.toLowerCase().split("-")[0];
  return isAccountLanguage(code) ? code : DEFAULT_ACCOUNT_LANGUAGE;
};

export type PlanChangeState =
  | { phase: "idle" }
  | { phase: "working"; plan: string }
  /**
   * The app checks the payment's result every `intervalMs`. `url` is the open hosted page, null while the saved card's
   * charge has no answer yet (no page to open). `savedCardRefused`: the page opened because the bank refused that card.
   * `embeddedPage`: the form is mounted in the app's own page and `url` must not be opened.
   */
  | {
      phase: "waiting";
      plan: string;
      paymentId: string;
      url: string | null;
      savedCardRefused: boolean;
      checks: number;
      embeddedPage?: EmbeddedPaymentPage;
    }
  | { phase: "done"; plan: string; result: PlanChangeResult };

type Logger = {
  info: (message: string, details?: Record<string, unknown>) => void;
  warn: (message: string, details?: Record<string, unknown>) => void;
};

export type PlanChangeControllerOptions = {
  api: PlanChangeApi;
  /** Opens the hosted payment page outside the app (desktop: the system browser). */
  openUrl: (url: string) => void;
  /** Time between two result checks while waiting. Each check makes the API ask Stancer once. */
  intervalMs?: number;
  /** Give up waiting after this long (the payment may still settle later). */
  timeoutMs?: number;
  now?: () => number;
  log?: Logger;
};

export const DEFAULT_PAYMENT_CHECK_INTERVAL_MS = 5_000;
export const DEFAULT_PAYMENT_WAIT_TIMEOUT_MS = 15 * 60_000;

/** API errors that settle a wait at once instead of being retried on the next check. */
const FINAL_COMPLETE_ERRORS: Record<string, true> = { payment_not_found: true, billing_provider_standin: true };

const errorCode = (error: unknown): string => {
  if (error instanceof Error && /^[a-z][a-z0-9_]*$/.test(error.message)) return error.message;
  return "request_failed";
};

/** `excessBytes` of a `library_too_large` refusal: the SDK's `ApiError` (and `PlanChangeRefusal`) carry it in `payload`. */
const excessBytesOf = (error: unknown): number => {
  if (error === null || typeof error !== "object" || !("payload" in error)) return 0;
  const { payload } = error;
  if (payload === null || typeof payload !== "object" || !("excessBytes" in payload)) return 0;
  const bytes = Number(payload.excessBytes);
  return Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
};

/** What `PATCH /account/subscription` answered, as a result. A booked move to Free is the paid period ending. */
const changeResult = (plan: string, res: SubscriptionChangeAnswer): PlanChangeResult => {
  switch (res.outcome) {
    case "booked":
      return plan === "free" ? { kind: "endsAt", effectiveAt: res.effectiveAt ?? null } : { kind: "booked", effectiveAt: res.effectiveAt ?? null };
    case "booking_cancelled":
      return { kind: "bookingCancelled" };
    case "unchanged":
      return { kind: "unchanged" };
    case "applied":
      return { kind: "changed" };
  }
};

const consoleLog: Logger = {
  info: (message, details) => console.info(`[plan-change] ${message}`, details ?? {}),
  warn: (message, details) => console.warn(`[plan-change] ${message}`, details ?? {}),
};

export type PlanChangeController = {
  getState: () => PlanChangeState;
  subscribe: (listener: (state: PlanChangeState) => void) => () => void;
  /** Resolves with the final result; a second run while one is going answers `plan_change_in_progress`. */
  run: (request: PlanChangeRequest, billing: BillingStatus | null | undefined) => Promise<PlanChangeResult>;
  /** Ask for the payment's result now (e.g. the app's window got the focus back). */
  checkNow: () => void;
  /**
   * The payment page came back to this app (ACCT-PAY-05: the app's own return link, `@space/shared/checkoutReturn`):
   * ask for that payment's result at once. A link for another payment than the one awaited is ignored.
   */
  paymentReturned: (paymentId: string) => void;
  /** Open the hosted payment page again (the user closed the browser tab). */
  reopen: () => void;
  /** Stop waiting for the hosted payment. */
  stop: () => void;
  /** Back to idle once the app has shown the result. */
  reset: () => void;
  /** Stops any timer (the screen went away). A pending `run` resolves as stopped. */
  dispose: () => void;
};

/**
 * Runs one plan change at a time and reports its state to subscribers. `run` resolves with the
 * final result; while a hosted payment is open, `checkNow` asks at once (call it when the app's
 * window comes back into focus), `reopen` opens the page again and `stop` ends the wait.
 */
export const createPlanChangeController = (options: PlanChangeControllerOptions): PlanChangeController => {
  const intervalMs = options.intervalMs ?? DEFAULT_PAYMENT_CHECK_INTERVAL_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_PAYMENT_WAIT_TIMEOUT_MS;
  const now = options.now ?? Date.now;
  const log = options.log ?? consoleLog;
  const listeners = new Set<(state: PlanChangeState) => void>();
  let state: PlanChangeState = { phase: "idle" };
  let wait: {
    paymentId: string;
    /** The refusal the page already had when it was opened: not an answer to this wait. */
    refusedBefore: string | null;
    deadline: number;
    timer: ReturnType<typeof setTimeout> | null;
    inFlight: boolean;
    finish: (result: PlanChangeResult) => void;
  } | null = null;

  const setState = (next: PlanChangeState) => {
    state = next;
    for (const listener of listeners) listener(state);
  };

  const finish = (plan: string, result: PlanChangeResult): PlanChangeResult => {
    log.info("finished", { plan, result });
    setState({ phase: "done", plan, result });
    return result;
  };

  const clearWait = () => {
    clearTimeout(wait?.timer ?? undefined);
    wait = null;
  };

  const check = async () => {
    const current = wait;
    if (!current || current.inFlight) return;
    clearTimeout(current.timer ?? undefined);
    current.timer = null;
    if (now() >= current.deadline) {
      log.warn("payment wait timed out", { paymentId: current.paymentId });
      current.finish({ kind: "timeout" });
      return;
    }
    current.inFlight = true;
    let settled: PlanChangeResult | null = null;
    try {
      const { outcome, refusedAttemptId, reason } = await options.api.completePayment(current.paymentId);
      const oldRefusal = refusedAttemptId !== undefined && refusedAttemptId === current.refusedBefore;
      log.info("payment check", { paymentId: current.paymentId, outcome, oldRefusal, reason });
      if (outcome !== "pending" && !oldRefusal) settled = outcome === "refused" && reason ? { kind: outcome, reason } : { kind: outcome };
    } catch (error) {
      const code = errorCode(error);
      log.warn("payment check failed", { paymentId: current.paymentId, code });
      if (FINAL_COMPLETE_ERRORS[code]) settled = { kind: "error", code };
    } finally {
      current.inFlight = false;
    }
    if (wait !== current) return; // stopped while the check was running
    if (settled) {
      current.finish(settled);
      return;
    }
    if (state.phase === "waiting") setState({ ...state, checks: state.checks + 1 });
    current.timer = setTimeout(() => void check(), intervalMs);
  };

  const waitForPayment = (
    plan: string,
    { paymentId, refusedAttemptId, embeddedPage }: CheckoutAnswer,
    url: string | null,
    savedCardRefused: boolean
  ): Promise<PlanChangeResult> => {
    const { promise, resolve } = Promise.withResolvers<PlanChangeResult>();
    setState({ phase: "waiting", plan, paymentId, url, savedCardRefused, checks: 0, ...(embeddedPage ? { embeddedPage } : {}) });
    wait = {
      paymentId,
      refusedBefore: refusedAttemptId ?? null,
      deadline: now() + timeoutMs,
      timer: null,
      inFlight: false,
      finish: (result) => {
        clearWait();
        resolve(finish(plan, result));
      },
    };
    wait.timer = setTimeout(() => void check(), intervalMs);
    return promise;
  };

  return {
    getState: () => state,
    subscribe: (listener: (state: PlanChangeState) => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    run: async (request, billing) => {
      if (state.phase === "working" || state.phase === "waiting") {
        return { kind: "error", code: "plan_change_in_progress" };
      }
      const { plan } = request;
      const action = resolvePlanAction(plan, billing);
      log.info("start", { plan, billingPeriod: request.billingPeriod, addonCount: request.addonCount, action: action.kind });
      if (action.kind === "unavailable") return finish(plan, { kind: "unavailable", reason: action.reason });
      setState({ phase: "working", plan });
      const addonCount = plan === "tier3" ? request.addonCount : 0;
      const pay = async (): Promise<PlanChangeResult> => {
        const answer = await options.api.startCheckout({
          plan: plan as PaidPlanId,
          billingPeriod: request.billingPeriod,
          addonCount,
          lang: request.lang,
          acceptTerms: request.consent.acceptTerms,
          startNow: request.consent.startNow,
          ...(request.savedCardAmountCents === undefined ? {} : { savedCardAmountCents: request.savedCardAmountCents }),
          ...(request.skipFreeMonth ? { skipFreeMonth: true } : {}),
        });
        const { url, paymentId, paid, savedCard, embeddedPage } = answer;
        if (paid) {
          // The saved card was charged (ACCT-PAY-14) or the account's grants cover it all (ACCT-GRANT-01): the plan is given.
          log.info("checkout paid, no hosted page", { plan, paymentId, savedCard: savedCard ?? null });
          return finish(plan, { kind: "paid" });
        }
        if (savedCard === "pending") {
          // The charge may have gone through: ask for its result, never open a page that could take the money twice.
          log.info("saved card charge has no answer yet", { plan, paymentId });
          return await waitForPayment(plan, answer, null, false);
        }
        if (!embeddedPage && !isPaymentPageUrl(url)) {
          // Only the provider's own https page is ever opened; anything else (a compromised or misconfigured API) is not.
          log.warn("checkout url refused", { plan, paymentId, url });
          return finish(plan, { kind: "error", code: "invalid_checkout_url" });
        }
        log.info("payment page opened", { plan, paymentId, savedCard: savedCard ?? null, embedded: embeddedPage !== undefined });
        if (!embeddedPage) options.openUrl(url);
        return await waitForPayment(plan, answer, url, savedCard === "refused");
      };
      try {
        if (action.kind === "checkout") return await pay();
        let res: SubscriptionChangeAnswer;
        try {
          res = await options.api.updateSubscription(plan, { billingPeriod: request.billingPeriod, addonCount });
        } catch (error) {
          // A move up (or a first payment the status did not foresee) is paid through the checkout (ACCT-PLAN-07).
          if (plan === "free" || errorCode(error) !== "checkout_required") throw error;
          log.info("checkout required", { plan });
          return await pay();
        }
        log.info("change answered", { plan, outcome: res.outcome, effectiveAt: res.effectiveAt ?? null });
        return finish(plan, changeResult(plan, res));
      } catch (error) {
        const code = errorCode(error);
        if (code === "library_too_large") {
          const excessBytes = excessBytesOf(error);
          log.warn("library too large for the plan", { plan, excessBytes });
          return finish(plan, { kind: "tooLarge", excessBytes });
        }
        if (code === "too_many_profiles") {
          log.warn("too many profiles for the plan", { plan });
          return finish(plan, { kind: "tooManyProfiles" });
        }
        log.warn("failed", { plan, code });
        return finish(plan, { kind: "error", code });
      }
    },

    checkNow: () => {
      if (wait) void check();
    },

    paymentReturned: (paymentId) => {
      if (!wait || wait.paymentId !== paymentId) {
        log.warn("payment return ignored: not the payment being awaited", { paymentId, awaited: wait?.paymentId ?? null });
        return;
      }
      log.info("payment page returned to the app", { paymentId });
      void check();
    },

    reopen: () => {
      if (state.phase !== "waiting" || state.url === null || state.embeddedPage) return;
      if (!isPaymentPageUrl(state.url)) {
        log.warn("checkout url refused on reopen", { paymentId: state.paymentId, url: state.url });
        wait?.finish({ kind: "error", code: "invalid_checkout_url" });
        return;
      }
      options.openUrl(state.url);
    },

    stop: () => {
      if (wait) {
        log.info("payment wait stopped by the user", { paymentId: wait.paymentId });
        wait.finish({ kind: "stopped" });
      }
    },

    reset: () => {
      if (state.phase === "done") setState({ phase: "idle" });
    },

    dispose: () => {
      wait?.finish({ kind: "stopped" });
    },
  };
};

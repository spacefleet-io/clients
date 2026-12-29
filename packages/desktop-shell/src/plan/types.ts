import type { AccountNoticesList, AccountStorageSummary, CheckoutQuote, ScheduledPlanChange } from "@space/shared/api";
import type { AccountAccess } from "@space/shared/accountAccess";
import type {
  AutoScaleInput,
  AutoScaleRoom,
  AutoScaleState,
  BillingStatus,
  CheckoutAnswer,
  CheckoutConsentTicks,
  PaidPlanId,
  PaymentResultAnswer,
  SubscriptionChangeAnswer,
} from "@space/shared/billingCheckout";
import type { BillingPeriod } from "@space/shared/storagePlans";

/**
 * A billing call made by main with the session token (ACCT-PAY-01). `code` is the API's error code
 * (`billing_unavailable`, `checkout_in_progress`, `library_too_large`, ...) or `request_failed`, so the
 * shared plan change words it the same way in every app; `excessBytes` rides a `library_too_large`
 * refusal (ACCT-PLAN-08); `unreachable` says the call never reached the server (the device's network).
 */
export type BillingResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string; excessBytes?: number; unreachable?: true };

/** The account's plan, as `GET /account/subscription` gives it, with a booked change and a held renewal (ACCT-PLAN-07/11). */
export type AccountSubscription = {
  plan: string;
  /** `null` = unlimited (admin, ACCT-PLAN-14): no plan shown, no plans or checkout offered. */
  storageLimitGb: number | null;
  /** ACCT-REF-02: storage added by paying referred friends, on top of `storageLimitGb`. */
  referralBonusGb: number;
  storageUsedGb: number;
  storageAddonCount: number;
  paidUntil: string | null;
  billingPeriod: BillingPeriod | null;
  scheduledChange: ScheduledPlanChange | null;
  renewalHold: { chargeAt: string } | null;
};

export type PlanOptions = { billingPeriod: BillingPeriod; addonCount: number };
/** `skipFreeMonth`: without the referral free month, for a card that already had one (ACCT-REF-03). */
export type QuoteInput = PlanOptions & { plan: PaidPlanId; skipFreeMonth?: boolean };
/** `savedCardAmountCents` charges the saved card the amount the window showed (ACCT-PAY-14). */
export type CheckoutInput = QuoteInput & CheckoutConsentTicks & { lang: string; savedCardAmountCents?: number };

/** What a desktop app's preload script offers its window about the account's plan, storage and payments. */
export type DesktopBillingBridge = {
  getSubscription(): Promise<BillingResult<AccountSubscription>>;
  /** UX-SET-04: the storage used against the plan, one line per app (`GET /account/storage`), for Settings › Account. */
  getAccountStorage(): Promise<BillingResult<AccountStorageSummary>>;
  /**
   * ACCT-UNPAID-05/06: the account's access from a fresh `/auth/me` (null when the API gave none), for the unpaid sign
   * in the top bar and the setup step that creates the library.
   */
  getAccountAccess(): Promise<BillingResult<AccountAccess | null>>;
  /** UX-NOTICE-05: the account's news (`GET /account/notices`), for the bell's history. */
  listAccountNotices(): Promise<BillingResult<AccountNoticesList>>;
  /** `GET /billing/status`: the provider, `checkoutAllowed` and why not. */
  getBillingStatus(): Promise<BillingResult<BillingStatus>>;
  /** The server applies, books (`effectiveAt`), drops a booking, or refuses the plan (ACCT-PLAN-07/08/12). */
  updateSubscription(plan: string, options: PlanOptions): Promise<BillingResult<SubscriptionChangeAnswer>>;
  /** ACCT-SCALE-01: turns the automatic plan on, off, or changes its period. */
  setAutoScale(input: AutoScaleInput): Promise<BillingResult<{ autoScale: AutoScaleState | null }>>;
  /** ACCT-SCALE-01: moves the plan up now when `bytes` more do not fit. */
  makeAutoScaleRoom(bytes: number): Promise<BillingResult<{ result: AutoScaleRoom }>>;
  /** ACCT-SCALE-02: whether to suggest the automatic plan now; yes only once per account. */
  claimAutoScaleOffer(): Promise<BillingResult<{ offer: boolean }>>;
  /** `GET /billing/quote`: what the plan costs today and afterwards, and the saved card. Charges nothing. */
  getCheckoutQuote(input: QuoteInput): Promise<BillingResult<CheckoutQuote>>;
  /** Stancer: the payment page to show and the payment to complete, or the answer of the saved card. */
  startCheckout(input: CheckoutInput): Promise<BillingResult<CheckoutAnswer>>;
  completePayment(paymentId: string): Promise<BillingResult<PaymentResultAnswer>>;
  /** ACCT-PAY-05: the browser came back through `<scheme>://billing/return?payment=<id>`; returns the unsubscribe. */
  onPaymentReturn(listener: (paymentId: string) => void): () => void;
};

import * as sdk from "@space/sdk";
import { ApiError, apiErrorFromResponse, createSpaceClient, unwrap, type ApiErrorPayload } from "@space/sdk";
import { createUserStorageTunnelClient, type StorageDownloadSession, type StorageResealCopy, type StorageTunnelPurpose, type TunnelUploadSource } from "./storageTunnel";
import type { StorageObjectCounting } from "./storageCounting";
import { DEFAULT_SPACE_APP_ID, SPACE_APP_HEADER, type SpaceAppId } from "./appScope";
import { clientIdentityHeaders } from "./appVersion";
import { parseLibraryOpsResponse, type ChunkRefsSource, type LibraryHomePartUpload, type LibraryOpsResponse } from "./contracts/library";
import { postLibraryOp, type LibraryOpLineage, type LibraryWriterFormats } from "./libraryOpUpload";
import type { AccountAccess, BillingPeriod } from "./accountAccess";
import type { AutoScaleInput, AutoScaleRoom, AutoScaleState, BillingStatus, CheckoutAnswer, CheckoutConsentTicks, PaidPlanId, PaymentResultAnswer, SubscriptionChangeOutcome } from "./billingCheckout";
import type { CheckoutReturnApp } from "./checkoutReturn";
import type { ApiProfile, ProfilesResponse } from "./profiles";
import type { ProfileAvatarId } from "./profileAvatars";
import type { ProfileFeatures } from "./appFeatures";
import type { AccountLanguage } from "./i18n";
import type { SkipMarkerKind } from "./skipMarkers";
import { REQUEST_TIMEOUT_ERROR, SIGN_IN_TIMEOUT_MS, isNetworkFailure } from "./signInError";
import { KEY_STEP_META_TIMEOUT_MS, keyStepMetaErrorClass, type KeyStepMetaRead } from "./keyStepMetaRead";
import { FOUNDER_NOTICE_SEEN_PATH, FOUNDER_STATUS_PATH, type FounderStatusResponse } from "./founder";

// One error class for the whole workspace: the SDK's (DEV-API-02), so `instanceof ApiError` works
// whether a call went through the SDK or through the hand-written `apiRequest` below.
export { ApiError, type ApiErrorPayload };

/**
 * True only when the server explicitly rejected the stored token. Any other failure (no network, timeout, 5xx) must
 * keep the stored session so the app still opens offline. Shared by Badger phone/TV, Parrot phone and Parrot web.
 */
export const isSessionRejected = (error: unknown): boolean =>
  error instanceof ApiError && (error.status === 401 || error.status === 403);

type RequestOptions = {
  method?: string;
  body?: Record<string, unknown>;
  token?: string | null;
  appId?: SpaceAppId;
};

let apiBaseUrl = "/api";
let apiClientType = "client-web";

/** The one SDK client behind every account call of this module; `setApiBaseUrl` re-points it. */
const sdkClient = createSpaceClient({ baseUrl: apiBaseUrl });

export const setApiBaseUrl = (value: string) => {
  const trimmed = value.trim();
  if (!trimmed) return;
  apiBaseUrl = trimmed.endsWith("/") ? trimmed.slice(0, -1) : trimmed;
  sdkClient.setConfig({ baseUrl: apiBaseUrl });
};

export const getApiBaseUrl = () => apiBaseUrl;

export const setApiClientType = (value: string) => {
  const trimmed = value.trim();
  if (!trimmed) return;
  apiClientType = trimmed;
};

/** Per-call SDK options: the shared client, the `x-space-app` scope and the bearer token (when given). */
const scoped = (token?: string | null, appId: SpaceAppId = DEFAULT_SPACE_APP_ID) => ({
  client: sdkClient,
  headers: { [SPACE_APP_HEADER]: appId },
  ...(token ? { auth: token } : {}),
});

const resolveUrl = (path: string) => {
  if (!path.startsWith("/")) {
    return `${apiBaseUrl}/${path}`;
  }
  return `${apiBaseUrl}${path}`;
};
const toBinaryBody = (payload: Uint8Array) => Uint8Array.from(payload);
let storageTunnelClient: ReturnType<typeof createUserStorageTunnelClient> | null = null;
type StorageTunnelOptions = {
  preferWsDownloadStream?: boolean;
  preferWebSocket?: boolean;
  tunnelMode?: "direct" | "waterfall";
  log?: (event: string, payload: Record<string, unknown>) => void;
  /** The suite app the tunnel's sessions are scoped to (`x-space-app`); Badger when unset. */
  appId?: SpaceAppId;
  /** The profile playback sessions are for (STOR-BW-11); a playback session naming none is refused with `profile_required`. */
  getProfileId?: () => string | null | undefined;
};
let storageTunnelOptions: StorageTunnelOptions = { preferWsDownloadStream: true };

export const setStorageTunnelOptions = (options: StorageTunnelOptions) => {
  storageTunnelOptions = { ...storageTunnelOptions, ...options };
  storageTunnelClient = null;
};

const getStorageTunnelClient = () => {
  if (storageTunnelClient) return storageTunnelClient;
  const { appId, ...options } = storageTunnelOptions;
  storageTunnelClient = createUserStorageTunnelClient({
    getApiBaseUrl,
    getAppId: () => appId,
    ...options,
  });
  return storageTunnelClient;
};

export type StorageTunnelSession = {
  sessionId: string;
  protocolVersion: 1;
  createdAt: number;
  expiresAt: number;
  qosTier?: "free" | "paid";
  gatewayUrl?: string;
  shardId?: string;
  placementEpoch?: number;
  resolvedObjectKey?: string | null;
  objectKeyPrefix?: string;
  features: {
    upload: boolean;
    download: boolean;
  };
};

export type StorageTunnelFrame = Record<string, unknown>;

/**
 * Hand-written fetch for the routes the SDK does not cover: the admin routes (not in the
 * published OpenAPI description). Account routes go through the SDK.
 */
export const apiRequest = async <T>(
  path: string,
  options: RequestOptions = {}
): Promise<T> => {
  const appId = options.appId ?? DEFAULT_SPACE_APP_ID;
  const res = await fetch(resolveUrl(path), {
    method: options.method ?? "GET",
    headers: {
      "Content-Type": "application/json",
      [SPACE_APP_HEADER]: appId,
      ...clientIdentityHeaders(),
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  if (!res.ok) throw await apiErrorFromResponse(res);

  if (res.status === 204) {
    return undefined as T;
  }

  return res.json() as Promise<T>;
};

/**
 * `uiLanguage`: the account's language (emails, ACCT-EMAIL-01); the API keeps `en` when it is absent. `newsOptIn`: the
 * sign-up's unticked "send me SpaceFleet news" box (ACCT-NEWS-01), recorded as `signup:<clientType>`: `desktop` for the
 * computer apps, `mobile` for the phones (ACCT-AUTH-10).
 */
export const signup = (
  email: string,
  password: string,
  uiLanguage?: AccountLanguage,
  newsOptIn = false,
  clientType: "desktop" | "mobile" = "desktop"
): Promise<{ user: User }> =>
  unwrap(sdk.signup({ ...scoped(), body: { email, password, newsOptIn, clientType, ...(uiLanguage ? { uiLanguage } : {}) } }));

/** What the device calls itself in the account's device list (`deviceType`: desktop, tv, kodi, jellyfin or mobile). */
export type LoginDevice = { deviceType?: string; deviceName?: string };

/**
 * Runs one request and gives up after `timeoutMs` with `ApiError(0, { error: "timeout" })`, so a server that never
 * answers ends in "the server did not answer", not an endless spinner (sign-in: ACCT-AUTH-11, key step: UX-KEY-02,
 * launch reads on a weak link: OFFL-NET-01). `send` gets the signal that is aborted at the bound: pass it to the fetch
 * so the hung request is cancelled, not left running.
 */
export const withRequestTimeout = async <T>(send: (signal: AbortSignal) => Promise<T>, timeoutMs: number): Promise<T> => {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Race the request against the clock as well as aborting it: a fetch that ignores the abort still ends here.
  // Executor form on purpose: this runs on the phones' Hermes engine, where `Promise.withResolvers` is not guaranteed.
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new ApiError(0, { error: REQUEST_TIMEOUT_ERROR }));
    }, timeoutMs);
  });
  try {
    return await Promise.race([send(controller.signal), timedOut]);
  } catch (err) {
    if (controller.signal.aborted) throw new ApiError(0, { error: REQUEST_TIMEOUT_ERROR });
    throw err;
  } finally {
    clearTimeout(timer);
  }
};

const deviceFields = (device?: LoginDevice) => ({
  ...(device?.deviceType ? { deviceType: device.deviceType } : {}),
  ...(device?.deviceName ? { deviceName: device.deviceName } : {}),
});

/** Signs in with the password. Gives up after `timeoutMs` (default {@link SIGN_IN_TIMEOUT_MS}). */
export const login = (
  email: string,
  password: string,
  twoFactorCode?: string,
  resendTwoFactor?: boolean,
  device?: LoginDevice,
  timeoutMs: number = SIGN_IN_TIMEOUT_MS
): Promise<{ token: string; user: User }> =>
  withRequestTimeout(
    (signal) =>
      unwrap(
        sdk.login({
          ...scoped(),
          signal,
          body: { email, password, clientType: apiClientType, twoFactorCode, resendTwoFactor, ...deviceFields(device) },
        })
      ),
    timeoutMs
  );

/** ACCT-SIGNIN-05: the sign-in providers that are on, in row order (Google, Apple, Microsoft); empty when none is configured. */
export type SignInProvider = "google" | "apple" | "microsoft";
export const listSignInProviders = (): Promise<{ providers: SignInProvider[] }> => unwrap(sdk.listSignInProviders(scoped()));

/** ACCT-SIGNIN-05: the provider address to open in the system browser; it comes back to `returnTo` with `signinCode` or `signinError`. */
export const startProviderSignIn = (
  provider: SignInProvider,
  input: { returnTo: string; surface: "web" | "desktop" | "phone"; clientChallenge: string; uiLanguage?: AccountLanguage }
): Promise<{ url: string }> => unwrap(sdk.startProviderSignIn({ ...scoped(), path: { provider }, body: input }));

/**
 * ACCT-SIGNIN-05: trades the returned `signinCode` and the app's secret for a session (two-factor as in {@link login}).
 * Gives up after `timeoutMs` (default {@link SIGN_IN_TIMEOUT_MS}, ACCT-AUTH-11).
 */
export const completeProviderSignIn = (
  code: string,
  clientVerifier: string,
  twoFactorCode?: string,
  resendTwoFactor?: boolean,
  device?: LoginDevice,
  timeoutMs: number = SIGN_IN_TIMEOUT_MS
): Promise<{ token: string; user: User }> =>
  withRequestTimeout(
    (signal) =>
      unwrap(
        sdk.completeProviderSignIn({
          ...scoped(),
          signal,
          body: { code, clientVerifier, clientType: apiClientType, twoFactorCode, resendTwoFactor, ...deviceFields(device) },
        })
      ),
    timeoutMs
  );

export const verifyEmail = (email: string, code: string, device?: LoginDevice): Promise<{ token: string; user: User }> =>
  unwrap(sdk.verifyEmail({ ...scoped(), body: { email, code, clientType: apiClientType, ...deviceFields(device) } }));

export const resendVerification = (email: string): Promise<{ ok: boolean }> =>
  unwrap(sdk.resendVerification({ ...scoped(), body: { email } }));

export const logout = (token: string): Promise<{ ok: boolean }> =>
  unwrap(sdk.logout(scoped(token)));

/** The answer's `uploadBlock` is put on the user, so every screen that stores the user keeps it (ACCT-PLAN-13). */
export const getMe = async (
  token: string
): Promise<{ user: User; access?: AccountAccess; qosTier?: "free" | "paid"; maxProfiles?: number; playbackSpeedCap?: "1080p" | null }> => {
  const result = await unwrap(sdk.getMe(scoped(token)));
  return { ...result, user: { ...result.user, uploadBlock: result.uploadBlock ?? null } };
};

/** The account's profiles, oldest (main) first, and the plan's limit (ACCT-PROF-01, ACCT-SQUAD-02). */
export const listProfiles = (token: string): Promise<ProfilesResponse> => unwrap(sdk.listProfiles(scoped(token)));

/** Refused with 409 `profile_limit` at the plan's limit, 400 `invalid_profile` for a bad name or avatar. */
export const createProfile = (
  token: string,
  body: { name: string; avatarId?: ProfileAvatarId; features?: ProfileFeatures }
): Promise<ProfilesResponse & { profile: ApiProfile }> => unwrap(sdk.createProfile({ ...scoped(token), body }));

export const updateProfile = (
  token: string,
  id: string,
  body: { name?: string; avatarId?: ProfileAvatarId; features?: ProfileFeatures }
): Promise<ProfilesResponse & { profile: ApiProfile }> => unwrap(sdk.updateProfile({ ...scoped(token), path: { id }, body }));

/** Refused with 409 `last_profile` for the only profile left (ACCT-PROF-02); returns the remaining profiles. */
export const deleteProfile = (token: string, id: string): Promise<ProfilesResponse> =>
  unwrap(sdk.deleteProfile({ ...scoped(token), path: { id } }));

/** The move booked for the next payment (ACCT-PLAN-07/08/12), with whether the library fits it today (ACCT-PLAN-11). */
export type ScheduledPlanChange = NonNullable<sdk.ScheduledPlanChange>;

export type SubscriptionSummary = {
  plan: string;
  /** `null` = unlimited (admin, ACCT-PLAN-14): no plan is shown, nothing is billed or blocked. */
  storageLimitGb: number | null;
  /** ACCT-REF-02: storage added by paying referred friends, on top of `storageLimitGb`. Absent on older APIs. */
  referralBonusGb?: number;
  storageUsedGb: number;
  storageAddonCount: number;
  access?: AccountAccess;
  paidUntil?: string | null;
  billingPeriod?: BillingPeriod | null;
  scheduledChange?: ScheduledPlanChange | null;
  /** ACCT-PLAN-11: the renewal held because the booked yearly move down did not fit; charged on `chargeAt`. */
  renewalHold?: { chargeAt: string } | null;
};

export const getSubscription = (token: string): Promise<SubscriptionSummary> => unwrap(sdk.getSubscription(scoped(token)));

/**
 * ACCT-OVER-01/03/04: what an account over its storage would lose, by media placement id, in deletion order, and the
 * placements already removed for exceeding storage. The server never knows titles; the app maps each id from its library.
 */
export type AccountOverQuotaTitles = sdk.AccountOverQuotaTitles;

export const getAccountOverQuotaTitles = (token: string): Promise<AccountOverQuotaTitles> =>
  unwrap(sdk.getAccountOverQuotaTitles(scoped(token)));

/** UX-NOTICE-05: the account's news for the notice history (merged by `startAccountNewsSync` of `@space/notify-core`). */
export type AccountNoticesList = sdk.ListAccountNoticesResponse;

export const listAccountNotices = (token: string): Promise<AccountNoticesList> => unwrap(sdk.listAccountNotices(scoped(token)));

export type AccountStorageAppUsage = {
  appId: string;
  label: string;
  usedBytes: number;
};

export type AccountStorageSummary = {
  plan: string;
  storageAddonCount: number;
  /** `null` = unlimited (admin, ACCT-PLAN-14): `usageRatio` is 0 and `warningLevel` "ok". */
  limitBytes: number | null;
  /** ACCT-REF-02: the part of `limitBytes` that paying referred friends add. Absent on older APIs. */
  referralBonusBytes?: number;
  usedBytes: number;
  reservedBytes: number;
  usageRatio: number;
  warningLevel: "ok" | "warning" | "blocked";
  apps: AccountStorageAppUsage[];
  lastReconciledAt: string | null;
};

export const getAccountStorage = (token: string): Promise<AccountStorageSummary> =>
  unwrap(sdk.getAccountStorage(scoped(token)));

/** The room left in the account before its limit, what uploads under way reserved counted as taken; null = no limit. */
export const accountFreeBytes = ({ limitBytes, usedBytes, reservedBytes }: AccountStorageSummary): number | null =>
  limitBytes == null ? null : Math.max(0, limitBytes - usedBytes - reservedBytes);

export type UpdateSubscriptionOptions = {
  addonCount?: number;
  billingPeriod?: BillingPeriod;
};

/**
 * Chooses a plan (ACCT-PLAN-06/07/08/11/12). The server applies it, books a move down or a period switch for
 * the next payment (`outcome` `booked`, `effectiveAt`), drops a booking when the current plan is chosen again,
 * refuses a plan the library does not fit (409 `library_too_large` with `excessBytes`), or answers 409
 * `checkout_required` when the plan is paid through `startCheckout` (Stancer: a first payment or a move up).
 * Plan ids are `free` | `mini` | `tier1` | `tier2` | `tier3`; the period travels in `billingPeriod`. Callers go through
 * `@space/shared/billingCheckout` to pick the right path.
 */
export const updateSubscription = (
  token: string,
  plan: string,
  options: UpdateSubscriptionOptions = {}
): Promise<{ user: User; access?: AccountAccess; outcome: SubscriptionChangeOutcome; effectiveAt?: string | null }> =>
  unwrap(
    sdk.updateSubscription({
      ...scoped(token),
      body: {
        plan,
        ...(options.billingPeriod ? { billingPeriod: options.billingPeriod } : {}),
        ...(options.addonCount !== undefined ? { addonCount: options.addonCount } : {}),
      },
    })
  );

// --- Billing (Stancer hosted payment; ACCT-PAY-01) ---

/** Which billing provider the server runs (`standin` | `stancer`) and, with Stancer, the account's subscription. */
export const getBillingStatus = (token: string): Promise<BillingStatus> =>
  unwrap(sdk.getBillingStatus(scoped(token)));

export type { Guarantee } from "@space/sdk";

/** What the 14-day guarantee covers now, and the open back-to-free request with what is left to remove (ACCT-PLAN-13). */
export const getGuarantee = (token: string): Promise<sdk.Guarantee> => unwrap(sdk.getGuarantee(scoped(token)));

/** Finishes the open back-to-free request: refund to the card, then the free plan. 409 `library_too_big` when it does not fit. */
export const finishGuaranteeFree = (token: string): Promise<{ completed: true; guarantee: sdk.Guarantee }> =>
  unwrap(sdk.finishGuaranteeFree(scoped(token)));

/** Cancels the open back-to-free request: no refund, the plan goes on (ACCT-PLAN-19). 409 `refund_started`, `no_withdrawal`. */
export const keepPlan = (token: string): Promise<{ guarantee: sdk.Guarantee }> => unwrap(sdk.keepPlan(scoped(token)));

/**
 * Starts paying a paid plan: `url` is the hosted payment page, `paymentId` what to complete it with. `stripePage` says
 * the app can show Stripe's page (ACCT-PAY-01); left out, the page is always Stancer's. A desktop
 * app names itself in `returnApp` so the payment page comes back to it (ACCT-PAY-05); the website leaves it out. The two
 * ticks are the boxes of WEB-LEGAL-18. `savedCardAmountCents` charges the saved card that amount, as `getCheckoutQuote`
 * gave it, with no page (ACCT-PAY-14).
 */
export const startCheckout = (
  token: string,
  input: {
    plan: PaidPlanId;
    billingPeriod: BillingPeriod;
    addonCount: number;
    lang: string;
    returnApp?: CheckoutReturnApp;
    stripePage?: "hosted";
    savedCardAmountCents?: number;
    skipFreeMonth?: boolean;
  } & CheckoutConsentTicks
): Promise<CheckoutAnswer> =>
  unwrap(sdk.createCheckoutSession({ ...scoped(token), body: input }));

export type CheckoutQuote = sdk.GetCheckoutQuoteResponse;

/** What a paid plan costs today and at each renewal, and the card it can be charged to; charges nothing (ACCT-PAY-14). */
export const getCheckoutQuote = (
  token: string,
  input: { plan: PaidPlanId; billingPeriod: BillingPeriod; addonCount: number; skipFreeMonth?: boolean }
): Promise<CheckoutQuote> =>
  unwrap(
    sdk.getCheckoutQuote({
      ...scoped(token),
      query: { plan: input.plan, billingPeriod: input.billingPeriod, addonCount: String(input.addonCount), ...(input.skipFreeMonth ? { skipFreeMonth: "true" } : {}) },
    })
  );

/** ACCT-SCALE-01: turns the automatic plan on, off, or changes its period. 409 `card_required` without a saved card. */
export const setAutoScale = (token: string, input: AutoScaleInput): Promise<{ autoScale: AutoScaleState | null }> =>
  unwrap(sdk.setAutoScale({ ...scoped(token), body: input }));

/** ACCT-SCALE-01: asked with a whole import's size before it starts, so the plan moves up once. */
export const makeAutoScaleRoom = (token: string, bytes: number): Promise<{ result: AutoScaleRoom }> =>
  unwrap(sdk.makeAutoScaleRoom({ ...scoped(token), body: { bytes } }));

/** ACCT-SCALE-01: says whether the library holds videos above 1080p, which the server cannot see; kept only while the automatic plan is on. */
export const reportAbove1080p = (token: string, stored: boolean): Promise<{ kept: boolean }> =>
  unwrap(sdk.reportAbove1080p({ ...scoped(token), body: { stored } }));

/** ACCT-SCALE-02: true once per account, when the app may suggest the automatic plan. */
export const claimAutoScaleOffer = (token: string): Promise<{ offer: boolean }> =>
  unwrap(sdk.claimAutoScaleOffer(scoped(token)));

/** The payment's result; the API asks Stancer. Safe to repeat; `pending` until Stancer settles it. */
export const completeStancerPayment = (token: string, paymentId: string): Promise<PaymentResultAnswer> =>
  unwrap(sdk.completeStancerPayment({ ...scoped(token), path: { paymentId } }));

export const listDevices = (token: string): Promise<{ sessions: Session[] }> =>
  unwrap(sdk.listDevices(scoped(token)));

/** A "Send feedback" message (UX-SUP-05): `log` is the app's error log, always sent (UX-SUP-02), never a title or a file name. */
export type FeedbackInput = {
  message: string;
  app: "badger-mobile" | "parrot-mobile" | "badger-desktop" | "badger-tv" | "parrot-desktop" | "dodo-desktop" | "dodo-mobile" | "web";
  appVersion?: string | null;
  platform?: string | null;
  deviceModel?: string | null;
  log?: string | null;
  /** UX-SUP-07: the server's request ids of the app's last failed API calls (`recentFailedRequestIds`), ids only. */
  requestIds?: string[] | null;
};

/** `appId` is the sending app's `x-space-app` scope (Parrot sends `parrot`), so its failed calls are logged under it. */
export const sendFeedback = (token: string, body: FeedbackInput, appId?: SpaceAppId): Promise<{ id: string }> =>
  unwrap(sdk.sendFeedback({ ...scoped(token, appId), body }));

/** Pairing, approver side (contract routes 3-5): the signed-in phone approves or denies a new device. */
export type PairingLookup = {
  requestId: string;
  /** The app asking to sign in (ACCT-PAIR-05). */
  app: SpaceAppId;
  deviceType: string;
  deviceName: string;
  publicKey: string;
  /** PRIV-PAIR-01: 2 with the device's commitment; an older device sends none (refused, PRIV-PAIR-04). */
  protocol?: 1 | 2;
  commitment?: string | null;
  expiresAt: string;
};

export type PairingSealedKey = { v: 1; epk: string; iv: string; ct: string };

export const lookupPairing = (token: string, code: string): Promise<PairingLookup> =>
  unwrap(sdk.lookupPairing({ ...scoped(token), query: { code } }));

export const approvePairing = (
  token: string,
  requestId: string,
  sealedKey: PairingSealedKey,
  /** Push device id of the approving phone, so it is not notified about the device it just added. */
  approverDeviceId?: string,
  /** Account password, for approvers with no device unlock of their own (TV); the API checks it before approving. */
  password?: string,
  /**
   * Sent instead of `password` when the account has none (`user.hasPassword` false, ACCT-AUTH-04 / ACCT-PAIR-02): the
   * authenticator code, or the emailed code. An empty string asks the API for the code (401 `two_factor_required`).
   */
  twoFactorCode?: string
): Promise<{ ok: boolean; sessionId?: string }> =>
  unwrap(
    sdk.approvePairing({
      ...scoped(token),
      path: { requestId },
      body: {
        sealedKey,
        ...(approverDeviceId ? { approverDeviceId } : {}),
        ...(password !== undefined ? { password } : {}),
        ...(twoFactorCode !== undefined ? { twoFactorCode } : {}),
      },
    })
  );

/**
 * Same-device sign-in (ACCT-PAIR-07): approves the sister app's request on this device with no key in the body; the
 * caller hands the sealed key to that app over the local channel, so the server never sees it.
 */
export const approvePairingLocal = (
  token: string,
  requestId: string,
  approverDeviceId?: string
): Promise<{ ok: boolean; sessionId?: string }> =>
  unwrap(
    sdk.approvePairing({
      ...scoped(token),
      path: { requestId },
      body: { localKey: true, ...(approverDeviceId ? { approverDeviceId } : {}) },
    })
  );

export const denyPairing = (token: string, requestId: string): Promise<{ ok: boolean }> =>
  unwrap(sdk.denyPairing({ ...scoped(token), path: { requestId } }));

/** PRIV-PAIR-01: the approver's random number for the check code; the first account to connect owns the request. */
export const connectPairing = (token: string, requestId: string, approverNonce: string): Promise<{ ok: boolean }> =>
  unwrap(sdk.connectPairing({ ...scoped(token), path: { requestId }, body: { approverNonce } }));

/** How long one read of the device's number waits on the API (it answers at once when the number is there). */
export const PAIRING_REVEAL_WAIT_SECONDS = 20;

/** PRIV-PAIR-01: the receiving device's number, once it revealed it (long-polled). */
export const readPairingReveal = (token: string, requestId: string): Promise<{ status: string; requesterNonce?: string }> =>
  unwrap(sdk.getPairingReveal({ ...scoped(token), path: { requestId }, query: { wait: String(PAIRING_REVEAL_WAIT_SECONDS) } }));

export const revokeDevice = (token: string, sessionId: string): Promise<{ ok: boolean }> =>
  unwrap(sdk.revokeDevice({ ...scoped(token), body: { sessionId } }));

export const requestPasswordReset = (email: string): Promise<{ ok: boolean }> =>
  unwrap(sdk.requestPasswordReset({ ...scoped(), body: { email } }));

export const confirmPasswordReset = (email: string, code: string, newPassword: string): Promise<{ ok: boolean }> =>
  unwrap(sdk.confirmPasswordReset({ ...scoped(), body: { email, code, newPassword } }));

export const bootstrapStatus = (): Promise<{ needsSetup: boolean }> =>
  unwrap(sdk.bootstrapStatus(scoped()));

/** Creates the first admin (ACCT-AUTH-13): `setupSecret` is the server's `API_BOOTSTRAP_SECRET`. */
export const bootstrapAdmin = (email: string, password: string, setupSecret: string): Promise<{ user: User }> =>
  unwrap(sdk.bootstrapAdmin({ ...scoped(), body: { email, password, setupSecret } }));

export const getSettings = (
  token: string
): Promise<{
  email: string;
  displayName: string | null;
  preferences: UserPreferences;
  twoFactorEnabled: boolean;
  twoFactorMethod: TwoFactorMethod | null;
  /** ACCT-NEWS-01: News emails on or off. */
  newsOptIn: boolean;
}> => unwrap(sdk.getAccountSettings(scoped(token)));

export const updateSettings = (
  token: string,
  input: Partial<{
    displayName: string | null;
    preferences: Partial<UserPreferences>;
    twoFactorEnabled: boolean;
    /** ACCT-NEWS-01: turns News emails on or off. */
    newsOptIn: boolean;
  }>
): Promise<{ user: User }> => unwrap(sdk.updateAccountSettings({ ...scoped(token), body: input }));

export type Sponsorship = {
  id: string;
  referredEmailMasked: string;
  status: "pending" | "validated";
  createdAt: string;
  eligibleAt: string;
  daysRemaining: number;
};

export const getSponsorships = (token: string): Promise<{ sponsorCode: string; sponsorships: Sponsorship[] }> =>
  unwrap(sdk.getSponsorships(scoped(token)));

/** ACCT-AUTH-04: with the second step on, the first call answers `two_factor_required` (with `method`); retry with the code. */
export const changePassword = (
  token: string,
  currentPassword: string,
  newPassword: string,
  twoFactorCode?: string
): Promise<{ ok: boolean }> =>
  unwrap(
    sdk.changePassword({
      ...scoped(token),
      body: { currentPassword, newPassword, ...(twoFactorCode ? { twoFactorCode } : {}) },
    })
  );

/**
 * The password, plus the code of the second step the account has on now, that turning a second step on, replacing it or
 * turning it off asks (ACCT-AUTH-04). Without the code the API answers 401 `two_factor_required` with the `method`.
 */
export type ReauthInput = { password: string; twoFactorCode?: string };

const reauthBody = ({ password, twoFactorCode }: ReauthInput) => ({ password, ...(twoFactorCode ? { twoFactorCode } : {}) });

export const requestEmailTwoFactorEnable = (token: string, reauth: ReauthInput): Promise<{ ok: boolean }> =>
  unwrap(sdk.requestEmailTwoFactorEnable({ ...scoped(token), body: reauthBody(reauth) }));

export const confirmEmailTwoFactorEnable = (token: string, code: string): Promise<{ user: User }> =>
  unwrap(sdk.confirmEmailTwoFactorEnable({ ...scoped(token), body: { code } }));

export const setupTotp = (
  token: string,
  reauth: ReauthInput
): Promise<{
  secret: string;
  otpauthUrl: string;
  qrCode: string;
}> => unwrap(sdk.setupTotp({ ...scoped(token), body: reauthBody(reauth) }));

export const confirmTotp = (token: string, code: string): Promise<{ user: User }> =>
  unwrap(sdk.confirmTotp({ ...scoped(token), body: { code } }));

export const disableTwoFactor = (token: string, reauth: ReauthInput): Promise<{ user: User }> =>
  unwrap(sdk.disableTwoFactor({ ...scoped(token), body: reauthBody(reauth) }));

export type TitleType = "movie" | "tv";

export type TitleSearchResult = {
  id: number;
  type: TitleType;
  title: string;
  originalTitle: string | null;
  originalLanguage: string | null;
  overview: string | null;
  year: string | null;
  posterPath: string | null;
  backdropPath: string | null;
  posterUrl?: string | null;
  backdropUrl?: string | null;
};

/** A person in a title's cast; `personId` is the metadata service's id of that person. */
export type CastMember = {
  personId: number | null;
  name: string;
  role: string | null;
  profilePath: string | null;
  order: number | null;
  profileUrl?: string | null;
};

export type Trailer = {
  provider: "youtube";
  key: string;
  name: string | null;
  language: string;
  official: boolean;
  size?: number | null;
};

export type TitleSeason = {
  seasonNumber: number;
  name: string;
  overview: string | null;
  posterPath: string | null;
  episodeCount: number;
  airDate: string | null;
};

export type TitleEpisode = {
  seasonNumber: number;
  episodeNumber: number;
  name: string;
  overview: string | null;
  stillPath: string | null;
  airDate: string | null;
};

/** A crew credit as the metadata service returns it (`credits.crew`). */
export type CrewMember = {
  personId: number | null;
  name: string;
  job: string | null;
  department: string | null;
  profilePath: string | null;
};

export type TitleDetails = TitleSearchResult & {
  cast: CastMember[];
  /** Crew credits (LIB-CREW-01); absent from older answers. */
  crew?: CrewMember[];
  trailers: Trailer[];
  totalEpisodes: number | null;
  seasons: TitleSeason[];
  episodes: TitleEpisode[];
  genres: number[];
  /** A show's status ("Returning Series", "Ended", "Canceled", ...); null or absent when unknown. */
  status?: string | null;
  /** The air date (YYYY-MM-DD) of a show's next episode; null or absent when none is known. */
  nextEpisodeAirDate?: string | null;
  /** A movie's length in minutes; null or absent when unknown. */
  runtimeMinutes?: number | null;
  /** A show's usual episode lengths in minutes; empty or absent when unknown. */
  episodeRuntimeMinutes?: number[];
};

export type MetadataSkipMarker = {
  type: SkipMarkerKind;
  startSeconds: number;
  endSeconds: number | null;
  extendsToEof: boolean;
  confidence: number | null;
  source: string;
  version: string;
  meta: Record<string, unknown> | null;
};

/**
 * The metadata service's answer to a `skipMarkers` lookup (META-SKIP-01): the times it knows for one episode
 * (META-SKIP-02): every intro, recap, credits and preview when asked for all segments, else the best intro and
 * credits. `fetchedAt` is when the service last looked them up. `coverage` has one
 * entry for an episode (none for a movie): `hit` when it has times, `miss` otherwise.
 */
export type MetadataSkipMarkersResult = {
  fetchedAt: string;
  markers: MetadataSkipMarker[];
  coverage: Array<{
    seasonNumber: number;
    episodeNumber: number;
    status: "hit" | "miss";
    markerTypes?: SkipMarkerKind[];
  }>;
};

/**
 * Parrot's music lookups through the metadata service, lookup contract 2 (META-SRC-09). Every music id (artist, album,
 * recording, track) is one opaque `id` the app keeps and sends back as is; the service tells the id kinds apart. An
 * empty `results` or a `null` means "the metadata service has none".
 */
export type MusicArtistRef = { id: string | null; name: string };

export type MusicRecording = {
  id: string | null;
  title: string;
  durationMs: number | null;
  artist: MusicArtistRef;
  /**
   * The album the recording is shown with. `kind` is its type as `MusicAlbum.kind` writes it ("Album",
   * "Album + Compilation"), `official` whether that edition is an official release; both absent when the service
   * does not know.
   */
  album: {
    id: string | null;
    title: string;
    year: number | null;
    trackNumber: number | null;
    disc: number | null;
    kind?: string | null;
    official?: boolean;
  } | null;
  /** Up to 3 genres listeners voted for the song, most voted first (PAR-GENRE-01); absent when none. */
  genres?: string[];
};

export type MusicAlbumTrack = { disc: number; number: number; title: string; durationMs: number | null; id: string | null };

export type MusicAlbum = {
  id: string | null;
  title: string;
  year: number | null;
  kind: string | null;
  /** The album's first credited artist. */
  artist: MusicArtistRef;
  /** Every credited artist in credit order, given only when the album credits several (PAR-UP-06). */
  artists?: MusicArtistRef[];
  tracks: MusicAlbumTrack[];
  /**
   * Up to 3 genres listeners voted for the album, else for its artist, most voted first (PAR-GENRE-01);
   * absent when none.
   */
  genres?: string[];
};

/** A song's lyrics; all null when the metadata service has none. */
export type MusicLyrics = { plain: string | null; synced: string | null };

/** A picture as base64 bytes, so it rides the anonymous lookup like any answer. */
export type MusicImage = { mime: string; base64: string };

/**
 * Who took an artist's photo and under which licence (PAR-META-15): shown as "Photo: <author>, <licence>" with the
 * licence linked. `licenceUrl` is null for a public-domain photo that has none.
 */
export type MusicPhotoCredit = { author: string; licence: string; licenceUrl: string | null };

/** An artist's photo (PAR-META-15); `credit` is set when the photo's licence asks for one. */
export type MusicArtistImage = MusicImage & { credit: MusicPhotoCredit | null };

export type MusicCoverSize = 500 | 1200;

export type MusicRecordingsQuery = { artist: string; title: string; album?: string; durationMs?: number; limit?: number };
/**
 * `id` asks for that album by its id instead of by name (a held album refreshed after a new copy, PAR-COPY-01);
 * `copyVersion` names the copy the answer must come from, so an answer cached on an older copy is not reused.
 */
export type MusicAlbumsQuery = { artist: string; album: string; limit?: number; id?: string; copyVersion?: string };
/**
 * The albums each copy changed since `since` (PAR-COPY-01): `version` is the current copy (null before the first one),
 * `changes` one entry per newer copy, oldest first, each with the album ids whose details it changed.
 */
export type MusicCopyChanges = { version: string | null; changes: Array<{ version: string; albums: string[] }> };
/**
 * The catalog's genre list (PAR-GENRE-01): each genre by its (lowercase) name with its other names and the genres it is
 * a subgenre of. `version` is the copy it comes from, null before the first copy; `genres` is empty on a copy built
 * before genres were imported.
 */
export type MusicGenres = { version: string | null; genres: MusicGenre[] };
export type MusicGenre = { name: string; otherNames: string[]; parents: string[] };
/** `syncedOnly`: the song has plain words of its own (PAR-LYR-01), so only our own lyrics copy is asked, no source after it. */
export type MusicLyricsQuery = { artist: string; title: string; album?: string; durationMs?: number; id?: string; syncedOnly?: true };
/** A field of the edit dialog that autocompletes (PAR-META-18): a song's title, its artist, its album. */
export type MusicSuggestField = "title" | "artist" | "album";
/** `field`: the field being typed in; `text`: what is typed there; the other fields as they stand (context). */
export type MusicSuggestQuery = { field: MusicSuggestField; text: string; title?: string; artist?: string; album?: string; limit?: number };
/** One autocomplete result of `music_suggest` (PAR-META-18), ranked by how well it fits every field together. */
export type MusicSuggestion = {
  kind: "song" | "album" | "artist";
  artist: MusicArtistRef;
  /** For kind song: the album the song is on (original album first, PAR-META-13); for album: the album itself; null for artist. */
  album: { id: string | null; title: string; year: number | null; kind: string | null; trackNumber: number | null; disc: number | null } | null;
  /** kind song only. */
  song: { id: string | null; title: string; durationMs: number | null } | null;
  /** Which fields this result fits (the typed field always true). */
  fits: { title: boolean; artist: boolean; album: boolean };
};
/** One movie, or one episode of a show: all a subtitle search carries (PLAY-SUBGET-14, never the user's file). */
export type SubtitlesRequest =
  | { type: "movie"; id: number }
  | { type: "tv"; id: number; season: number; episode: number };

/**
 * One subtitle file the metadata service lists (PLAY-SUBGET-09). Machine- and AI-translated files never appear
 * (PLAY-SUBGET-16). `language` is the subtitle provider's code, lower case ("es", "pt-br"); `ready` is true when
 * `subtitleFile` can answer for it right away.
 */
export type SubtitleCandidate = {
  fileId: number;
  language: string;
  hearingImpaired: boolean;
  foreignPartsOnly: boolean;
  release: string;
  fileName: string;
  downloadCount: number;
  /** The frame rate the file was timed for, for the app's ranking (PLAY-SUBGET-14); null when unknown, absent from a service before it. */
  fps?: number | null;
  ready: boolean;
};

/**
 * The answer to a `subtitles` lookup. `reachable: false` means the subtitle provider could not be asked (down, slow,
 * over the download allowance, or not configured) and the list holds only `ready` files (PLAY-SUBGET-11, -12).
 */
export type SubtitlesResult = { reachable: boolean; subtitles: SubtitleCandidate[] };

export type SubtitleFormat = "srt" | "ass" | "ssa" | "vtt";

/** The answer to a `subtitleFile` lookup: the file's text, UTF-8. */
export type SubtitleFileResult = { fileId: number; format: SubtitleFormat; content: string };

export type LibraryMeta = {
  exists: boolean;
  bootstrapRequired: boolean;
  syncUnavailable: boolean;
  version: number;
  snapshotVersion: number;
  hash: string | null;
  stateHash: string | null;
  lastOpId: string | null;
  consistency: "ok" | "missing_snapshot";
  updatedAt: string | null;
  keyProbe: string | null;
  keyProbeUpdatedAt: string | null;
  blobEncoding: "binary";
  snapshotId: string | null;
  manifestKey: string | null;
  chunkSize: number | null;
  /** The last snapshots, at most three. */
  snapshotHistory: Array<{ snapshotId: string; manifestKey: string; createdAt: string }>;
  /** The newest op since the snapshot only (the full ledger needs `opsHistory=all`, which no app asks for). */
  opsHistory: Array<{ opId: string; version: number; createdAt: string; size: number; objectKey: string }>;
  /** The op-stream version stored for this library: a re-encrypted copy of it declares the same (PRIV-KEY-06). */
  opStreamVersion: number;
  /**
   * Badger only: the op-stream version writers of this account declare (`writeOpStreamVersion` of
   * @space/library-db-definition/ops): 4 once the account is switched (LIB-FMT-13), else 3. Absent from older servers
   * and for Parrot.
   */
  targetOpStreamVersion?: number;
  /**
   * Parrot only: whether this account's imports store each song in parts and its apps convert the songs stored whole
   * (PAR-FMT-01, `PARROT_SPLIT_ORIGINALS` on the API, on unless set to `off`). Absent from older servers and for
   * Badger: store whole, convert nothing.
   */
  splitOriginals?: boolean;
  /**
   * Parrot only: whether this account's apps move the music stored under recognisable names to neutral ones
   * (PRIV-SRV-07, `PARROT_MOVE_STORED_NAMES` on the API, nobody unless set). Absent from older servers: move nothing.
   */
  moveStoredNames?: boolean;
};

/**
 * The scope of a library READ (meta, snapshot, ops). `readOpStreamVersion` is the highest op-stream version the caller
 * reads (`READ_OP_STREAM_VERSION`), sent as `x-library-op-stream-version`; a switched account answers 426
 * `app_update_required` to a read without it (LIB-FMT-13). Omitted = no header (Parrot, builds that read no v4).
 */
const libraryReadScope = (token: string, appId: SpaceAppId, readOpStreamVersion: number | undefined) => {
  const base = scoped(token, appId);
  return readOpStreamVersion === undefined
    ? base
    : { ...base, headers: { ...base.headers, "x-library-op-stream-version": String(readOpStreamVersion) } };
};

export const getLibraryMeta = (
  token: string,
  appId: SpaceAppId = DEFAULT_SPACE_APP_ID,
  readOpStreamVersion?: number,
  signal?: AbortSignal
): Promise<LibraryMeta> =>
  unwrap(sdk.getLibraryMeta({ ...libraryReadScope(token, appId, readOpStreamVersion), ...(signal ? { signal } : {}) }));

/** The waits between tries of the key step's meta read: about 7 s in all, which covers one server copy restarting. */
export const KEY_STEP_META_RETRY_DELAYS_MS: readonly number[] = [1_000, 2_000, 4_000];

export type KeyStepMetaOptions = {
  /** As `getLibraryMeta`'s `readOpStreamVersion` (LIB-FMT-13). */
  readOpStreamVersion?: number;
  /** Waits between tries after a 502/503 or no connection; default {@link KEY_STEP_META_RETRY_DELAYS_MS}. */
  delaysMs?: readonly number[];
  /** The whole read's bound, retries included; default {@link KEY_STEP_META_TIMEOUT_MS} (UX-KEY-02). */
  timeoutMs?: number;
  /** Called once per read with its anonymous outcome, for the app's log (`KEY_STEP_META_LOG_EVENT`). */
  onRead?: (read: KeyStepMetaRead) => void;
};

/**
 * `getLibraryMeta` for the library key step (STOR-GATEWAY-01, UX-KEY-02). An update restarts the API and the storage
 * gateway one copy at a time, and a request that lands on a copy just going away gets a 502/503 or no answer at all.
 * The key step would read that as "the key cannot be checked" and show its error, so such a failure is tried again
 * after each of `delaysMs` first. Any other answer, a refused session (401/403) above all, is final at once. The whole
 * read, retries included, gives up after `timeoutMs` with `ApiError(0, { error: "timeout" })`: a server that never
 * answers (a stalled database, 2026-11-26) ends in the key step's Retry screen, never an endless "Loading key…".
 */
// tla: VaultKeys/SpinFailed
export const getLibraryMetaForKeyStep = async (
  token: string,
  appId: SpaceAppId = DEFAULT_SPACE_APP_ID,
  { readOpStreamVersion, delaysMs = KEY_STEP_META_RETRY_DELAYS_MS, timeoutMs = KEY_STEP_META_TIMEOUT_MS, onRead }: KeyStepMetaOptions = {}
): Promise<LibraryMeta> => {
  const startedAt = Date.now();
  const deadline = startedAt + timeoutMs;
  let attempts = 0;
  try {
    for (let attempt = 0; ; attempt++) {
      attempts++;
      try {
        const meta = await withRequestTimeout(
          (signal) => getLibraryMeta(token, appId, readOpStreamVersion, signal),
          Math.max(0, deadline - Date.now())
        );
        onRead?.({ step: "library_meta", outcome: "ok", durationMs: Date.now() - startedAt, attempts, errorClass: null, status: null });
        return meta;
      } catch (error) {
        // The bound itself (a timeout) is never waited out again.
        const transient =
          error instanceof ApiError
            ? (error.status === 0 && error.payload.error !== REQUEST_TIMEOUT_ERROR) || error.status === 502 || error.status === 503
            : error instanceof TypeError;
        const delayMs = delaysMs[attempt];
        // A wait that would run past the bound is not taken: the read fails now with what it got.
        if (!transient || delayMs === undefined || Date.now() + delayMs >= deadline) throw error;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  } catch (error) {
    onRead?.({
      step: "library_meta",
      outcome: "failed",
      durationMs: Date.now() - startedAt,
      attempts,
      errorClass: keyStepMetaErrorClass(error),
      status: error instanceof ApiError ? error.status : null,
    });
    throw error;
  }
};

/** `GET /library/db`: where the library snapshot lives and which version it is. */
export type LibraryDbInfo = {
  exists: boolean;
  version: number;
  snapshotVersion: number;
  hash: string | null;
  downloadUrl: string | null;
  manifestKey: string | null;
  updatedAt: string | null;
  blobEncoding: "binary";
  snapshotId: string | null;
  chunkSize: number | null;
  /** As `LibraryMeta.targetOpStreamVersion`. */
  targetOpStreamVersion?: number;
};

export const getLibraryDb = (
  token: string,
  appId: SpaceAppId = DEFAULT_SPACE_APP_ID,
  readOpStreamVersion?: number,
  signal?: AbortSignal
): Promise<LibraryDbInfo> =>
  unwrap(sdk.getLibraryDb({ ...libraryReadScope(token, appId, readOpStreamVersion), ...(signal ? { signal } : {}) }));

/** `GET /library/db/home` (LIB-FMT-15): the current snapshot's Home part; `exists: false` when it was saved without one. */
export type LibraryHomePartInfo = {
  exists: boolean;
  version: number;
  snapshotVersion: number;
  snapshotId: string | null;
  /** Base64 of the part's sealed manifest. */
  manifest: string | null;
  storageFormatVersion: number;
  opStreamVersion: number;
  /** As `LibraryMeta.targetOpStreamVersion`. */
  targetOpStreamVersion?: number;
};

export const getLibraryHomePart = (
  token: string,
  appId: SpaceAppId = DEFAULT_SPACE_APP_ID,
  readOpStreamVersion?: number,
  signal?: AbortSignal
): Promise<LibraryHomePartInfo> =>
  unwrap(sdk.getLibraryHomePart({ ...libraryReadScope(token, appId, readOpStreamVersion), ...(signal ? { signal } : {}) }));

/**
 * The bound on each launch read (OFFL-NET-01): on a weak or half-dead link a request can hang for minutes, so the app
 * gives up after this and opens its offline copy, well inside "the library within a few seconds".
 */
export const LAUNCH_REQUEST_TIMEOUT_MS = 8_000;

export type LaunchReadOptions = {
  /** As `getLibraryMeta`'s `readOpStreamVersion` (LIB-FMT-13). */
  readOpStreamVersion?: number;
  /** Default {@link LAUNCH_REQUEST_TIMEOUT_MS}. */
  timeoutMs?: number;
};

const launchRead = async <T>(name: string, send: (signal: AbortSignal) => Promise<T>, timeoutMs: number): Promise<T> => {
  const startedAt = Date.now();
  try {
    const value = await withRequestTimeout(send, timeoutMs);
    console.log(`launch.read ${JSON.stringify({ read: name, outcome: "ok", durationMs: Date.now() - startedAt })}`);
    return value;
  } catch (error) {
    console.log(
      `launch.read ${JSON.stringify({
        read: name,
        outcome: "failed",
        durationMs: Date.now() - startedAt,
        timeoutMs,
        reachFailure: isReachFailure(error),
        status: error instanceof ApiError ? error.status : null,
        error: error instanceof ApiError ? (error.payload?.error ?? null) : error instanceof Error ? `${error.name}: ${error.message}` : String(error),
      })}`
    );
    throw error;
  }
};

/** `getLibraryMeta` for app launch (the key check, OFFL-NET-01): bounded, aborted at the bound. */
export const getLibraryMetaForLaunch = (
  token: string,
  appId: SpaceAppId = DEFAULT_SPACE_APP_ID,
  { readOpStreamVersion, timeoutMs = LAUNCH_REQUEST_TIMEOUT_MS }: LaunchReadOptions = {}
): Promise<LibraryMeta> =>
  launchRead("library_meta", (signal) => getLibraryMeta(token, appId, readOpStreamVersion, signal), timeoutMs);

/** `getLibraryDb` for app launch (OFFL-NET-01): bounded, aborted at the bound. */
export const getLibraryDbForLaunch = (
  token: string,
  appId: SpaceAppId = DEFAULT_SPACE_APP_ID,
  { readOpStreamVersion, timeoutMs = LAUNCH_REQUEST_TIMEOUT_MS }: LaunchReadOptions = {}
): Promise<LibraryDbInfo> =>
  launchRead("library_db", (signal) => getLibraryDb(token, appId, readOpStreamVersion, signal), timeoutMs);

/**
 * One bounded `GET /health` (OFFL-NET-01): resolves `true` when the SpaceFleet API itself answers `{ ok: true }`;
 * throws otherwise. A Wi-Fi login page or a link that passes nothing throws an error {@link isReachFailure} accepts.
 */
export const probeApiHealth = async (timeoutMs: number): Promise<true> => {
  const health = await withRequestTimeout((signal) => unwrap(sdk.getHealth({ ...scoped(), signal })), timeoutMs);
  if ((health as { ok?: unknown } | undefined)?.ok !== true) throw new ApiError(200, { error: "invalid_response" });
  return true;
};

/** Messages of failures that never reached the server, beyond `isNetworkFailure`: a stalled transfer the app gave up. */
const STALLED_FAILURE = /timed out|LIBRARY_SYNC_STALLED/i;

/**
 * Whether a failed request means "the server cannot be reached from here" (OFFL-NET-01), as opposed to an answer the
 * server gave. True: no response, a timeout or abort, a 2xx that is not the API (captive portal), 502/503/504 from a
 * proxy in front of it, the platform's fetch failure, a stalled read. False: 401/403 and every other 4xx, 500, and
 * the app's own errors. The reachability tracker counts only these, so a refused session never shows "offline".
 */
export const isReachFailure = (err: unknown): boolean => {
  if (err instanceof ApiError) {
    if (err.status === 0) return true;
    if (err.payload?.error === "invalid_response") return true;
    return err.status === 502 || err.status === 503 || err.status === 504;
  }
  if (!(err instanceof Error)) return false;
  if (err.name === "AbortError" || err.name === "TimeoutError" || err.name === "TypeError") return true;
  return isNetworkFailure(err) || STALLED_FAILURE.test(err.message);
};

export const getLibraryOps = async (
  token: string,
  sinceVersion: number,
  appId: SpaceAppId = DEFAULT_SPACE_APP_ID,
  readOpStreamVersion?: number
): Promise<LibraryOpsResponse> => {
  const raw = await unwrap(
    sdk.getLibraryOps({ ...libraryReadScope(token, appId, readOpStreamVersion), query: { since: String(sinceVersion) } })
  );
  return parseLibraryOpsResponse(raw);
};

export type { LibraryWriterFormats };

export const putLibraryOp = (
  token: string,
  baseVersion: number,
  opId: string,
  payload: Uint8Array,
  lineage?: LibraryOpLineage,
  appId: SpaceAppId = DEFAULT_SPACE_APP_ID,
  // Formats this build writes (see `LibraryWriterFormats`).
  formats?: LibraryWriterFormats
) =>
  postLibraryOp(
    { client: sdkClient, ...(token ? { auth: token } : {}), headers: { [SPACE_APP_HEADER]: appId } },
    baseVersion,
    opId,
    payload,
    lineage,
    formats
  );

/** What the server answers once it has taken a library snapshot (the new library version and its stamps). */
export type LibraryDbPutResult = { version: number; stateHash: string | null; lastOpId: string | null; snapshotVersion?: number };

/**
 * Send a snapshot PUT to /library/db. The new JSON-body contract carries
 * chunkRefs in the body (no header-size cap) — every snapshot's chunk refs
 * are now mandatory, so the server can authoritatively refcount chunks and
 * GC them on rotation.
 *
 * The legacy putLibraryDbBinary path remains for emergency-large-manifest
 * cases but the JSON body is the primary entry point.
 */
export const putLibraryDb = (
  token: string,
  version: number,
  blobBase64: string,
  snapshotId: string,
  chunkSize: number,
  keyProbe?: string | null,
  force?: boolean,
  stateHash?: string | null,
  lastOpId?: string | null,
  appId: SpaceAppId = DEFAULT_SPACE_APP_ID,
  chunkRefs?: string[],
  // Pass only when chunkRefs is exactly the published manifest's chunk set
  // (see TRUSTED_CHUNK_REFS_VERSION); omitted = the orphan sweep keeps the
  // user's bucket.
  chunkRefsSource?: ChunkRefsSource,
  // Formats this build writes; omitted = the server assumes 1 and answers
  // 409 `library_format_downgrade` once the library is stamped higher.
  formats?: LibraryWriterFormats,
  // PRIV-KEY-06/10: the account probe this key was checked against before the publish (null: the account had none).
  // The API answers 412 `key_probe_changed` when the account's probe is another one by then.
  checkedKeyProbe?: string | null,
  // LIB-FMT-15: this snapshot's Home part, its chunks already uploaded. Omitted: the saved version has none.
  homePart?: LibraryHomePartUpload
): Promise<LibraryDbPutResult> =>
  unwrap(
    sdk.putLibraryDb({
      ...scoped(token, appId),
      body: {
        expectedVersion: version,
        manifest: blobBase64,
        manifestEncoding: "base64",
        snapshotId,
        chunkSize,
        chunkRefs: Array.isArray(chunkRefs) ? chunkRefs : [],
        ...(chunkRefsSource ? { chunkRefsSource } : {}),
        keyProbe: keyProbe ?? null,
        force: Boolean(force),
        stateHash: stateHash ?? null,
        lastOpId: lastOpId ?? null,
        ...(formats ? { storageFormatVersion: formats.storageFormatVersion, opStreamVersion: formats.opStreamVersion } : {}),
        ...(checkedKeyProbe !== undefined ? { checkedKeyProbe } : {}),
        ...(homePart ? { homePart } : {}),
      },
    })
  );

// Kept on raw fetch: the generated `putLibraryDb` types its body as the JSON `PutLibraryDbRequest`
// and sets `Content-Type: application/json` (the published spec does not model the
// `application/octet-stream` variant), so the binary body would need a cast plus a serializer and
// content-type override on every call.
export const putLibraryDbBinary = async (
  token: string,
  version: number,
  payload: Uint8Array,
  snapshotId: string,
  chunkSize: number,
  keyProbe?: string | null,
  force?: boolean,
  stateHash?: string | null,
  lastOpId?: string | null,
  appId: SpaceAppId = DEFAULT_SPACE_APP_ID,
  chunkRefs?: string[]
) => {
  // The binary path is now an emergency fallback. We forward the chunkRefs as
  // a JSON-encoded header for compatibility, but new code paths should prefer
  // the JSON body via putLibraryDb so there's no size cap to worry about.
  const chunkRefsHeader = Array.isArray(chunkRefs) && chunkRefs.length > 0
    ? JSON.stringify(chunkRefs)
    : undefined;
  const res = await fetch(resolveUrl("/library/db"), {
    method: "PUT",
    headers: {
      "Content-Type": "application/octet-stream",
      [SPACE_APP_HEADER]: appId,
      ...clientIdentityHeaders(),
      "x-library-version": String(version),
      "x-library-snapshot-id": snapshotId,
      "x-library-chunk-size": String(chunkSize),
      "x-library-force": String(Boolean(force)),
      ...(keyProbe ? { "x-library-key-probe": keyProbe } : {}),
      ...(stateHash ? { "x-library-state-hash": stateHash } : {}),
      ...(lastOpId ? { "x-library-last-op-id": lastOpId } : {}),
      ...(chunkRefsHeader ? { "x-library-chunk-refs": chunkRefsHeader } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: toBinaryBody(payload),
  });

  if (!res.ok) throw await apiErrorFromResponse(res);

  return res.json() as Promise<{ version: number; stateHash: string | null; lastOpId: string | null }>;
};

/** Another app's library, re-encrypted under the new key by the rotating device (PRIV-KEY-06). */
export type RotationLibraryCopy = NonNullable<sdk.RotateLibraryKeyData["body"]["otherLibraries"]>[number];

/** The media reseal run a rotation switches to (STOR-RESEAL-04); `switchNow` cancels other devices' uploads (STOR-RESEAL-10). */
export type RotationMediaReseal = NonNullable<sdk.RotateLibraryKeyData["body"]["mediaReseal"]>;

/**
 * PRIV-KEY-13: the rotating device's own library, as a snapshot under the new key (chunks uploaded, a manifest naming
 * them) with the storage format and op stream it is written in; the server refuses a whole blob and a downgrade.
 */
export type RotationOwnLibrary = Pick<
  sdk.RotateLibraryKeyData["body"],
  "manifestBase64" | "snapshotId" | "chunkSize" | "chunkRefs" | "chunkRefsSource" | "storageFormatVersion" | "opStreamVersion"
>;

/**
 * PRIV-KEY-06: rotates the key. `otherLibraries` carries every other app's library re-encrypted under the new key; an
 * app with a library and no copy is refused (409 `library_not_reencrypted`), never emptied. `mediaReseal` names the run
 * whose copies replace the media sealed with the old key, in the same step. `appId`: the app `library` belongs to.
 */
export const rotateLibraryKey = (
  token: string,
  library: RotationOwnLibrary,
  keyProbe: string,
  /** Undefined when `mediaReseal` names a run this session re-authenticated when it opened it (ACCT-KEYCHG-03). */
  password: string | undefined,
  twoFactorCode?: string,
  otherLibraries: RotationLibraryCopy[] = [],
  mediaReseal?: RotationMediaReseal,
  appId: SpaceAppId = DEFAULT_SPACE_APP_ID
): Promise<{ version: number }> =>
  unwrap(
    sdk.rotateLibraryKey({
      ...scoped(token, appId),
      body: {
        manifestBase64: library.manifestBase64,
        snapshotId: library.snapshotId,
        chunkSize: library.chunkSize,
        chunkRefs: library.chunkRefs,
        chunkRefsSource: library.chunkRefsSource,
        storageFormatVersion: library.storageFormatVersion,
        opStreamVersion: library.opStreamVersion,
        keyProbe,
        password,
        twoFactorCode,
        otherLibraries,
        ...(mediaReseal ? { mediaReseal } : {}),
      },
    })
  );

/**
 * ACCT-KEYCHG-04: whether a rotation would be refused because the account stores media sealed with the key (409
 * `rotation_needs_media_reseal`). The apps offer a key change only when it is false (see `@space/shared/keyChange`).
 */
export const getKeyRotationReadiness = (token: string): Promise<{ needsMediaReseal: boolean }> =>
  unwrap(sdk.getLibraryKeyRotationReadiness(scoped(token)));

export const resetLibrary = (token: string, password: string, twoFactorCode?: string): Promise<{ ok: boolean }> =>
  unwrap(sdk.resetLibrary({ ...scoped(token), body: { password, twoFactorCode } }));

export const reauthSession = (
  token: string,
  password: string,
  twoFactorCode?: string
): Promise<{ ok: boolean; method?: "email" | "totp" }> =>
  unwrap(sdk.reauthSession({ ...scoped(token), body: { password, twoFactorCode } }));

export const createStorageTunnelSession = (
  token: string,
  objectKey?: string,
  options?: {
    purpose?: StorageTunnelPurpose;
    /** The profile this playback is for, over `getProfileId` (STOR-BW-11). */
    profileId?: string | null;
  }
) =>
  getStorageTunnelClient().createSession(token, objectKey, options) as Promise<StorageTunnelSession>;

export const sendStorageTunnelFrame = (
  token: string,
  sessionId: string,
  frame: StorageTunnelFrame
) =>
  getStorageTunnelClient().sendFrame(token, sessionId, frame);

export const uploadStorageObjectViaTunnel = (
  token: string,
  objectKey: string,
  payload: Uint8Array | TunnelUploadSource,
  options?: {
    objectNamespace?: string;
    contentType?: string;
    chunkSize?: number;
    clientType?: string;
    clientVersion?: string;
    uploadId?: string;
    checksumFn?: (chunk: Uint8Array, seq: number) => string | Promise<string>;
    /** Per-media silo (#145): store under media/<placementId>/ on the placement's silo. */
    placementId?: string;
    /** How the object counts toward the allowance (STOR-USE-02). */
    counting?: StorageObjectCounting;
    /** A re-sealed copy (STOR-RESEAL-03): uploaded over a `reseal` session with its run and old key. */
    reseal?: StorageResealCopy;
  }
) => getStorageTunnelClient().uploadObject(token, objectKey, payload, options);

/** One reused upload session for many objects of one media placement (STOR-REUSE-01). */
export const openStorageUploadSession = (token: string, session: { placementId: string; clientType?: string; clientVersion?: string }) =>
  getStorageTunnelClient().createUploadSession(token, session);

export const downloadStorageObjectViaTunnel = (
  token: string,
  objectKey: string,
  options?: {
    clientType?: string;
    clientVersion?: string;
    downloadId?: string;
    /** `export` for offline downloads / exports (allowed when the subscription is unpaid). */
    purpose?: StorageTunnelPurpose;
    /** The profile this playback is for, over `getProfileId` (STOR-BW-11). */
    profileId?: string | null;
  }
) => getStorageTunnelClient().downloadObject(token, objectKey, options);

/** One reused download session for many objects of one media (STOR-REUSE-02); `objectKey` names the media. */
export const openStorageDownloadSession = (
  token: string,
  session: { objectKey: string; purpose?: StorageTunnelPurpose; profileId?: string | null; clientType?: string; clientVersion?: string }
): StorageDownloadSession => getStorageTunnelClient().createDownloadSession(token, session);

/** A media reseal run's progress (STOR-RESEAL-02): totals, done, kept, and one page of the objects still waiting. */
export type MediaResealProgress = sdk.GetMediaResealRunResponses[200];
/** One page of a run's copies and kept objects (STOR-RESEAL-01/05). */
export type MediaResealCopies = sdk.ListMediaResealCopiesResponses[200];

/**
 * Opens the account's media reseal run, or resumes the open one (STOR-RESEAL-02), after the password and code are
 * checked; the run is bound to this session, so the switch that ends it asks nothing again (ACCT-KEYCHG-03).
 * `restart` abandons a run left open by an earlier key change, whose key this device no longer holds.
 */
export const openMediaResealRun = (token: string, body: sdk.OpenMediaResealRunData["body"]) =>
  unwrap(sdk.openMediaResealRun({ ...scoped(token), body }));

export const getMediaResealRun = (token: string, runId: string, page: { after?: string | null; limit?: number } = {}): Promise<MediaResealProgress> =>
  unwrap(
    sdk.getMediaResealRun({
      ...scoped(token),
      path: { id: runId },
      query: { ...(page.after ? { after: page.after } : {}), ...(page.limit ? { limit: page.limit } : {}) },
    })
  );

export const listMediaResealCopies = (token: string, runId: string, page: { after?: string | null; limit?: number } = {}): Promise<MediaResealCopies> =>
  unwrap(
    sdk.listMediaResealCopies({
      ...scoped(token),
      path: { id: runId },
      query: { ...(page.after ? { after: page.after } : {}), ...(page.limit ? { limit: page.limit } : {}) },
    })
  );

/** Marks objects the old key cannot open as kept (STOR-RESEAL-05); at most 500 keys per call. */
export const markMediaResealKept = (token: string, runId: string, keys: string[]): Promise<{ kept: number }> =>
  unwrap(sdk.markMediaResealKept({ ...scoped(token), path: { id: runId }, body: { keys } }));

/** Stops the key change: the run's copies are deleted, the library stays as it was (STOR-RESEAL-07). */
export const abandonMediaResealRun = (token: string, runId: string): Promise<{ abandoned: boolean; purgeQueued: number }> =>
  unwrap(sdk.abandonMediaResealRun({ ...scoped(token), path: { id: runId } }));

/**
 * Per-media silo placement (#145): the silo serving `media/<placementId>/…`
 * keys (cached 60 s). Throws `StorageMediaPlacementError` — 404
 * `placement_not_found` / 503 `placement_silo_unavailable`.
 */
export const resolveMediaPlacement = (token: string, placementId: string) =>
  getStorageTunnelClient().resolveMediaPlacement(token, placementId);

/** The storage placement policy: which silo shards exist and which are active (`GET /storage/placement`). */
export const getStoragePlacementPolicy = (token: string) => unwrap(sdk.getStoragePlacement(scoped(token)));

/**
 * Push registration (`POST /push/register`). `baseUrl` is the API origin the device's session belongs to,
 * passed per call as the push handler's caller supplies it.
 */
export const registerPushDevice = (
  baseUrl: string,
  token: string,
  device: { deviceId: string; platform: "ios" | "android"; token: string }
) => unwrap(sdk.registerPushDevice({ client: createSpaceClient({ baseUrl, token }), body: device }));

/** Removes the device's push registration (`DELETE /push/unregister`). */
export const unregisterPushDevice = (baseUrl: string, token: string, deviceId: string) =>
  unwrap(sdk.unregisterPushDevice({ client: createSpaceClient({ baseUrl, token }), body: { deviceId } }));

export const listStorageObjects = (token: string): Promise<{ keys: string[] }> =>
  unwrap(sdk.listStorageObjects(scoped(token)));

/**
 * The pieces the app stored, as the server's records have them; `updatedAt` is the last upload, `countedBytes` what the
 * piece counts for in the account's used storage (STOR-USE-01; missing from a server older than this field).
 */
export const listStorageObjectsByApp = (
  token: string,
  appId?: SpaceAppId
): Promise<{ objects: Array<{ key: string; updatedAt: string | null; countedBytes?: number }> }> =>
  unwrap(sdk.listStorageObjectsByApp(scoped(token, appId)));

/** The API frees the sizes it recorded for these keys (STOR-QUOTA-06); a client never says how many bytes it frees. */
export const deleteStorageObjects = (token: string, keys: string[]): Promise<{ deleted: number }> =>
  unwrap(sdk.deleteStorageObjects({ ...scoped(token), body: { keys } }));

/**
 * Account deletion (#145, ACCT-DEL-03). `confirm` MUST be the literal "DELETE"; the API re-checks the password (and the
 * 2FA code when enabled). Immediate (`deletion_scheduled`, every session revoked), except on a paid yearly plan past its
 * 14-day guarantee: there the default `mode: "end_of_period"` books the deletion for `deleteAt`, the end of the paid
 * year, and the account keeps working until then; `mode: "now"` deletes at once with no refund.
 */
export type DeleteAccountInput = {
  password: string;
  confirm: "DELETE";
  twoFactorCode?: string;
  mode?: "end_of_period" | "now";
};

export type DeleteAccountResult = { status: "deletion_scheduled" } | { status: "deletion_scheduled_for_period_end"; deleteAt: string };

/**
 * ACCT-DEL-03: `periodEndDeleteAt` is the end of the paid year a delete request would be booked for (null: deleting is
 * immediate); `scheduledFor` the date of a deletion already booked.
 */
export const getDeletionOptions = (token: string): Promise<{ periodEndDeleteAt: string | null; scheduledFor: string | null }> =>
  unwrap(sdk.getDeletionOptions(scoped(token)));

/** ACCT-DEL-03: cancels a deletion booked for the end of the paid year; answers the account. */
export const cancelScheduledDeletion = (token: string): Promise<{ user: User }> =>
  unwrap(sdk.cancelScheduledDeletion(scoped(token)));

export const deleteAccount = (token: string, input: DeleteAccountInput): Promise<DeleteAccountResult> =>
  unwrap(
    sdk.deleteAccount({
      ...scoped(token),
      body: {
        password: input.password,
        confirm: input.confirm,
        ...(input.twoFactorCode ? { twoFactorCode: input.twoFactorCode } : {}),
        ...(input.mode ? { mode: input.mode } : {}),
      },
    })
  );

export type SystemContractApp = {
  supported: boolean;
  releaseStage: "ga" | "preview" | "planned";
  minClientVersion: string | null;
  dbSchemaGeneration: number;
  libraryProtocolVersion: number;
  migrationRequired: boolean;
  migrationReason: string | null;
};

export type SystemContract = {
  apiVersion: string;
  generatedAt: string;
  libraryProtocolVersion: number;
  features: {
    appScopedLibrarySync: boolean;
    storageTunnelV2: boolean;
    explicitBootstrapOnly: boolean;
  };
  apps: Record<SpaceAppId, SystemContractApp>;
};

export const getSystemContract = (): Promise<SystemContract> =>
  unwrap(sdk.getSystemContract(scoped()));

/** REL-UPD-09: the version everyone can install from this platform's official store; null when not known. */
export const getLatestStoreVersion = (
  app: SpaceAppId,
  platform: "ios" | "tvos" | "android" | "android-tv"
): Promise<{ version: string | null }> => unwrap(sdk.getLatestStoreVersion({ ...scoped(null, app), query: { app, platform } }));

export const getSystemContractIssue = (
  contract: SystemContract | null | undefined,
  appId: SpaceAppId
): string | null => {
  const app = contract?.apps?.[appId];
  if (!app) return null;
  if (!app.supported) return app.migrationReason ?? "unsupported_app";
  if (app.migrationRequired) return app.migrationReason ?? "migration_required";
  return null;
};

export type User = {
  id: string;
  email: string;
  isAdmin: boolean;
  emailVerified: boolean;
  plan: string;
  storageLimitGb: number;
  /** ACCT-REF-02: storage added by paying referred friends, on top of `storageLimitGb`. Absent on older APIs. */
  referralBonusGb?: number;
  storageUsedGb: number;
  storageAddonCount: number;
  twoFactorEnabled: boolean;
  twoFactorMethod: TwoFactorMethod | null;
  /** ACCT-AUTH-04: false for an account without a password; its re-checks ask a code instead. Absent on older APIs. */
  hasPassword?: boolean;
  preferences: UserPreferences;
  displayName: string | null;
  /** Paid/unpaid/free state computed by the API (#145). Absent on pre-#145 API builds. */
  access?: AccountAccess;
  uiLanguage?: AccountLanguage;
  /** ACCT-NEWS-01: the user chose to receive SpaceFleet News. Absent on API builds before it. */
  newsOptIn?: boolean;
  /** End of the current paid period (ISO 8601); null on the free plan. */
  paidUntil?: string | null;
  billingPeriod?: BillingPeriod | null;
  /** ACCT-DEL-03: the end of the paid year at which the account will be deleted; null when no deletion is booked. */
  deletionScheduledFor?: string | null;
  /** ACCT-PLAN-13: why every upload is refused; set by `getMe` only, absent on a user from another answer. */
  uploadBlock?: "guarantee_withdrawal_pending" | null;
};

export type Session = {
  id: string;
  userAgent?: string | null;
  clientType?: string | null;
  createdAt?: string;
  lastSeen?: string;
  current?: boolean;
  /** "desktop" | "tv" | "kodi" | "jellyfin" | "mobile" for devices added by pairing; null for older sessions. */
  deviceType?: string | null;
  /** Name the device gave itself when it was paired (ACCT-DEV-01). */
  deviceName?: string | null;
};

export type UserPreferences = {
  securityAlerts: boolean;
  deviceApprovals: boolean;
  onboardingComplete: boolean;
  billingPeriod?: "annual" | "monthly";
  /** Account language (emails, ACCT-EMAIL-01), mirrored to `users.ui_language` so server emails match the UI (#145). */
  uiLanguage?: AccountLanguage;
};

export type TwoFactorMethod = "email" | "totp";

/** WAIT-FOUND-04: the account's founder status; on a verified account the API first claims a matching waitlist place. */
export const getFounderStatus = (token: string): Promise<FounderStatusResponse> =>
  apiRequest<FounderStatusResponse>(FOUNDER_STATUS_PATH, { token });

/** WAIT-FOUND-04: the one-time founder notice was shown; the API never flags it again on any device. */
export const markFounderNoticeSeen = (token: string): Promise<{ ok: true }> =>
  apiRequest<{ ok: true }>(FOUNDER_NOTICE_SEEN_PATH, { method: "POST", token });

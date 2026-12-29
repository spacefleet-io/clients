import { hostname } from "node:os";
import {
  ApiError,
  completeProviderSignIn,
  confirmPasswordReset,
  getFounderStatus,
  getMe,
  listSignInProviders,
  login,
  markFounderNoticeSeen,
  requestPasswordReset,
  resendVerification,
  signup,
  startProviderSignIn,
  updateSettings,
  verifyEmail,
  type SignInProvider,
} from "@space/shared/api";
import { accountLanguageOf } from "@space/shared/accountLanguage";
import type { SpaceAppId } from "@space/shared/appScope";
import { isAccountLanguage, type AccountLanguage } from "@space/shared/i18n";
import { providerReturnAddress, type ProviderReturn } from "@space/shared/providerSignIn";
import { classifySignInError, retryAfterMinutes, signInErrorDetails, type SignInFailure } from "@space/shared/signInError";
import { classifyResendVerificationError, classifySignUpError, classifyVerifyEmailError } from "@space/shared/signUp";
import type {
  AccountUser,
  PairedSignIn,
  ProviderCompleteResult,
  ProviderStartResult,
  ResendVerificationResult,
  SignInResult,
  SignUpResult,
  VerifyEmailResult,
} from "../account";
import { isAllowedExternalUrl } from "../externalUrl";
import { createDesktopPairingClient, pairingRefusalOf, resolveDeviceName, type DesktopPairingClientDeps } from "../pairing/main";
import { pairingModeOf, type PairedKeyCheck, type PairingHandOver, type PairingMode, type PairingPollResult, type PairingStartResult } from "../pairing/types";
import { createPasswordResetActions } from "../passwordReset";
import type { LibraryKeys } from "./libraryKeys";
import { completeKeyPairing, completePairedSignIn } from "./pairedSignIn";

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

const SIGN_IN_PROVIDERS: Record<SignInProvider, true> = { google: true, apple: true, microsoft: true };
/** Completion failures that leave the code usable: the second step, a wrong code, too many attempts, no answer. */
const PROVIDER_RETRYABLE: Partial<Record<SignInFailure, true>> = {
  twoFactorRequired: true,
  twoFactorInvalid: true,
  rateLimited: true,
  timeout: true,
  unreachable: true,
  notApi: true,
  serverError: true,
};

/** The app's own channel names for the account calls; an app passes its whole channel table. */
export type SignInChannels = Record<
  | "signIn"
  | "signUp"
  | "verifyEmail"
  | "resendVerification"
  | "passwordResetRequest"
  | "passwordResetConfirm"
  | "providerList"
  | "providerStart"
  | "providerTakeReturn"
  | "providerComplete"
  | "pairingStart"
  | "pairingPoll"
  | "pairingCancel"
  | "getAccountLanguage"
  | "saveAccountLanguage"
  | "getNewsOptIn"
  | "saveNewsOptIn"
  | "getFounderStatus"
  | "markFounderNoticeSeen",
  string
>;

/** Electron's `ipcMain`, as far as the shared registrations use it. */
export type IpcHandler = { handle(channel: string, listener: (event: unknown, ...args: any[]) => unknown): void };

export type SignInIpcDeps = {
  /** The asking app: the approving phone names it. */
  appId: SpaceAppId;
  /** `<scheme>://auth/provider` brings a Google, Apple or Microsoft sign-in back from the browser. */
  returnScheme: string;
  apiBaseUrl: string;
  platform: DesktopPairingClientDeps["platform"];
  language: () => AccountLanguage;
  token: () => string | null;
  user: () => AccountUser | null;
  /** Another account signs in: the previous one's queued saves go out, then its local data goes. */
  forgetPreviousAccount: () => Promise<void>;
  /** Keeps the session and starts what runs for a signed-in account. */
  signIn: (user: AccountUser, token: string) => Promise<void>;
  keys: Pick<LibraryKeys, "verify" | "check">;
  /** Keeps a checked key on this computer. */
  keepKey: (key: string) => Promise<void>;
  /** The provider's return the app's link handler put aside for the window. */
  takeProviderReturn: () => ProviderReturn | null;
  /** Watches for a return dropped by a second process, on systems where a link starts one. */
  armProviderReturn?: () => void;
  openExternal: (url: string) => Promise<void>;
  log: (line: string) => void;
  fail: (line: string) => void;
};

/**
 * The account calls of a desktop app whose sign-in runs in its main process: password, sign-up, provider, phone, and
 * the account's own language, News box and founder notice. The session token never reaches the window. Returns how a
 * hand-over from another app is finished, for an app that also signs in from its sister app (ACCT-PAIR-07).
 */
export const registerSignInIpc = (
  ipc: IpcHandler,
  channels: SignInChannels,
  deps: SignInIpcDeps,
): { finishPairedSignIn: (handOver: PairingHandOver) => Promise<PairedKeyCheck> } => {
  const { log, fail } = deps;
  // A session the API just handed over (sign-in or a verified new account): another account's local data goes first.
  const acceptSession = async (session: { token: string; user: AccountUser }): Promise<AccountUser> => {
    const user = { id: session.user.id, email: session.user.email };
    const previous = deps.user();
    if (previous && previous.id !== user.id) await deps.forgetPreviousAccount();
    await deps.signIn(user, session.token);
    return user;
  };
  ipc.handle(channels.signIn, async (_event: unknown, input: { email: string; password: string; twoFactorCode?: string }): Promise<SignInResult> => {
    const email = input.email.trim();
    try {
      const session = await login(email, input.password, input.twoFactorCode?.trim() || undefined, undefined, {
        deviceType: "desktop",
        deviceName: resolveDeviceName(hostname(), deps.platform),
      });
      const user = await acceptSession(session);
      log(`[auth] signed in as user ${session.user.id}`);
      return { ok: true, user };
    } catch (error) {
      const failure = classifySignInError(error);
      log(`[auth] sign-in failed: ${failure} ${JSON.stringify(signInErrorDetails(error))}`);
      return { ok: false, failure, retryAfterMinutes: retryAfterMinutes(error) };
    }
  });
  // ACCT-AUTH-10: a desktop app creates accounts. The account takes this computer's language, so its first email reads
  // in it (ACCT-EMAIL-01); the News box goes with it (ACCT-NEWS-01). The API emails a code (ACCT-AUTH-01).
  ipc.handle(channels.signUp, async (_event: unknown, input: { email: string; password: string; newsOptIn: boolean }): Promise<SignUpResult> => {
    const email = input.email.trim();
    try {
      await signup(email, input.password, deps.language(), input.newsOptIn === true);
      log(`[auth] sign-up sent: code emailed ${JSON.stringify({ language: deps.language(), newsOptIn: input.newsOptIn === true })}`);
      return { ok: true };
    } catch (error) {
      const failure = classifySignUpError(error);
      log(`[auth] sign-up failed: ${failure} ${JSON.stringify(signInErrorDetails(error))}`);
      return { ok: false, failure, retryAfterMinutes: retryAfterMinutes(error) };
    }
  });
  // The emailed code: accepted, the API answers with a session and this computer is signed in, then setup asks for the
  // library key like after any first sign-in.
  ipc.handle(channels.verifyEmail, async (_event: unknown, input: { email: string; code: string }): Promise<VerifyEmailResult> => {
    try {
      const session = await verifyEmail(input.email.trim(), input.code.trim());
      const user = await acceptSession(session);
      log(`[auth] email verified, signed in as new user ${session.user.id}`);
      return { ok: true, user };
    } catch (error) {
      const failure = classifyVerifyEmailError(error);
      log(`[auth] email verification failed: ${failure} ${JSON.stringify(signInErrorDetails(error))}`);
      return { ok: false, failure, retryAfterMinutes: retryAfterMinutes(error) };
    }
  });
  ipc.handle(channels.resendVerification, async (_event: unknown, email: string): Promise<ResendVerificationResult> => {
    try {
      await resendVerification(String(email).trim());
      log("[auth] verification code sent again");
      return { ok: true };
    } catch (error) {
      const failure = classifyResendVerificationError(error);
      log(`[auth] verification code resend failed: ${failure} ${JSON.stringify(signInErrorDetails(error))}`);
      return { ok: false, failure, retryAfterMinutes: retryAfterMinutes(error) };
    }
  });
  // ACCT-AUTH-05: "Forgot password?" — the reset calls, run here.
  const passwordReset = createPasswordResetActions({ requestPasswordReset, confirmPasswordReset }, log);
  ipc.handle(channels.passwordResetRequest, async (_event: unknown, email: string) => {
    const result = await passwordReset.request(String(email));
    if (result.ok) log("[auth] password reset code requested");
    return result;
  });
  ipc.handle(channels.passwordResetConfirm, async (_event: unknown, input: { email: string; code: string; newPassword: string }) => {
    const result = await passwordReset.confirm({ email: String(input.email), code: String(input.code), newPassword: String(input.newPassword) });
    if (result.ok) log("[auth] password reset with the emailed code");
    return result;
  });
  // ACCT-SIGNIN-05: the Google, Apple and Microsoft rows. The window keeps the secret; main asks the API, opens the
  // provider in the system browser (`<scheme>://auth/provider` brings it back) and keeps the session it trades for.
  ipc.handle(channels.providerList, async (): Promise<SignInProvider[]> => {
    try {
      const { providers } = await listSignInProviders();
      log(`[provider-sign-in] providers listed: ${JSON.stringify(providers)}`);
      return providers.filter((provider) => Object.hasOwn(SIGN_IN_PROVIDERS, provider));
    } catch (error) {
      // No list, no rows: the email form still works.
      log(`[provider-sign-in] could not list providers ${JSON.stringify(signInErrorDetails(error))}`);
      return [];
    }
  });
  ipc.handle(channels.providerStart, async (_event: unknown, provider: unknown, clientChallenge: unknown): Promise<ProviderStartResult> => {
    if (typeof provider !== "string" || !Object.hasOwn(SIGN_IN_PROVIDERS, provider) || typeof clientChallenge !== "string") {
      log("[provider-sign-in] start refused: malformed request from the window");
      return { ok: false, failure: "unknown", retryAfterMinutes: 0 };
    }
    try {
      const { url } = await startProviderSignIn(provider as SignInProvider, {
        returnTo: providerReturnAddress(deps.returnScheme),
        surface: "desktop",
        clientChallenge,
        uiLanguage: deps.language(),
      });
      // A dev stack's API (loopback http) sends the sign-in stand-in's loopback page (REL-ENV-39).
      if (!isAllowedExternalUrl(url, deps.apiBaseUrl)) {
        log(`[provider-sign-in] start refused: the API answered a non-https address (${provider})`);
        return { ok: false, failure: "unknown", retryAfterMinutes: 0 };
      }
      deps.armProviderReturn?.();
      await deps.openExternal(url);
      log(`[provider-sign-in] ${provider} opened in the system browser`);
      return { ok: true };
    } catch (error) {
      const failure = classifySignInError(error);
      log(`[provider-sign-in] start failed (${provider}): ${failure} ${JSON.stringify(signInErrorDetails(error))}`);
      return { ok: false, failure, retryAfterMinutes: retryAfterMinutes(error) };
    }
  });
  ipc.handle(channels.providerTakeReturn, (): ProviderReturn | null => {
    const outcome = deps.takeProviderReturn();
    log(`[provider-sign-in] sign-in screen pulled the return: ${outcome === null ? "none" : "code" in outcome ? "code" : outcome.error}`);
    return outcome;
  });
  ipc.handle(
    channels.providerComplete,
    async (_event: unknown, input: { code: string; verifier: string; twoFactorCode?: string; resendTwoFactor?: boolean }): Promise<ProviderCompleteResult> => {
      try {
        const session = await completeProviderSignIn(
          String(input.code),
          String(input.verifier),
          input.twoFactorCode?.trim() || undefined,
          input.resendTwoFactor === true ? true : undefined,
          { deviceType: "desktop", deviceName: resolveDeviceName(hostname(), deps.platform) }
        );
        const user = await acceptSession(session);
        log(`[provider-sign-in] signed in as user ${session.user.id}`);
        return { ok: true, user };
      } catch (error) {
        const apiCode = error instanceof ApiError ? error.payload?.error : undefined;
        log(`[provider-sign-in] completion failed ${JSON.stringify(signInErrorDetails(error))}`);
        if (apiCode === "invalid_code" || apiCode === "account_deletion_pending") return { ok: false, error: apiCode };
        const failure = classifySignInError(error);
        if (!PROVIDER_RETRYABLE[failure]) return { ok: false, error: "provider_failed" };
        const method = error instanceof ApiError && error.payload?.method === "totp" ? "totp" : "email";
        return { ok: false, failure, ...(failure === "twoFactorRequired" ? { method } : {}), retryAfterMinutes: retryAfterMinutes(error) };
      }
    }
  );
  // ACCT-PAIR-01/05: "Sign in with your phone". The approving phone names the asking app: "Parrot on Linux (<host>)
  // wants to sign in". Token and key stay here; the window only learns the key check. The key step's "Get the key from
  // another device" uses the same client in key mode, with this computer's session.
  const signInPairing = createDesktopPairingClient({
    getApiBaseUrl: () => deps.apiBaseUrl,
    appId: deps.appId,
    platform: deps.platform,
    log: (message, extra) => log(`[pairing] ${message} ${JSON.stringify(extra ?? {})}`),
    sessionToken: () => deps.token(),
  });
  let pairingMode: PairingMode = "sign_in";
  const finishPairedSignIn = (handOver: PairingHandOver) =>
    completePairedSignIn(
      {
        previousUserId: () => deps.user()?.id ?? null,
        forgetPreviousAccount: deps.forgetPreviousAccount,
        verifyKey: deps.keys.verify,
        signIn: deps.signIn,
        storeKey: deps.keepKey,
        log,
      },
      handOver,
    );
  ipc.handle(channels.pairingStart, async (_event: unknown, options: unknown): Promise<PairingStartResult> => {
    pairingMode = pairingModeOf(options);
    try {
      return { ok: true, ...(await signInPairing.start({ mode: pairingMode })) };
    } catch (error) {
      fail(`[pairing] could not get a sign-in code: ${errorText(error)}`);
      return { ok: false, ...pairingRefusalOf(error) };
    }
  });
  ipc.handle(channels.pairingPoll, async (_event: unknown, requestId: unknown): Promise<PairingPollResult<PairedSignIn>> => {
    if (typeof requestId !== "string" || !requestId) return { ok: false, error: "failed" };
    try {
      const poll = await signInPairing.poll(requestId);
      if (poll.status !== "approved") return { ok: true, ...poll };
      // The client keeps the approved answer, so a failed check (network) is retried by the window's next poll.
      const check =
        pairingMode === "key"
          ? await completeKeyPairing(deps.keys.check, poll, log)
          : await finishPairedSignIn(poll);
      return { ok: true, status: "approved", check };
    } catch (error) {
      fail(`[pairing] sign-in poll failed: ${errorText(error)}`);
      return { ok: false, ...pairingRefusalOf(error) };
    }
  });
  ipc.handle(channels.pairingCancel, () => signInPairing.cancel());
  // UX-I18N-07: the account's one language, read right after a sign-in and saved when the user picks one while signed in.
  ipc.handle(channels.getAccountLanguage, async () => {
    const token = deps.token();
    if (!token) return { ok: false };
    try {
      return { ok: true, language: accountLanguageOf((await getMe(token)).user) };
    } catch (error) {
      fail(`account_language.read_failed ${JSON.stringify({ error: errorText(error) })}`);
      return { ok: false };
    }
  });
  ipc.handle(channels.saveAccountLanguage, async (_event: unknown, value: unknown) => {
    const token = deps.token();
    const language = typeof value === "string" ? value : null;
    if (!token || !isAccountLanguage(language)) return false;
    try {
      await updateSettings(token, { preferences: { uiLanguage: language } });
      log(`account_language.saved ${JSON.stringify({ language })}`);
      return true;
    } catch (error) {
      fail(`account_language.save_failed ${JSON.stringify({ language, error: errorText(error) })}`);
      return false;
    }
  });
  // ACCT-NEWS-01: the account's News opt-in, read when the settings page opens and saved by its switch.
  ipc.handle(channels.getNewsOptIn, async () => {
    const token = deps.token();
    if (!token) return { ok: false };
    try {
      return { ok: true, newsOptIn: (await getMe(token)).user.newsOptIn === true };
    } catch (error) {
      fail(`news_opt_in.read_failed ${JSON.stringify({ error: errorText(error) })}`);
      return { ok: false };
    }
  });
  ipc.handle(channels.saveNewsOptIn, async (_event: unknown, value: unknown) => {
    const token = deps.token();
    if (!token || typeof value !== "boolean") return { ok: false };
    try {
      const { user } = await updateSettings(token, { newsOptIn: value });
      log(`news_opt_in.saved ${JSON.stringify({ newsOptIn: user.newsOptIn === true })}`);
      return { ok: true, newsOptIn: user.newsOptIn === true };
    } catch (error) {
      fail(`news_opt_in.save_failed ${JSON.stringify({ newsOptIn: value, error: errorText(error) })}`);
      return { ok: false };
    }
  });
  // WAIT-FOUND-04: the founder status and its one-time notice, asked with the token that never leaves main.
  ipc.handle(channels.getFounderStatus, async () => {
    const token = deps.token();
    if (!token) return { ok: false };
    try {
      const status = await getFounderStatus(token);
      log(`founder.status ${JSON.stringify(status)}`);
      return { ok: true, status };
    } catch (error) {
      fail(`founder.status_failed ${JSON.stringify({ error: errorText(error) })}`);
      return { ok: false };
    }
  });
  ipc.handle(channels.markFounderNoticeSeen, async () => {
    const token = deps.token();
    if (!token) return false;
    try {
      await markFounderNoticeSeen(token);
      log("founder.notice_seen");
      return true;
    } catch (error) {
      fail(`founder.notice_seen_failed ${JSON.stringify({ error: errorText(error) })}`);
      return false;
    }
  });
  return { finishPairedSignIn };
};

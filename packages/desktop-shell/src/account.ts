/**
 * What a desktop app's main process answers its window about the account: sign-in, sign-up, provider sign-in, phone
 * sign-in and the first library key. Shared by the apps whose sign-in runs in main (`@space/desktop-shell/account-main`):
 * the session token never reaches the window.
 */
import type { KeyStepMetaErrorClass } from "@space/shared/keyStepMetaRead";
import type { ProviderReturnBridge, ProviderSignInErrorCode } from "@space/shared/providerSignIn";
import type { SignInProvider } from "@space/shared/api";
import type { SignInFailure } from "@space/shared/signInError";
import type { ResendVerificationFailure, SignUpFailure, VerifyEmailFailure } from "@space/shared/signUp";
import type { PairedKeyCheck } from "./pairing/types";

export type AccountUser = { id: string; email: string };

export type SignInResult =
  | { ok: true; user: AccountUser }
  /** `retryAfterMinutes`: when to try again after too many attempts (`rateLimited`, ACCT-AUTH-11). */
  | { ok: false; failure: SignInFailure; retryAfterMinutes: number };

/** ACCT-AUTH-10: creating an account here. Success sends the verification code by email; the window then asks for it. */
export type SignUpResult = { ok: true } | { ok: false; failure: SignUpFailure; retryAfterMinutes: number };
/** The emailed code accepted signs this computer in, like a sign-in. */
export type VerifyEmailResult =
  | { ok: true; user: AccountUser }
  | { ok: false; failure: VerifyEmailFailure; retryAfterMinutes: number };
export type ResendVerificationResult =
  | { ok: true }
  | { ok: false; failure: ResendVerificationFailure; retryAfterMinutes: number };

/** ACCT-SIGNIN-05: a Google, Apple or Microsoft sign-in opened in the system browser, or why it did not start. */
export type ProviderStartResult = { ok: true } | { ok: false; failure: SignInFailure; retryAfterMinutes: number };
/**
 * The returned code traded for a session. `error`: the code is spent (`invalid_code`, `account_deletion_pending`, or
 * `provider_failed` for anything unexpected); `failure`: the sign-in can go on (the second step, a wrong code, too
 * many attempts, no network), with the same code.
 */
export type ProviderCompleteResult =
  | { ok: true; user: AccountUser }
  | { ok: false; error: ProviderSignInErrorCode }
  | { ok: false; failure: SignInFailure; method?: "email" | "totp"; retryAfterMinutes: number };
/**
 * ACCT-SIGNIN-05: the provider rows. Main talks to the API and keeps the session; the window keeps the secret whose
 * hash started the sign-in and pulls the outcome the `<scheme>://auth/provider` link brought back (`takeReturn`).
 */
export type ProviderSignInBridge = ProviderReturnBridge & {
  /** The providers that are on, in row order; empty (no rows) when none is, or the API did not answer. */
  list(): Promise<SignInProvider[]>;
  start(provider: SignInProvider, clientChallenge: string): Promise<ProviderStartResult>;
  complete(input: { code: string; verifier: string; twoFactorCode?: string; resendTwoFactor?: boolean }): Promise<ProviderCompleteResult>;
};

/** What an approved phone sign-in tells the window: main keeps the token and the key, the window only learns the check. */
export type PairedSignIn = { check: PairedKeyCheck };

/**
 * UX-KEY-01: a new key comes with its 12 words, which the user saves; `keyBase64` is what every key path uses.
 * UX-KEY-02: "network" means main could not tell whether the account has a key (its meta or library could not be
 * read, or not in time): the step shows Retry, and `errorClass` picks why.
 */
export type CreateKeyResult =
  | { ok: true; keyBase64: string; words: string[] }
  | { ok: false; error: "hasLibrary" }
  | { ok: false; error: "network"; message?: string; errorClass: KeyStepMetaErrorClass };

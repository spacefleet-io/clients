import type { ApiProfile, ProfilesResponse } from "@space/shared/profiles";
import type { ProfileAvatarId } from "@space/shared/profileAvatars";
import type { ProfileFeatures } from "@space/shared/appFeatures";
import type { ClientUiLanguage } from "@space/shared/i18n";
import type { AccountKeyResult } from "../accountKeyCheck";
import type { AccountUser, CreateKeyResult, PairedSignIn, ProviderSignInBridge, ResendVerificationResult, SignInResult, SignUpResult, VerifyEmailResult } from "../account";
import type { LibraryKeyEraseOutcome } from "../libraryKeyErase";
import type { PairingPollResult, PairingStartOptions, PairingStartResult } from "../pairing/types";
import type { DesktopPasswordResetActions } from "../passwordReset";
import type { SiblingSignInActions } from "../sibling/types";

/** What a desktop app's main process and its start screens (sign-in, setup) exchange. The session token never leaves main. */

/**
 * UX-SETUP-06, on a computer: the setup screens, in order. Sign-in is not one of them: it is its own screen before
 * setup (Chris 2026-11-09). "Your profile" (UX-SETUP-10) shows only while the main profile still owes it; otherwise
 * setup skips it and does not count it.
 */
export const DESKTOP_SETUP_STEPS = ["language", "libraryKey", "profile", "startAtLogin", "errorReports"] as const;
export type DesktopSetupStep = (typeof DESKTOP_SETUP_STEPS)[number];

/** The screens of this setup run: "Your profile" only while it is counted (the main profile owes it, or answered it here). */
export const desktopSetupSteps = (withProfile: boolean): readonly DesktopSetupStep[] =>
  withProfile ? DESKTOP_SETUP_STEPS : DESKTOP_SETUP_STEPS.filter((step) => step !== "profile");

/** Setup answers, saved on every Next so a quit resumes at the same screen with the same answers (UX-SETUP-07). */
export type DesktopSetupState = {
  step: DesktopSetupStep;
  done: boolean;
  language: ClientUiLanguage;
  startAtLogin: boolean;
  errorReports: boolean;
};

export type DesktopStartState = {
  setup: DesktopSetupState;
  user: AccountUser | null;
  hasLibraryKey: boolean;
  /** ACCT-DEV-03: this computer holds the library key, so the user's own Sign out first asks whether it was saved. */
  asksKeySavedBeforeSignOut: boolean;
  apiBaseUrl: string;
  isDevBuild: boolean;
  appVersion: string;
};

/**
 * A profile call made by main with the session token (ACCT-PROF-01, ACCT-PROF-02). A refusal keeps the API's `status`
 * and `code` (`profile_limit`, `last_profile`, ...) so the window's shared profile store words it as in Badger;
 * `offline` is a network failure.
 */
export type ProfileCallResult<T> = { ok: true; value: T } | { ok: false; status: number; code: string } | { ok: false; offline: true };
export type ProfileCallAnswer = ProfilesResponse & { profile: ApiProfile };
/** What main does in the library for a profile (`ProfileLibraryMoves`); `list` answers the profiles holding their own rows. */
export type ProfileLibraryMove = "ready" | "wipe" | "promote" | "heal" | "list";
export const isProfileLibraryMove = (value: unknown): value is ProfileLibraryMove =>
  value === "ready" || value === "wipe" || value === "promote" || value === "heal" || value === "list";

/** Main's profile calls: they carry the session token, and the library main holds. */
export type DesktopProfilesBridge = {
  /** The account's profiles (`GET/POST /profiles`, `PATCH/DELETE /profiles/{id}`), asked by main with the token. */
  listProfiles(): Promise<ProfileCallResult<ProfilesResponse>>;
  createProfile(body: { name: string; avatarId?: ProfileAvatarId; features?: ProfileFeatures }): Promise<ProfileCallResult<ProfileCallAnswer>>;
  /** New name and/or avatar (ACCT-PROF-05). */
  updateProfile(id: string, body: { name?: string; avatarId?: ProfileAvatarId; features?: ProfileFeatures }): Promise<ProfileCallResult<ProfileCallAnswer>>;
  deleteProfile(id: string): Promise<ProfileCallResult<ProfilesResponse>>;
  /**
   * The profile whose playlists, Liked songs, tags and fields the library screens show (ACCT-SQUAD-02); null or the
   * main profile reads the library's own rows.
   */
  setViewingProfile(profile: { id: string; isMain: boolean } | null): Promise<void>;
  /** ACCT-PROF-02: a deleted profile's own library rows, moved or wiped by main (`ProfileLibraryMoves`). */
  profileLibraryMove(move: ProfileLibraryMove, profileId: string): Promise<ProfileCallResult<string[]>>;
};

/** The calls the start screens make; an app's own bridge holds them beside its other calls. */
export type DesktopStartBridge = DesktopProfilesBridge & {
  getState(): Promise<DesktopStartState>;
  saveSetup(patch: Partial<DesktopSetupState>): Promise<DesktopStartState>;
  signIn(input: { email: string; password: string; twoFactorCode?: string }): Promise<SignInResult>;
  /**
   * ACCT-AUTH-10: creates an account in this computer's language (its emails, ACCT-EMAIL-01) with the News box as
   * ticked (ACCT-NEWS-01); the API emails a verification code (ACCT-AUTH-01).
   */
  signUp(input: { email: string; password: string; newsOptIn: boolean }): Promise<SignUpResult>;
  /** The emailed code: accepted, this computer is signed in to the new account. */
  verifyEmail(input: { email: string; code: string }): Promise<VerifyEmailResult>;
  resendVerification(email: string): Promise<ResendVerificationResult>;
  /** ACCT-AUTH-05: "Forgot password?" — main mails the code and sets the new password (the shared desktop contract). */
  passwordReset: DesktopPasswordResetActions;
  providerSignIn: ProviderSignInBridge;
  /**
   * UX-I18N-07: the signed-in account's language from a fresh `/auth/me` (`language: null` when the account has none);
   * `ok: false` when the server did not answer. Read once right after a sign-in to reconcile it with this computer's.
   */
  getAccountLanguage(): Promise<{ ok: true; language: ClientUiLanguage | null } | { ok: false }>;
  /** UX-I18N-07: saves the account's one language (`PATCH /account/settings`), for every app and the emails; false when it failed. */
  saveAccountLanguage(language: ClientUiLanguage): Promise<boolean>;
  /** SF_PROFILE_SETUP=off: test harnesses silence "Your profile" and "New in this update" (UX-SETUP-10, UX-UPDATE-01). */
  readonly profileSetupOff?: boolean;
  /**
   * ACCT-PAIR-01/05: "Sign in with your phone". Main runs the shared new-device client (keypair, poll secret, token and
   * library key stay in main); an approved poll signs in, checks the key and returns only the check.
   */
  pairing: {
    /** `{ mode: "key" }`: the key step asks another signed-in device for the library key only (no new session). */
    start(options?: PairingStartOptions): Promise<PairingStartResult>;
    poll(requestId: string): Promise<PairingPollResult<PairedSignIn>>;
    cancel(): Promise<void>;
  };
  /** ACCT-PAIR-07: "Continue with your Badger account" when the sibling app is signed in on this computer; the key check only. */
  sibling?: SiblingSignInActions<PairedSignIn>;
  signOut(): Promise<DesktopStartState>;
  /**
   * The key as base64 (typed words' `keyBase64`, or a new key once written down). Checked against the account; on an
   * account with no key yet it becomes the account's (its probe written) and is kept.
   */
  setLibraryKey(keyBase64: string): Promise<AccountKeyResult>;
  /**
   * The key step's first question: an account with no library and no key probe gets a new key's 12 words to show
   * (nothing kept until `setLibraryKey`); an account that has a key answers "hasLibrary" and the step asks for it.
   */
  createLibraryKey(): Promise<CreateKeyResult>;
  /**
   * PRIV-KEY-01: erases the account's whole vault (every app, every profile) after the password (and code), then this
   * computer's key and cache; setup goes back to the key step.
   */
  eraseLibrary(password: string, twoFactorCode?: string): Promise<LibraryKeyEraseOutcome>;
};

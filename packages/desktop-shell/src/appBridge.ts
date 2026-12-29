/**
 * What every desktop app's window asks its main process: sign-in, setup, the library key, profiles, the plan, news,
 * feedback (REL-FAM-02). An app spreads `desktopAppChannels` into its own channel list, its preload spreads
 * `createDesktopAppBridge` into its own bridge, and adds the calls only it has. No Node or Electron import: a
 * sandboxed preload and the window both load it.
 */
import { createErrorReportsBridge, type ErrorReportsBridge } from "@space/error-report/desktop";
import type { DesktopFeedbackInput } from "@space/error-report/desktop-feedback";
import type { AppUpdateRequiredPayload } from "@space/shared/appVersion";
import type { StorageUnitBase } from "@space/shared/format";
import type { FounderStatusResponse } from "@space/shared/founder";
import { createPaymentViewBridge, type PaymentViewBridge } from "./main-shell/paymentViewBridge";
import type { DesktopBillingBridge } from "./plan/types";
import type { DesktopStartBridge } from "./start/state";
import { readStorageUnitBase } from "./storageUnits";

/** The calls and events every desktop app has, before the app's own prefix. */
const CHANNELS = {
  getState: "state:get",
  saveSetup: "setup:save",
  signIn: "auth:sign-in",
  signUp: "auth:sign-up",
  verifyEmail: "auth:verify-email",
  resendVerification: "auth:resend-verification",
  passwordResetRequest: "auth:password-reset-request",
  passwordResetConfirm: "auth:password-reset-confirm",
  signOut: "auth:sign-out",
  providerList: "provider-sign-in:list",
  providerStart: "provider-sign-in:start",
  providerComplete: "provider-sign-in:complete",
  providerTakeReturn: "provider-sign-in:take",
  providerReturnEvent: "provider-sign-in:return",
  pairingStart: "sign-in-pairing:start",
  pairingPoll: "sign-in-pairing:poll",
  pairingCancel: "sign-in-pairing:cancel",
  getAccountLanguage: "account:language-get",
  saveAccountLanguage: "account:language-save",
  getNewsOptIn: "account:news-get",
  saveNewsOptIn: "account:news-save",
  getFounderStatus: "account:founder-get",
  markFounderNoticeSeen: "account:founder-notice-seen",
  setLibraryKey: "key:set",
  createLibraryKey: "key:create",
  eraseLibrary: "key:erase",
  listProfiles: "profiles:list",
  createProfile: "profiles:create",
  updateProfile: "profiles:update",
  deleteProfile: "profiles:delete",
  setViewingProfile: "profiles:viewing",
  profileLibraryMove: "profiles:library-move",
  getSubscription: "billing:subscription",
  getAccountStorage: "account:storage",
  getAccountAccess: "account:access",
  listAccountNotices: "account:notices",
  getBillingStatus: "billing:status",
  updateSubscription: "billing:update",
  setAutoScale: "billing:auto-scale",
  makeAutoScaleRoom: "billing:auto-scale-room",
  claimAutoScaleOffer: "billing:auto-scale-offer",
  getCheckoutQuote: "billing:quote",
  startCheckout: "billing:checkout",
  completePayment: "billing:complete",
  paymentReturnEvent: "billing:payment-return",
  noteScreen: "usage:note-screen",
  sendFeedback: "feedback:send",
  openLogFolder: "log-folder:open",
  getAppUpdateRequired: "app-update-required:get",
  appUpdateRequiredEvent: "app-update-required:event",
} as const;

export type DesktopAppChannels = Record<keyof typeof CHANNELS, string>;

/** `desktopAppChannels("dodo").signIn` is `dodo:auth:sign-in`. */
export const desktopAppChannels = (app: string): DesktopAppChannels =>
  Object.fromEntries(Object.entries(CHANNELS).map(([key, channel]) => [key, `${app}:${channel}`])) as DesktopAppChannels;

export type DesktopAppBridge = DesktopStartBridge &
  DesktopBillingBridge & {
    /** ACCT-NEWS-01: whether the account gets News emails, from `GET /account/settings`; `ok: false` when the server did not answer. */
    getNewsOptIn(): Promise<{ ok: true; newsOptIn: boolean } | { ok: false }>;
    /** ACCT-NEWS-01: turns News emails on or off (`PATCH /account/settings`); the saved value, or `ok: false` when it failed. */
    saveNewsOptIn(newsOptIn: boolean): Promise<{ ok: true; newsOptIn: boolean } | { ok: false }>;
    /** WAIT-FOUND-04: the account's founder status (`GET /account/founder`, asked by main with the token); `ok: false` when the server did not answer. */
    getFounderStatus(): Promise<{ ok: true; status: FounderStatusResponse } | { ok: false }>;
    /** WAIT-FOUND-04: the one-time founder notice was shown (`POST /account/founder/notice-seen`); false when it failed. */
    markFounderNoticeSeen(): Promise<boolean>;
    /** SF_FIRST_TOUR=off: test harnesses silence the first-open tour and tips. */
    readonly firstTourOff: boolean;
    /** OPS-BIZ-20: the window opened a screen; adds one to the daily hello's screen tally. */
    noteScreen(): Promise<void>;
    /** UX-SUP-05: main always sends the error log along (UX-SUP-02). */
    sendFeedback(input: DesktopFeedbackInput): Promise<{ ok: boolean; error?: string }>;
    /** UX-SUP-08: Settings > Help & feedback "Open log folder": main opens `<userData>/logs` in the file manager. */
    openLogFolder(): Promise<{ ok: boolean; path: string; error?: string }>;
    /** REL-LOG-06: the user's answer about error reports (kept by main in `<userData>/error-reports.json`). */
    errorReports: ErrorReportsBridge;
    /**
     * REL-CD-29: the API refused this build with "please update" (426). Only main talks to the API, so main latches the
     * first refusal and tells the window; `getAppUpdateRequired` reads it (null until refused), `onAppUpdateRequired`
     * fires once when it happens.
     */
    getAppUpdateRequired(): Promise<AppUpdateRequiredPayload | null>;
    onAppUpdateRequired(listener: (payload: AppUpdateRequiredPayload) => void): () => void;
    /** STOR-UNIT-01: the storage unit base main worked out from the platform and desktop (null if main did not say). */
    storageUnitBase: StorageUnitBase | null;
    /** ACCT-PAY-01: Stancer's card form, laid over the place the window keeps for it. */
    paymentView?: PaymentViewBridge;
  };

// Electron's own listener type takes `any` values.
type Listener = (event: unknown, value: any) => void;

/** The part of Electron's `ipcRenderer` the bridge uses. */
export type DesktopAppIpc = {
  /** Untyped as in Electron: the bridge types each answer. */
  invoke: (channel: string, ...args: unknown[]) => Promise<any>;
  send: (channel: string, ...args: unknown[]) => void;
  sendSync: (channel: string, ...args: unknown[]) => unknown;
  on: (channel: string, listener: Listener) => unknown;
  removeListener: (channel: string, listener: Listener) => unknown;
};

/** `env`: the preload's `process.env`, for the test harnesses' switches. */
export const createDesktopAppBridge = (
  ipc: DesktopAppIpc,
  channels: DesktopAppChannels,
  env: Record<string, string | undefined>,
): DesktopAppBridge => {
  const subscribe = <T>(channel: string, listener: (value: T) => void) => {
    const handler = (_event: unknown, value: T) => listener(value);
    ipc.on(channel, handler);
    return () => void ipc.removeListener(channel, handler);
  };
  return {
    getState: () => ipc.invoke(channels.getState),
    saveSetup: (patch) => ipc.invoke(channels.saveSetup, patch),
    signIn: (input) => ipc.invoke(channels.signIn, input),
    signUp: (input) => ipc.invoke(channels.signUp, input),
    verifyEmail: (input) => ipc.invoke(channels.verifyEmail, input),
    resendVerification: (email) => ipc.invoke(channels.resendVerification, email),
    passwordReset: {
      request: (email) => ipc.invoke(channels.passwordResetRequest, email),
      confirm: (input) => ipc.invoke(channels.passwordResetConfirm, input),
    },
    // ACCT-SIGNIN-05: main nudges on `onReturn` when `<app>://auth/provider` came back; `takeReturn` hands it over once.
    providerSignIn: {
      list: () => ipc.invoke(channels.providerList),
      start: (provider, clientChallenge) => ipc.invoke(channels.providerStart, provider, clientChallenge),
      complete: (input) => ipc.invoke(channels.providerComplete, input),
      takeReturn: () => ipc.invoke(channels.providerTakeReturn),
      onReturn: (callback) => subscribe(channels.providerReturnEvent, () => callback()),
    },
    pairing: {
      start: (options) => ipc.invoke(channels.pairingStart, options),
      poll: (requestId) => ipc.invoke(channels.pairingPoll, requestId),
      cancel: () => ipc.invoke(channels.pairingCancel),
    },
    signOut: () => ipc.invoke(channels.signOut),
    getAccountLanguage: () => ipc.invoke(channels.getAccountLanguage),
    saveAccountLanguage: (language) => ipc.invoke(channels.saveAccountLanguage, language),
    getNewsOptIn: () => ipc.invoke(channels.getNewsOptIn),
    saveNewsOptIn: (newsOptIn) => ipc.invoke(channels.saveNewsOptIn, newsOptIn),
    getFounderStatus: () => ipc.invoke(channels.getFounderStatus),
    markFounderNoticeSeen: () => ipc.invoke(channels.markFounderNoticeSeen),
    setLibraryKey: (keyBase64) => ipc.invoke(channels.setLibraryKey, keyBase64),
    createLibraryKey: () => ipc.invoke(channels.createLibraryKey),
    eraseLibrary: (password, twoFactorCode) => ipc.invoke(channels.eraseLibrary, password, twoFactorCode),
    listProfiles: () => ipc.invoke(channels.listProfiles),
    createProfile: (body) => ipc.invoke(channels.createProfile, body),
    updateProfile: (id, body) => ipc.invoke(channels.updateProfile, id, body),
    deleteProfile: (id) => ipc.invoke(channels.deleteProfile, id),
    setViewingProfile: (profile) => ipc.invoke(channels.setViewingProfile, profile),
    profileLibraryMove: (move, profileId) => ipc.invoke(channels.profileLibraryMove, move, profileId),
    getSubscription: () => ipc.invoke(channels.getSubscription),
    getAccountStorage: () => ipc.invoke(channels.getAccountStorage),
    getAccountAccess: () => ipc.invoke(channels.getAccountAccess),
    listAccountNotices: () => ipc.invoke(channels.listAccountNotices),
    getBillingStatus: () => ipc.invoke(channels.getBillingStatus),
    updateSubscription: (plan, options) => ipc.invoke(channels.updateSubscription, plan, options),
    setAutoScale: (input) => ipc.invoke(channels.setAutoScale, input),
    makeAutoScaleRoom: (bytes) => ipc.invoke(channels.makeAutoScaleRoom, bytes),
    claimAutoScaleOffer: () => ipc.invoke(channels.claimAutoScaleOffer),
    getCheckoutQuote: (input) => ipc.invoke(channels.getCheckoutQuote, input),
    startCheckout: (input) => ipc.invoke(channels.startCheckout, input),
    completePayment: (paymentId) => ipc.invoke(channels.completePayment, paymentId),
    onPaymentReturn: (listener) => subscribe(channels.paymentReturnEvent, listener),
    noteScreen: () => ipc.invoke(channels.noteScreen),
    sendFeedback: (input) => ipc.invoke(channels.sendFeedback, input),
    openLogFolder: () => ipc.invoke(channels.openLogFolder),
    getAppUpdateRequired: () => ipc.invoke(channels.getAppUpdateRequired),
    onAppUpdateRequired: (listener) => subscribe(channels.appUpdateRequiredEvent, listener),
    errorReports: createErrorReportsBridge(ipc),
    paymentView: createPaymentViewBridge(ipc as Parameters<typeof createPaymentViewBridge>[0]),
    storageUnitBase: readStorageUnitBase(ipc),
    firstTourOff: env.SF_FIRST_TOUR === "off",
    profileSetupOff: env.SF_PROFILE_SETUP === "off",
  };
};

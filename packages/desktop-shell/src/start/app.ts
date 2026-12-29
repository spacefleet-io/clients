import type { ClientUiLanguage } from "@space/shared/i18n";
import type { KeySavedWarningApp } from "@space/shared/keySavedWarning";
import type { profilesTranslator } from "@space/shared/profileTexts";
import type { DesktopBillingBridge } from "../plan/types";
import type { DesktopStartBridge } from "./state";

/** What makes the shared start screens one app's own: its name, its look, its bridge to main and its words. */
export type StartApp = {
  id: KeySavedWarningApp;
  mascotSrc: string;
  mascotGlowClassName: string;
  /** Read at each call: the preload script's object. */
  bridge: () => DesktopStartBridge & DesktopBillingBridge;
  /** REL-LOG-06: applies the saved error report answer in this window. */
  applyErrorReports: () => Promise<void>;
  /** ACCT-AUTH-02: the build's throwaway-domain lists. */
  isDisposableEmail: (email: string) => boolean;
  /** The profile screens' words (listening, reading, ...). */
  profilesText: (language: ClientUiLanguage) => ReturnType<typeof profilesTranslator>;
};

/** The start screens' log lines, `[parrot:sign-in] ...`. */
export const startLog = (app: Pick<StartApp, "id">, area: string) => {
  const prefix = `[${app.id}:${area}]`;
  return {
    info: (message: string, extra?: Record<string, unknown>) => console.info(`${prefix} ${message}`, extra ?? ""),
    warn: (message: string, extra?: Record<string, unknown>) => console.warn(`${prefix} ${message}`, extra ?? ""),
    error: (message: string, extra?: Record<string, unknown>) => console.error(`${prefix} ${message}`, extra ?? ""),
  };
};

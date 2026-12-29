import { profilesLog, type StartApp } from "@space/desktop-shell/start";
import mascotUrl from "@space/parrot-core/mascot.webp";
import { profilesTranslator } from "@space/shared/profileTexts";
import { disposableEmailCheck } from "@space/shared/signUp";
import { MASCOT_GLOW } from "@space/ui/floating-mascot";
import { applyErrorReports } from "./errorReports";

/** Parrot on the shared start screens (`@space/desktop-shell/start`): sign-in, sign-up, setup and the profile screens. */
export const parrotStartApp: StartApp = {
  id: "parrot",
  mascotSrc: mascotUrl,
  mascotGlowClassName: MASCOT_GLOW.parrot,
  bridge: () => window.parrot,
  applyErrorReports: () => applyErrorReports(),
  // ACCT-AUTH-02: the build's throwaway-domain lists, as in Badger desktop; without lists the API alone decides.
  isDisposableEmail: disposableEmailCheck(import.meta.env.VITE_EMAIL_DOMAIN_ALLOWLIST, import.meta.env.VITE_DISPOSABLE_EMAIL_DOMAINS),
  profilesText: (language) => profilesTranslator(language, { listening: true }),
};

/** One function for the whole window: the profile screens keep it in effect dependencies. */
export const parrotProfilesLog = profilesLog(parrotStartApp.id);

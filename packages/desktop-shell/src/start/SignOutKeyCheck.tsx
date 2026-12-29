import { useCallback, useMemo } from "react";
import { useSignOutWithKeyCheck as useSharedSignOutWithKeyCheck, type SignOutWithKeyCheck } from "@space/ui";
import type { StartApp } from "./app";
import type { DesktopStartState } from "./state";
import type { StartTranslate } from "./strings";

/**
 * A desktop app's Sign out (ACCT-DEV-03, shared `useSignOutWithKeyCheck` in @space/ui): when this computer holds
 * the key (`state.asksKeySavedBeforeSignOut`, decided in main from the stored key) it first asks whether the key was
 * saved. These apps cannot show the key, so there is no "Show my key". Without a key it signs out at once.
 */
export function useSignOutWithKeyCheck({
  app,
  t,
  state,
  onSignedOut,
}: {
  app: StartApp;
  t: StartTranslate;
  state: DesktopStartState;
  onSignedOut: (state: DesktopStartState) => void;
}): SignOutWithKeyCheck {
  const holds = state.asksKeySavedBeforeSignOut;
  const holdsKey = useCallback(() => {
    console.info(`[${app.id}-sign-out] sign out requested, holdsKey=${holds}`);
    return holds;
  }, [app, holds]);

  const signOut = useCallback(async () => {
    console.info(`[${app.id}-sign-out] signing out (user's own Sign out)`);
    onSignedOut(await app.bridge().signOut());
  }, [app, onSignedOut]);

  const text = useMemo(
    () => ({
      title: t("signOutKeyCheck.title"),
      body: t("signOutKeyCheck.body"),
      cancel: t("signOutKeyCheck.cancel"),
      confirm: t("signOutKeyCheck.confirm"),
    }),
    [t],
  );

  return useSharedSignOutWithKeyCheck({
    holdsKey,
    signOut,
    text,
    log: (event) => console.info(`[${app.id}-sign-out] saved-key question: ${event}`),
  });
}

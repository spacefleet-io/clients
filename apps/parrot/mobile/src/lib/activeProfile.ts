/**
 * The profile listening now (ACCT-PROF-01), set by the profile store (`profiles.ts`) and read by playback, which names
 * it in its sessions (STOR-BW-11), by the library, which shows that profile's playlists, tags and fields
 * (ACCT-SQUAD-02), and by "Even out volume", which is that profile's (ACCT-SQUAD-03). Kept apart from the store so
 * playback pulls in no storage.
 */
import type { ApiProfile } from "@space/shared/profiles";
import { MAIN_VIEWING_SCOPE, viewingScopeFor, type ViewingScope } from "@space/parrot-core";

let active: ApiProfile | null = null;
let scope: ViewingScope = MAIN_VIEWING_SCOPE;
const scopeListeners = new Set<() => void>();
const profileListeners = new Set<() => void>();

export const setActiveProfile = (profile: ApiProfile | null): void => {
  const before = active;
  active = profile;
  if (before?.id !== profile?.id || before?.isMain !== profile?.isMain) for (const listener of profileListeners) listener();
  const next = viewingScopeFor(profile);
  if (next.prefix === scope.prefix) return;
  scope = next;
  for (const listener of scopeListeners) listener();
};

export const activeProfile = (): ApiProfile | null => active;

export const activeProfileId = (): string | null => active?.id ?? null;

/** Runs `listener` when another profile becomes the active one, or the active one becomes the main; returns the unsubscribe. */
export const onActiveProfileChanged = (listener: () => void): (() => void) => {
  profileListeners.add(listener);
  return () => profileListeners.delete(listener);
};

/** The scope the library is read and written in for the active profile; the main profile's before one is chosen. */
export const activeViewingScope = (): ViewingScope => scope;

/** Runs `listener` when the active profile's scope changes (another profile picked, or a promotion); returns the unsubscribe. */
export const onActiveScopeChanged = (listener: () => void): (() => void) => {
  scopeListeners.add(listener);
  return () => scopeListeners.delete(listener);
};

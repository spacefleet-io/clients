/**
 * "Even out volume" on the desktop (PAR-PLAY-03 item 2): off by default, kept on this computer per profile
 * (ACCT-SQUAD-03), the main profile adopting the account's setting from before profiles once. The player and Settings
 * read it through `useEvenVolume`, so a change in Settings applies to the playing song at once.
 */
import { useSyncExternalStore } from "react";
import {
  parrotEvenVolumeStorageKey,
  parseParrotEvenVolume,
  profileEvenVolumeStorageKey,
  readProfileItem,
  type ParrotEvenVolume,
} from "@space/parrot-core";
import type { ApiProfile } from "@space/shared/profiles";

/** Whose setting: the listening profile, or null before it is known (the account's own key). */
export type EvenVolumeOwner = Pick<ApiProfile, "id" | "isMain"> | null;

const listeners = new Set<() => void>();
// One parsed value per key and stored string, so the store hands React the same object until the setting changes.
const cached = new Map<string, { raw: string | null; value: ParrotEvenVolume }>();

const keyOf = (userId: string, profile: EvenVolumeOwner) =>
  profile ? profileEvenVolumeStorageKey(userId, profile.id) : parrotEvenVolumeStorageKey(userId);

const read = (userId: string, profile: EvenVolumeOwner): ParrotEvenVolume => {
  const storage = globalThis.localStorage;
  const key = keyOf(userId, profile);
  const raw = storage ? readProfileItem(storage, key, parrotEvenVolumeStorageKey(userId), profile?.isMain ?? false) : null;
  const known = cached.get(key);
  if (known && known.raw === raw) return known.value;
  const value = parseParrotEvenVolume(raw);
  cached.set(key, { raw, value });
  return value;
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const setEvenVolume = (userId: string, profile: EvenVolumeOwner, setting: ParrotEvenVolume) => {
  globalThis.localStorage?.setItem(keyOf(userId, profile), JSON.stringify(setting));
  console.info(`[even-volume] ${setting.on ? `on, ${setting.level}` : "off"}`, { profile: profile?.id ?? null });
  for (const listener of listeners) listener();
};

export const useEvenVolume = (userId: string, profile: EvenVolumeOwner): ParrotEvenVolume =>
  useSyncExternalStore(subscribe, () => read(userId, profile));

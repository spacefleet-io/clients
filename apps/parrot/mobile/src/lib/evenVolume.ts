/**
 * "Even out volume" on the phone (PAR-PLAY-03 item 2): off by default, kept on this phone per profile (ACCT-SQUAD-03;
 * AsyncStorage `parrot.evenVolume.<userId>.<profileId>`, never synced). The main profile adopts the account's setting
 * from before profiles (`parrot.evenVolume.<userId>`) once; before a profile is known the account's key is used. The
 * session loads the signed-in account's answer and it is read again when another profile is picked; Settings changes
 * it and the playing queue follows at once (`./playback`).
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  parrotEvenVolumeStorageKey,
  parseParrotEvenVolume,
  profileEvenVolumeStorageKey,
  PARROT_EVEN_VOLUME_DEFAULT,
  type ParrotEvenVolume,
} from "@space/parrot-core";
import { scopeLogger } from "@space/mobile-shell/logger";
import { activeProfile, onActiveProfileChanged } from "./activeProfile";

const log = scopeLogger("even-volume");

let userId: string | null = null;
// Each read takes the next number; a read that ends after a newer one started is dropped.
let reads = 0;
let setting: ParrotEvenVolume = PARROT_EVEN_VOLUME_DEFAULT;
const listeners = new Set<() => void>();

const notify = () => {
  for (const listener of listeners) listener();
};

const keyFor = (account: string): string => {
  const profile = activeProfile();
  return profile ? profileEvenVolumeStorageKey(account, profile.id) : parrotEvenVolumeStorageKey(account);
};

/** The active profile's stored setting; the main profile takes the account's from before profiles once. */
const readStored = async (account: string): Promise<string | null> => {
  const profile = activeProfile();
  const key = keyFor(account);
  const own = await AsyncStorage.getItem(key);
  if (own !== null || !profile?.isMain) return own;
  const legacyKey = parrotEvenVolumeStorageKey(account);
  const legacy = await AsyncStorage.getItem(legacyKey);
  if (legacy === null) return null;
  await AsyncStorage.setItem(key, legacy);
  await AsyncStorage.removeItem(legacyKey);
  return legacy;
};

const reload = async (): Promise<ParrotEvenVolume> => {
  const read = (reads += 1);
  const account = userId;
  const next = account ? parseParrotEvenVolume(await readStored(account)) : PARROT_EVEN_VOLUME_DEFAULT;
  // A later sign-in or profile pick may have started another read while this one ran.
  if (read !== reads) return setting;
  setting = next;
  log.info("loaded", { on: setting.on, level: setting.level, profile: activeProfile()?.id ?? null });
  notify();
  return setting;
};

// Another profile is listening now: its own setting applies.
onActiveProfileChanged(() => {
  if (userId) void reload();
});

/** The active profile's setting as last read or set; off while nobody is signed in. */
export const getEvenVolume = (): ParrotEvenVolume => setting;

export const subscribeEvenVolume = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Reads `account`'s setting for the active profile (null: signed out, back to the default). */
export const loadEvenVolume = async (account: string | null): Promise<ParrotEvenVolume> => {
  userId = account;
  return reload();
};

/** Stores the active profile's choice; the playing queue's gains follow at once. */
export const setEvenVolume = async (next: ParrotEvenVolume): Promise<void> => {
  setting = next;
  notify();
  log.info("changed", { on: next.on, level: next.level, profile: activeProfile()?.id ?? null });
  if (userId) await AsyncStorage.setItem(keyFor(userId), JSON.stringify(next));
};

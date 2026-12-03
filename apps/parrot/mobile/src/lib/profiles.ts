/**
 * Parrot phone's profiles (ACCT-PROF-01, ACCT-PROF-02, UX-PROF-01): the shared store (`@space/shared/profileStore`,
 * the one Badger's apps use) on AsyncStorage. The phone remembers its pick like Badger's phone; "Who's listening?"
 * opens in the setup right after the library key, before "Your profile" (UX-SETUP-10), or after the setup once the
 * kept profile is gone. The active profile names the playback sessions (STOR-BW-11) and keys the
 * listening history on this phone (`profileHistoryStorageKey`); a deleted profile's history goes with it. A delete
 * also moves the profile's playlists, hearts, tags and fields in the library (ACCT-PROF-02, ACCT-SQUAD-02):
 * `profileLibraryMoves` in `./library`, which the session attaches once the library opens (this file must not import
 * the library: playback imports it).
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSyncExternalStore } from "react";
import { activeProfileNeedsSetup, bindProfileSetup } from "@space/mobile-shell/profile-setup";
import { askProfileSetupInSetup } from "@space/mobile-shell/setup";
import {
  createProfile as apiCreateProfile,
  deleteProfile as apiDeleteProfile,
  listProfiles as apiListProfiles,
  updateProfile as apiUpdateProfile,
} from "@space/shared/api";
import {
  createProfileStore,
  type ProfilesSnapshot,
  type ProfileStoreDeps,
} from "@space/shared/profileStore";
import { setActiveProfile } from "./activeProfile";
import { dropDeletedProfilesHistory } from "./history";

/** The store with Parrot's storage and API; `createParrotProfileStore` lets tests pass their own. */
export const createParrotProfileStore = (deps: Pick<ProfileStoreDeps, "storage" | "api">) => {
  const store = createProfileStore({
    ...deps,
    applyScope: setActiveProfile,
    // A profile deleted here or elsewhere leaves no listening history on this phone.
    reconcileResumeHints: (_mainId, profileIds) => {
      const userId = store.getSnapshot().userId;
      return userId ? dropDeletedProfilesHistory(userId, profileIds) : Promise.resolve();
    },
    // The shared store names its events `profiles.*`; playback imports this module, so no native logger here.
    log: (event, data) => console.info(`parrot.${event}`, JSON.stringify(data)),
  });
  return store;
};

export const profileStore = createParrotProfileStore({
  storage: AsyncStorage,
  api: { list: apiListProfiles, create: apiCreateProfile, update: apiUpdateProfile, remove: apiDeleteProfile },
});

// "Your profile" and "New in this update" (UX-SETUP-10, UX-UPDATE-01) save through this store.
bindProfileSetup({ store: profileStore, log: (event, data) => console.info(`parrot.${event}`, JSON.stringify(data)) });
// The setup counts "Your profile" while the profile picked is not known yet or has it pending, as Badger's phone does.
askProfileSetupInSetup(() => activeProfileNeedsSetup(profileStore.getSnapshot()) !== false);

export const useProfiles = (): ProfilesSnapshot =>
  useSyncExternalStore(profileStore.subscribe, profileStore.getSnapshot, profileStore.getSnapshot);


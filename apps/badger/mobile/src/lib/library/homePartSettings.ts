/**
 * The account's and profiles' settings while a device shows Home from the Home part (LIB-SYNC-29): read from the part,
 * so the setup questions and the playback settings answer at once. A change is never written to the part: it waits for
 * the whole library and is saved there.
 */
import { readProfileSettingsRow, scopedProfileSettingsKey } from "@space/shared/profileSettings";
import type { AccountTitleLanguageDb } from "../accountTitleLanguage";
import type { LibraryDb } from "../libraryDb";
import type { ProfileSettingsLibrary } from "../profileSettings";
import { getViewingScope } from "../profiles/activeViewingScope";
import type { LibraryHomeSnapshot } from "./homePartReader";

export const homePartSettings = (
  part: LibraryHomeSnapshot,
  wholeLibrary: () => Promise<LibraryDb | null>
): AccountTitleLanguageDb & ProfileSettingsLibrary => {
  const whole = async () => {
    const open = await wholeLibrary();
    if (!open) throw new Error("library_not_ready");
    return open;
  };
  return {
    readSetting: async (key) => part.settings.get(key)?.value ?? null,
    writeSetting: async (key, value) => (await whole()).writeSetting(key, value),
    getProfileSettings: async (scope = getViewingScope()) => {
      const row = part.settings.get(scopedProfileSettingsKey(scope));
      return row ? readProfileSettingsRow(row.value, row.updatedAt) : null;
    },
    // The scope is settled now, not once the whole library is in: a switch meanwhile must not move the change.
    setProfileSettings: async (patch, scope = getViewingScope(), options) =>
      (await whole()).setProfileSettings(patch, scope, options),
    // A part never changes: the whole library replaces it.
    onDataChanged: () => () => undefined,
  };
};

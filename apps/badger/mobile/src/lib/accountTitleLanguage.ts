/**
 * "How should titles appear?" for the whole ACCOUNT (ACCT-PROF-03, LIB-LANG-03): one value in the synced library
 * setting `title_language_v2` (never profile-prefixed), shared by every profile and device. The main profile's old
 * per-profile answer stays the fallback until the account key is written (`accountTitleLanguage`); nothing is
 * migrated. This module binds the value to the screens, like `profileSettings.ts` does for a profile's playback
 * settings:
 *   - on attach, on a library sync and when the profile list changes it reads the account key, the main profile's
 *     old answer and every profile's old answer (the first-setup question asks once per account);
 *   - Settings and the setup question write it (`setAccountTitleLanguage`), shown at once.
 * Unknown (null) until read, so the question never flashes for an account that answered.
 */
import type { ProfileSettings } from "@space/shared/profileSettings";
import { MAIN_VIEWING_SCOPE, viewingScopeFor, type ViewingScope } from "@space/shared/profileViewing";
import type { TitleLanguage } from "@space/shared/titleLanguage";
import { TITLE_LANGUAGE_SETTING_KEY, accountTitleLanguage } from "@space/shared/titleSets";
import { useSyncExternalStore } from "react";
import { scopeLogger } from "@space/mobile-shell/logger";

const log = scopeLogger("account-title-language");

/** The open library's part this module uses (`LibraryDb`). */
export type AccountTitleLanguageDb = {
  readSetting(key: string): Promise<string | null>;
  writeSetting(key: string, value: string): Promise<void>;
  getProfileSettings(scope: ViewingScope): Promise<ProfileSettings | null>;
  onDataChanged(callback: () => void): () => void;
};

type ProfileRef = { id: string; isMain: boolean };

/** What was read: the account key as stored, the main profile's settings and every profile's settings. */
export type AccountTitleLanguageRead = {
  value: string | null;
  main: ProfileSettings | null;
  profiles: ReadonlyArray<ProfileSettings | null>;
};

let read: AccountTitleLanguageRead | null = null;
let library: AccountTitleLanguageDb | null = null;
let chain: Promise<void> = Promise.resolve();
/** Counts user writes: a load that started before one must not show the older stored value. */
let writeSeq = 0;
const listeners = new Set<() => void>();

const setRead = (next: AccountTitleLanguageRead | null) => {
  read = next;
  for (const listener of listeners) listener();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** The account's option; null until the library is read. */
export const getAccountTitleLanguage = (): TitleLanguage | null => (read ? accountTitleLanguage(read.value, read.main) : null);

/** What the first-setup question needs (`needsAccountTitleLanguageQuestion`); null until the library is read. */
export const getAccountTitleLanguageRead = (): AccountTitleLanguageRead | null => read;

export const useAccountTitleLanguage = (): TitleLanguage | null =>
  useSyncExternalStore(subscribe, getAccountTitleLanguage, getAccountTitleLanguage);

export const useAccountTitleLanguageRead = (): AccountTitleLanguageRead | null => useSyncExternalStore(subscribe, getAccountTitleLanguageRead, getAccountTitleLanguageRead);

/**
 * Saves the account's option (Settings, or the setup question's answer even when it is the preselected default,
 * UX-SETUP-09) as the synced library setting; every device and profile follows.
 */
export const setAccountTitleLanguage = (titleLanguage: TitleLanguage): void => {
  const target = library;
  if (!target) {
    log.info("option.no_library", { titleLanguage });
    return;
  }
  writeSeq += 1;
  setRead({ value: titleLanguage, main: read?.main ?? null, profiles: read?.profiles ?? [] });
  chain = chain
    .then(async () => {
      await target.writeSetting(TITLE_LANGUAGE_SETTING_KEY, titleLanguage);
      log.info("library.titleSets.option.set", { titleLanguage });
    })
    .catch((error: unknown) => {
      log.warn("option.set.failed", { message: error instanceof Error ? error.message : String(error) });
    });
};

/** Binds the account's option to `db`; the returned function detaches it (the library closed or was replaced). */
export const attachAccountTitleLanguage = (options: {
  db: AccountTitleLanguageDb;
  /** Every profile of the account (the profile store's current list); empty before it is loaded. */
  profiles: () => readonly ProfileRef[];
  /** Calls back when the profile list changes; returns an unsubscribe. */
  subscribeProfiles: (listener: () => void) => () => void;
}): (() => void) => {
  const { db } = options;
  library = db;
  const reload = (reason: "attach" | "sync" | "profiles") => {
    const startedAt = writeSeq;
    chain = chain
      .then(async () => {
        if (library !== db) return;
        const scopes = options.profiles().map((profile) => (profile.isMain ? MAIN_VIEWING_SCOPE : viewingScopeFor(profile)));
        const [value, main, profiles] = await Promise.all([
          db.readSetting(TITLE_LANGUAGE_SETTING_KEY),
          db.getProfileSettings(MAIN_VIEWING_SCOPE),
          Promise.all(scopes.map((scope) => db.getProfileSettings(scope))),
        ]);
        if (library !== db) return;
        if (writeSeq !== startedAt) {
          log.info("load.superseded", { reason });
          return;
        }
        setRead({ value, main, profiles: scopes.length > 0 ? profiles : [main] });
        log.info("loaded", { reason, value, mainAnswer: main?.titleLanguage ?? null, profiles: scopes.length });
      })
      .catch((error: unknown) => {
        log.warn("load.failed", { reason, message: error instanceof Error ? error.message : String(error) });
      });
  };
  const offData = db.onDataChanged(() => reload("sync"));
  const offProfiles = options.subscribeProfiles(() => reload("profiles"));
  reload("attach");
  return () => {
    offData();
    offProfiles();
    if (library !== db) return;
    library = null;
    setRead(null);
  };
};

/** Resolves once every queued load and save has finished. */
export const accountTitleLanguageIdle = (): Promise<void> => chain;

/** Test hook: detach any library and drop the state. */
export const __resetAccountTitleLanguageForTests = (): void => {
  library = null;
  chain = Promise.resolve();
  writeSeq = 0;
  read = null;
  listeners.clear();
};

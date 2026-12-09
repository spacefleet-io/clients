/**
 * ACCT-PROF-03, LIB-LANG-03 on the phone and the TV: fills each film's per-language title sets
 * (`title_sets_v2:<id>`) and keeps its edit record in the background (`fillTitleSets` in `@space/metadata-client`).
 * It only writes synced settings, never a media row. Nothing runs before the library has caught up with the server
 * once since it opened: a pass on the saved copy would stamp its writes newer than an edit or option made on another
 * device while this one was closed, and undo it. One pass runs at a time; a request made while one runs starts
 * one more pass after it, so a new account option or account language is never lost. Runs on library open, when the
 * account option or the account language changes and when tickets arrive, never on every sync. Screens never wait for
 * it: they keep showing what they have until the pass's settings are read back.
 *
 * Kept free of native modules so it is testable; `libraryTitleSets.ts` supplies the device's pieces.
 */
import { fillTitleSets, type FillTitleSetsDeps, type FillTitleSetsResult } from "@space/metadata-client";
import type { MediaRow } from "@space/shared/libraryTypes";
import type { ProfileSettings } from "@space/shared/profileSettings";
import { MAIN_VIEWING_SCOPE, type ViewingScope } from "@space/shared/profileViewing";
import { TITLE_LANGUAGE_SETTING_KEY, accountTitleLanguage } from "@space/shared/titleSets";

/** The old library-wide language setting; read only to know which language an old row was fetched in. */
export const LEGACY_LIBRARY_LANGUAGE_KEY = "library_metadata_language";

/** The open library's part the pass uses (`LibraryDb`). */
export type TitleSetsDb = {
  listMedia(): Promise<MediaRow[]>;
  readSetting(key: string): Promise<string | null>;
  writeSetting(key: string, value: string): Promise<void>;
  getProfileSettings(scope: ViewingScope): Promise<ProfileSettings | null>;
  /** Resolves once a sync after open has read every change on the server (LIB-LANG-03); never rejects. */
  whenCaughtUp(): Promise<void>;
};

export type TitleSetsRunnerDeps = {
  db: TitleSetsDb;
  /** The ACCOUNT's language (server `users.ui_language`), asked at each pass; never the screen's. */
  accountLanguage: () => string;
  details: FillTitleSetsDeps["details"];
  canSpend: () => Promise<boolean>;
  uploadArtwork: NonNullable<FillTitleSetsDeps["uploadArtwork"]>;
  /** A pass wrote sets or edits, or cleared a note: the screens re-read the title settings. */
  onChanged: () => void;
  log: (event: string, detail: Record<string, unknown>) => void;
};

export type TitleSetsRunner = {
  /** Runs a pass now, or one more after the running one. */
  request: (reason: string) => void;
  /** Resolves once no pass runs or waits. */
  idle: () => Promise<void>;
  /** The library closed: the running pass stops at its next film and nothing more runs. */
  stop: () => void;
};

export const startTitleSets = (deps: TitleSetsRunnerDeps): TitleSetsRunner => {
  let stopped = false;
  let running: Promise<void> | null = null;
  let again = false;
  let caughtUp = false;
  let held: string | null = null;
  void deps.db.whenCaughtUp().then(() => {
    caughtUp = true;
    const reason = held;
    held = null;
    deps.log("library.titleSets.caughtUp", { held: reason, stopped });
    if (reason !== null && !stopped) running = loop(reason);
  });

  const pass = async (reason: string): Promise<FillTitleSetsResult> => {
    const { db } = deps;
    // The account option as the screens read it: the account key, else the main profile's answer from before it was
    // account-wide, else "app".
    const titleLanguage = accountTitleLanguage(await db.readSetting(TITLE_LANGUAGE_SETTING_KEY), await db.getProfileSettings(MAIN_VIEWING_SCOPE));
    const legacyLibraryLanguage = await db.readSetting(LEGACY_LIBRARY_LANGUAGE_KEY);
    const accountLanguage = deps.accountLanguage();
    deps.log("library.titleSets.pass.start", { reason, accountLanguage, titleLanguage, legacyLibraryLanguage });
    return fillTitleSets({
      library: {
        listMedia: () => db.listMedia(),
        read: (key) => db.readSetting(key),
        write: (key, value) => db.writeSetting(key, value),
      },
      details: deps.details,
      accountLanguage,
      titleLanguage,
      legacyLibraryLanguage,
      canSpend: deps.canSpend,
      shouldYield: () => stopped,
      uploadArtwork: deps.uploadArtwork,
      onError: (mediaId, error) =>
        deps.log("library.titleSets.media.failed", { mediaId, reason: error instanceof Error ? error.message : String(error) }),
    });
  };

  const loop = async (reason: string) => {
    let why = reason;
    do {
      again = false;
      try {
        const result = await pass(why);
        deps.log("library.titleSets.pass.done", { reason: why, ...result });
        if (!stopped && (result.setsWritten > 0 || result.editsWritten > 0 || result.notesCleared > 0)) deps.onChanged();
      } catch (error) {
        deps.log("library.titleSets.pass.failed", { reason: why, message: error instanceof Error ? error.message : String(error) });
      }
      why = "again";
    } while (again && !stopped);
    running = null;
  };

  return {
    request: (reason) => {
      if (stopped) return;
      if (!caughtUp) {
        if (held === null) deps.log("library.titleSets.waiting_first_sync", { reason });
        held ??= reason;
        return;
      }
      if (running) {
        again = true;
        return;
      }
      running = loop(reason);
    },
    idle: async () => {
      while (running) await running;
    },
    stop: () => {
      stopped = true;
    },
  };
};

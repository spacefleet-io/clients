/**
 * ACCT-PROF-03 / LIB-LANG-03 on the desktop: the background pass that keeps, for each movie and show, the per-language
 * title, poster and backdrop sets (`fillTitleSets` in `@space/metadata-client`). It writes synced settings only (never a
 * media row). It runs after the library opens and again when the account option or the account language changes,
 * never on every sync; the titles shown meanwhile stay until the new sets arrive. It runs only once the library has
 * caught up with the server (`catchUp`): its writes are last-writer-wins rows, so a fill on a stale copy (an offline
 * open, an open whose sync failed) would write over newer choices other devices made.
 */
import { fillTitleSets, type AskTitleArt, type FillTitleSetsResult } from "@space/metadata-client";
import type { TitleLanguage } from "@space/shared/titleLanguage";
import type { MediaRow } from "@space/shared/libraryTypes";
import { rendererLogger } from "@/logger";

const log = rendererLogger.child({ scope: "title-sets" });

/** Lets the library settle and the first screen render before the first lookup. */
export const TITLE_SETS_START_DELAY_MS = 5_000;

/** Wait before asking the server again when the library could not catch up (offline, server busy). */
export const TITLE_SETS_CATCH_UP_RETRY_MS = 30_000;

/** The open library, as the pass reads and writes it (the desktop `LibraryDb`). */
export type TitleSetsDb = {
  listMedia(): Promise<MediaRow[]>;
  getSetting(key: string): Promise<{ value: string } | null>;
  setSetting(key: string, value: string): Promise<unknown>;
};

export type TitleSetsPassInputs = {
  db: TitleSetsDb;
  /** The metadata service's details lookup in one language. */
  details: AskTitleArt;
  /** The signed-in account's language (server `users.ui_language`). */
  accountLanguage: string;
  /** The account-wide option. */
  titleLanguage: TitleLanguage;
  /** The old `library_metadata_language` value, read only to know what an untracked row was fetched in. */
  legacyLibraryLanguage: string | null;
  /** Tickets left in the reserve; the pass stops at `ticketFloor`. */
  ticketsLeft: () => Promise<number>;
  ticketFloor: number;
  uploadArtwork: (kind: "poster" | "backdrop", path: string) => Promise<{ status: "ok"; key: string } | { status: string }>;
  /** Called once after a pass that changed the library's settings (re-reads the snapshot). */
  onChanged: () => Promise<unknown>;
  /** Brings the library up to the server's head; rejects when it cannot (offline, sync unavailable). */
  catchUp: () => Promise<void>;
  startDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
};

const defaultSleep = (ms: number) => {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, ms);
  return promise;
};

/** Starts the pass after the start delay; `stop` ends it between titles (sign-out, a newer pass, library closed). */
export const startTitleSetsFill = (
  inputs: TitleSetsPassInputs
): { stop: () => void; done: Promise<FillTitleSetsResult | null> } => {
  let stopped = false;
  const sleep = inputs.sleep ?? defaultSleep;
  const done = sleep(inputs.startDelayMs ?? TITLE_SETS_START_DELAY_MS).then(async () => {
    for (let attempt = 1; ; attempt += 1) {
      if (stopped) return null;
      try {
        await inputs.catchUp();
        log.info({ attempt }, "library.titleSets.caughtUp");
        break;
      } catch (err) {
        log.info({ attempt, err: String(err) }, "library.titleSets.waiting_first_sync");
        await sleep(TITLE_SETS_CATCH_UP_RETRY_MS);
      }
    }
    if (stopped) return null;
    const { db } = inputs;
    log.info(
      { accountLanguage: inputs.accountLanguage, titleLanguage: inputs.titleLanguage, legacy: inputs.legacyLibraryLanguage },
      "library.titleSets.start"
    );
    const result = await fillTitleSets({
      library: {
        listMedia: () => db.listMedia(),
        read: async (key) => (await db.getSetting(key))?.value ?? null,
        write: async (key, value) => {
          await db.setSetting(key, value);
        },
      },
      details: inputs.details,
      accountLanguage: inputs.accountLanguage,
      titleLanguage: inputs.titleLanguage,
      legacyLibraryLanguage: inputs.legacyLibraryLanguage,
      canSpend: async () => (await inputs.ticketsLeft()) > inputs.ticketFloor,
      shouldYield: () => stopped,
      uploadArtwork: inputs.uploadArtwork,
      onError: (mediaId, error) => log.warn({ mediaId, err: String(error) }, "library.titleSets.lookupFailed"),
      log: (event, fields) => log.info(fields, `library.titleSets.${event}`),
    });
    log.info(result, "library.titleSets.done");
    if (result.setsWritten > 0 || result.editsWritten > 0 || result.notesCleared > 0) await inputs.onChanged();
    return result;
  });
  return {
    stop: () => {
      stopped = true;
    },
    done: done.catch((err: unknown) => {
      log.warn({ err: String(err) }, "library.titleSets.failed");
      return null;
    }),
  };
};

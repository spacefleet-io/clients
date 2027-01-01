/**
 * ACCT-PROF-03 / LIB-LANG-03 on the desktop: the background pass that keeps, for each movie and show, the per-language
 * title, poster and backdrop sets (`fillTitleSets` in `@space/metadata-client`). It writes synced settings only (never a
 * media row). It runs after the library opens, when the account option or account language changes, right after a title
 * is imported or restored from the catalogue, and when tickets arrive after a stopped pass — never on every sync; the
 * titles shown meanwhile stay until the new sets arrive. It runs only once the library has caught up with the server
 * (`catchUp`): its writes are last-writer-wins rows, so a fill on a stale copy (an offline open, an open whose sync
 * failed) would write over newer choices other devices made.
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

export type TitleSetsReason = "open" | "choice" | "import" | "restore" | "tickets";

export type TitleSetsRunnerInputs = Omit<TitleSetsPassInputs, "accountLanguage" | "titleLanguage" | "legacyLibraryLanguage"> & {
  /** The signed-in account's language (server `users.ui_language`), asked at each pass. */
  accountLanguage: () => string;
  /** The account-wide option, asked at each pass. */
  titleLanguage: () => TitleLanguage;
  /** The old `library_metadata_language` value, asked at each pass. */
  legacyLibraryLanguage: () => string | null;
  /** Notifies when a refill lands tickets; a pass that stopped for want of tickets resumes. */
  onTickets?: (listener: () => void) => () => void;
};

export type TitleSetsRunner = {
  /** Runs a pass now, or queues one more pass after the running one. */
  request: (reason: TitleSetsReason) => void;
  /** Resolves once no pass is running or waiting. */
  idle: () => Promise<void>;
  /** Stops the running pass between titles and prevents further passes. */
  stop: () => void;
};

/**
 * Keeps per-language title sets filled for one open library: waits to catch up once on open, then serves immediate
 * follow-up passes on import, restore, language/option change, or ticket arrival after a stopped pass.
 */
export const createTitleSetsRunner = (inputs: TitleSetsRunnerInputs): TitleSetsRunner => {
  let stopped = false;
  let caughtUp = false;
  let running: Promise<void> | null = null;
  let again = false;
  let queuedReason: TitleSetsReason = "import";
  let lastStopped = false;
  let ticketsArrivedWhileRunning = false;
  const sleep = inputs.sleep ?? defaultSleep;

  const ensureCaughtUp = async (delayBeforeFirst: boolean): Promise<boolean> => {
    if (caughtUp) return true;
    if (delayBeforeFirst) await sleep(inputs.startDelayMs ?? TITLE_SETS_START_DELAY_MS);
    for (let attempt = 1; ; attempt += 1) {
      if (stopped) return false;
      try {
        await inputs.catchUp();
        caughtUp = true;
        log.info({ attempt }, "library.titleSets.caughtUp");
        return true;
      } catch (err) {
        log.info({ attempt, err: String(err) }, "library.titleSets.waiting_first_sync");
        await sleep(TITLE_SETS_CATCH_UP_RETRY_MS);
      }
    }
  };

  const runPass = async (reason: TitleSetsReason): Promise<void> => {
    if (!(await ensureCaughtUp(reason === "open"))) return;
    if (stopped) return;
    const { db } = inputs;
    const accountLanguage = inputs.accountLanguage();
    const titleLanguage = inputs.titleLanguage();
    const legacyLibraryLanguage = inputs.legacyLibraryLanguage();
    log.info({ reason, accountLanguage, titleLanguage, legacy: legacyLibraryLanguage }, "library.titleSets.start");
    const result = await fillTitleSets({
      library: {
        listMedia: () => db.listMedia(),
        read: async (key) => (await db.getSetting(key))?.value ?? null,
        write: async (key, value) => {
          await db.setSetting(key, value);
        },
      },
      details: inputs.details,
      accountLanguage,
      titleLanguage,
      legacyLibraryLanguage,
      canSpend: async () => (await inputs.ticketsLeft()) > inputs.ticketFloor,
      shouldYield: () => stopped,
      uploadArtwork: inputs.uploadArtwork,
      onError: (mediaId, error) => log.warn({ mediaId, err: String(error) }, "library.titleSets.lookupFailed"),
      log: (event, fields) => log.info(fields, `library.titleSets.${event}`),
    });
    lastStopped = result.stopped;
    log.info({ reason, ...result }, "library.titleSets.done");
    if (result.setsWritten > 0 || result.editsWritten > 0 || result.notesCleared > 0) await inputs.onChanged();
  };

  const loop = async (firstReason: TitleSetsReason): Promise<void> => {
    let reason: TitleSetsReason = firstReason;
    try {
      do {
        again = false;
        ticketsArrivedWhileRunning = false;
        try {
          await runPass(reason);
        } catch (err: unknown) {
          lastStopped = true;
          log.warn({ reason, err: String(err) }, "library.titleSets.failed");
        }
        if (again) {
          reason = queuedReason;
        } else if (ticketsArrivedWhileRunning && lastStopped) {
          again = true;
          reason = "tickets";
        }
      } while (again && !stopped);
    } finally {
      running = null;
    }
  };

  const request = (reason: TitleSetsReason) => {
    if (stopped) return;
    if (reason === "tickets") {
      if (running) {
        ticketsArrivedWhileRunning = true;
        return;
      }
      if (!lastStopped) return;
    }
    if (running) {
      again = true;
      queuedReason = reason;
      return;
    }
    running = loop(reason);
  };

  const unsubscribeTickets = inputs.onTickets?.(() => request("tickets"));

  return {
    request,
    idle: async () => {
      while (running) await running;
    },
    stop: () => {
      stopped = true;
      unsubscribeTickets?.();
    },
  };
};

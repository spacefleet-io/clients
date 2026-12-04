// The last listening session, the same on every device (PAR-HOME-01, PAR-HOME-02; Chris 2026-12-04: "Resume isn't
// device specific"). Each device keeps its own copy of the session as it plays (lastQueue.ts); on a pause, the app
// going to the background or quitting, that copy is written into the user's end-to-end encrypted library as one
// setting per profile (ACCT-SQUAD-02), and every device's "Jump back in" resumes whichever of the two is newer by
// `savedAt`. Listening history and Recently played stay on the device.
import { createParrotOp, type ParrotLibraryOp } from "@space/parrot-library-db-definition/ops";
import { parseSavedQueue, sameSavedQueue, type SavedQueue } from "./lastQueue";
import type { ParrotLibraryQuery } from "./manage";
import type { ViewingScope } from "./profileScope";

/** The `settings` key holding a profile's last session; the main profile's is unprefixed. */
export const lastSessionSettingKey = (scope: Pick<ViewingScope, "prefix">): string => `${scope.prefix}last_session`;

const LAST_SESSION_SQL = "SELECT value FROM settings WHERE key = ?";

/** The profile's last session as the library holds it; null when none was saved, it was cleared, or it is unreadable. */
export const readParrotLastSession = async (query: ParrotLibraryQuery, scope: Pick<ViewingScope, "prefix">): Promise<SavedQueue | null> => {
  const rows = await query<{ value: string | null }>(LAST_SESSION_SQL, [lastSessionSettingKey(scope)]);
  return parseSavedQueue(rows[0]?.value);
};

/** `readParrotLastSession` for a library read synchronously (the web page's in-memory SQLite). */
export const readParrotLastSessionNow = (all: <T>(sql: string, params: unknown[]) => T[], scope: Pick<ViewingScope, "prefix">): SavedQueue | null => {
  const rows = all<{ value: string | null }>(LAST_SESSION_SQL, [lastSessionSettingKey(scope)]);
  return parseSavedQueue(rows[0]?.value);
};

/**
 * The session "Jump back in" resumes: this device's own (`local`) or the one from the library (`synced`), whichever was
 * saved last. A tie keeps this device's, so a session that came back from the library is not taken for a newer one.
 */
export const newerSavedQueue = (local: SavedQueue | null, synced: SavedQueue | null): SavedQueue | null => {
  if (!synced) return local;
  if (!local) return synced;
  return synced.savedAt > local.savedAt ? synced : local;
};

/**
 * The op saving `saved` as the profile's last session over the library's `stored` one; null when the library already
 * holds a session saved at the same time or later (another device's newer pause wins), or the same songs, place,
 * shuffle and repeat.
 */
export const lastSessionOp = (
  stored: SavedQueue | null,
  scope: Pick<ViewingScope, "prefix">,
  saved: SavedQueue,
  ctx: { now: number; newId: () => string }
): ParrotLibraryOp | null => {
  if (stored && stored.savedAt >= saved.savedAt) {
    console.info("[parrot-last-session] library holds a session saved at the same time or later: kept", { storedAt: stored.savedAt, savedAt: saved.savedAt });
    return null;
  }
  if (stored && sameSavedQueue(stored, saved)) {
    console.info("[parrot-last-session] library holds the same session: nothing to save", { savedAt: saved.savedAt });
    return null;
  }
  return createParrotOp(
    "setting.set",
    { key: lastSessionSettingKey(scope), value: JSON.stringify(saved) },
    { id: ctx.newId(), createdAt: new Date(ctx.now).toISOString() }
  );
};

/** `lastSessionOp` over the session the library behind `query` holds. */
export const planParrotLastSession = async (
  query: ParrotLibraryQuery,
  scope: Pick<ViewingScope, "prefix">,
  saved: SavedQueue,
  ctx: { now: number; newId: () => string }
): Promise<ParrotLibraryOp | null> => lastSessionOp(await readParrotLastSession(query, scope), scope, saved, ctx);

/** When the device's session goes to the library: a pause that lasts, the app hidden or going away. */
export type LastSessionPublisher = {
  /** The player started (a pending pause save is dropped) or paused (the session is saved once still paused after the delay). */
  playing: (playing: boolean) => void;
  /** Saves now (the app hidden, sent to the background, quitting). */
  flush: (why: string) => void;
  /** Drops a pending pause save (the page or screen goes away). */
  stop: () => void;
};

/**
 * Publishes the device's session (`current`) when the music pauses for `pauseDelayMs` or `flush` is called; never at
 * every song, since each save publishes the whole library. A session no newer than the library's (`synced`) or than the
 * last one published from here stays unsent: the next device then resumes whichever was saved last.
 */
export const createLastSessionPublisher = (deps: {
  current: () => SavedQueue | null;
  synced: () => SavedQueue | null;
  publish: (saved: SavedQueue, why: string) => Promise<unknown>;
  pauseDelayMs?: number;
  timers?: { set: (run: () => void, ms: number) => unknown; clear: (handle: unknown) => void };
  log?: (message: string, details?: Record<string, unknown>) => void;
}): LastSessionPublisher => {
  const log = deps.log ?? ((message, details) => console.info(`[parrot-last-session] ${message}`, details ?? {}));
  const timers = deps.timers ?? { set: (run, ms) => setTimeout(run, ms), clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>) };
  let pending: unknown = null;
  let publishedAt = 0;
  const cancel = () => {
    if (pending !== null) timers.clear(pending);
    pending = null;
  };
  const flush = (why: string) => {
    cancel();
    const saved = deps.current();
    if (!saved) return;
    const synced = deps.synced();
    if (synced && synced.savedAt >= saved.savedAt) return log("not publishing: the library holds a session saved at the same time or later", { why, savedAt: saved.savedAt, syncedAt: synced.savedAt });
    if (publishedAt >= saved.savedAt) return log("not publishing: this session was already published", { why, savedAt: saved.savedAt });
    publishedAt = saved.savedAt;
    log("publishing", { why, songs: saved.songs.length, position: saved.position, positionMs: Math.round(saved.positionMs), shuffle: saved.shuffle, repeat: saved.repeat, savedAt: saved.savedAt });
    deps.publish(saved, why).then(
      () => log("published", { why, savedAt: saved.savedAt }),
      (error: unknown) => {
        // A failed save may be tried again by the next pause.
        if (publishedAt === saved.savedAt) publishedAt = 0;
        log("publish failed", { why, error: error instanceof Error ? error.message : String(error) });
      }
    );
  };
  return {
    playing: (playing) => {
      cancel();
      if (!playing) pending = timers.set(() => flush("paused"), deps.pauseDelayMs ?? 3_000);
    },
    flush,
    stop: cancel,
  };
};

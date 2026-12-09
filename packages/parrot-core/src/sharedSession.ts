// The last listening session and the listening history, the same on every device (PAR-HOME-01, PAR-HOME-02; Chris
// 2026-12-04: "Resume isn't device specific"; Chris 2026-12-08: "the content of the sections should be account wide,
// not client specific"). Each device keeps its own copy of both as it plays (lastQueue.ts, history.ts); on a pause, the
// app going to the background or quitting, they are written into the user's end-to-end encrypted library as two
// settings per profile (ACCT-SQUAD-02). Every device's "Jump back in" resumes whichever session is newer by `savedAt`,
// and its "Jump back in", "Recently played" and "Your artists" show its own history merged with the library's.
import { createParrotOp, type ParrotLibraryOp } from "@space/parrot-library-db-definition/ops";
import { mergeHistories, parseHistory, sameHistory, type ListeningHistory } from "./history";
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

/** The `settings` key holding a profile's listening history (PAR-HOME-02); the main profile's is unprefixed. */
export const listeningHistorySettingKey = (scope: Pick<ViewingScope, "prefix">): string => `${scope.prefix}listening_history`;

/** A stored history; null when none was saved, it was cleared (empty value), or it is unreadable. */
const storedHistory = (value: string | null | undefined): ListeningHistory | null => {
  const history = parseHistory(value);
  return history.albums.length > 0 ? history : null;
};

/** The profile's listening history as the library holds it, every device's plays merged; null when there is none. */
export const readParrotListeningHistory = async (query: ParrotLibraryQuery, scope: Pick<ViewingScope, "prefix">): Promise<ListeningHistory | null> => {
  const rows = await query<{ value: string | null }>(LAST_SESSION_SQL, [listeningHistorySettingKey(scope)]);
  return storedHistory(rows[0]?.value);
};

/** `readParrotListeningHistory` for a library read synchronously (the web page's in-memory SQLite). */
export const readParrotListeningHistoryNow = (all: <T>(sql: string, params: unknown[]) => T[], scope: Pick<ViewingScope, "prefix">): ListeningHistory | null => {
  const rows = all<{ value: string | null }>(LAST_SESSION_SQL, [listeningHistorySettingKey(scope)]);
  return storedHistory(rows[0]?.value);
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

/**
 * The op saving this device's history (`local`) into the profile's history in the library (`stored`): the two merged
 * (`mergeHistories`), so another device's plays stay. Null when the merge adds nothing to what the library holds.
 */
export const listeningHistoryOp = (
  stored: ListeningHistory | null,
  scope: Pick<ViewingScope, "prefix">,
  local: ListeningHistory,
  ctx: { now: number; newId: () => string }
): ParrotLibraryOp | null => {
  const merged = mergeHistories(local, stored);
  if (merged.albums.length === 0 || (stored && sameHistory(merged, stored))) {
    console.info("[parrot-listening-history] library holds every play of this device: nothing to save", { albums: stored?.albums.length ?? 0 });
    return null;
  }
  console.info("[parrot-listening-history] saving the merged history", { albums: merged.albums.length, stored: stored?.albums.length ?? 0, newest: merged.albums[0]?.albumId });
  return createParrotOp("setting.set", { key: listeningHistorySettingKey(scope), value: JSON.stringify(merged) }, { id: ctx.newId(), createdAt: new Date(ctx.now).toISOString() });
};

/** Home's state for one profile (PAR-HOME-02): its last session and its history; null for a part there is none of. */
export type ParrotHome = { session: SavedQueue | null; history: ListeningHistory | null };

/** The ops saving `home` over what the library holds (`stored`), in one save: none when the library already holds it. */
export const parrotHomeOps = (stored: ParrotHome, scope: Pick<ViewingScope, "prefix">, home: ParrotHome, ctx: { now: number; newId: () => string }): ParrotLibraryOp[] => {
  const ops: ParrotLibraryOp[] = [];
  const session = home.session ? lastSessionOp(stored.session, scope, home.session, ctx) : null;
  if (session) ops.push(session);
  const history = home.history ? listeningHistoryOp(stored.history, scope, home.history, ctx) : null;
  if (history) ops.push(history);
  return ops;
};

/** `parrotHomeOps` over what the library behind `query` holds. */
export const planParrotHome = async (query: ParrotLibraryQuery, scope: Pick<ViewingScope, "prefix">, home: ParrotHome, ctx: { now: number; newId: () => string }): Promise<ParrotLibraryOp[]> =>
  parrotHomeOps({ session: await readParrotLastSession(query, scope), history: await readParrotListeningHistory(query, scope) }, scope, home, ctx);

/** When the device's session and history go to the library: a pause that lasts, the app hidden or going away. */
export type HomePublisher = {
  /** The player started (a pending pause save is dropped) or paused (Home is saved once still paused after the delay). */
  playing: (playing: boolean) => void;
  /** Saves now (the app hidden, sent to the background, quitting). */
  flush: (why: string) => void;
  /** Drops a pending pause save (the page or screen goes away). */
  stop: () => void;
};

/**
 * Publishes the device's session (`current`) and history (`history`) when the music pauses for `pauseDelayMs` or
 * `flush` is called; never at every song, since each save publishes the whole library. A session no newer than the
 * library's (`synced`) or than the last one published from here stays unsent: the next device then resumes whichever
 * was saved last. The history is sent when merging it adds something to the library's (`syncedHistory`) and that
 * merge was not already published from here.
 */
export const createHomePublisher = (deps: {
  current: () => SavedQueue | null;
  synced: () => SavedQueue | null;
  history: () => ListeningHistory;
  syncedHistory: () => ListeningHistory | null;
  publish: (home: ParrotHome, why: string) => Promise<unknown>;
  pauseDelayMs?: number;
  timers?: { set: (run: () => void, ms: number) => unknown; clear: (handle: unknown) => void };
  log?: (message: string, details?: Record<string, unknown>) => void;
}): HomePublisher => {
  const log = deps.log ?? ((message, details) => console.info(`[parrot-home-publish] ${message}`, details ?? {}));
  const timers = deps.timers ?? { set: (run, ms) => setTimeout(run, ms), clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>) };
  let pending: unknown = null;
  let publishedAt = 0;
  let publishedHistory = "";
  const cancel = () => {
    if (pending !== null) timers.clear(pending);
    pending = null;
  };
  // The session to send, or null with the reason it stays.
  const sessionToSend = (why: string): SavedQueue | null => {
    const saved = deps.current();
    if (!saved) return null;
    const synced = deps.synced();
    if (synced && synced.savedAt >= saved.savedAt) {
      log("session not published: the library holds one saved at the same time or later", { why, savedAt: saved.savedAt, syncedAt: synced.savedAt });
      return null;
    }
    if (publishedAt >= saved.savedAt) {
      log("session not published: it was already published", { why, savedAt: saved.savedAt });
      return null;
    }
    return saved;
  };
  // The history to send (this device's own; the save merges it again over the library's), or null.
  const historyToSend = (why: string): { history: ListeningHistory; key: string } | null => {
    const local = deps.history();
    const synced = deps.syncedHistory();
    const merged = mergeHistories(local, synced);
    if (merged.albums.length === 0) return null;
    if (synced && sameHistory(merged, synced)) {
      log("history not published: the library holds every play of this device", { why, albums: synced.albums.length });
      return null;
    }
    const key = JSON.stringify(merged);
    if (key === publishedHistory) {
      log("history not published: it was already published", { why, albums: merged.albums.length });
      return null;
    }
    return { history: local, key };
  };
  const flush = (why: string) => {
    cancel();
    const session = sessionToSend(why);
    const history = historyToSend(why);
    if (!session && !history) return log("nothing to publish", { why });
    if (session) publishedAt = session.savedAt;
    if (history) publishedHistory = history.key;
    log("publishing", {
      why,
      session: session ? { songs: session.songs.length, position: session.position, positionMs: Math.round(session.positionMs), shuffle: session.shuffle, repeat: session.repeat, savedAt: session.savedAt } : null,
      historyAlbums: history ? history.history.albums.length : null,
    });
    deps.publish({ session, history: history?.history ?? null }, why).then(
      () => log("published", { why, savedAt: session?.savedAt ?? null, history: history !== null }),
      (error: unknown) => {
        // A failed save may be tried again by the next pause.
        if (session && publishedAt === session.savedAt) publishedAt = 0;
        if (history && publishedHistory === history.key) publishedHistory = "";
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

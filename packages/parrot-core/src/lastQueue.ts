// The last listening session on this device (PAR-HOME-01, PAR-HOME-02): the whole play queue as it stood (its songs
// in play order, the order they were queued in, the song playing and how far in, shuffle and repeat), kept next to the
// listening history per profile (ACCT-SQUAD-02). On a pause it is also saved into the encrypted library and the newer
// of the two is the one resumed (sharedSession.ts), so every device picks up where the last one stopped. Home's "Jump
// back in" shows its song and Resume puts the same queue back. Pure, so every surface and its tests read it the same way.
import { HISTORY_POSITION_EVERY_MS, historyStorageKey, homeAlbumStart, profileHistoryStorageKey, type HistoryAlbum, type HomeJumpButton, type HomeNowPlaying } from "./history";
import { currentEntry, emptyQueue, type PlayQueue, type QueueEntry, type RepeatMode } from "./queue";

export type SavedQueue = {
  version: 1;
  /** The songs' ids in play order: `songs[position]` was playing, the ones before it had played. */
  songs: string[];
  /** The same songs in the order they were queued (indices into `songs`), which shuffle off goes back to. */
  queued: number[];
  position: number;
  shuffle: boolean;
  repeat: RepeatMode;
  /** How far into `songs[position]` it was, in ms. */
  positionMs: number;
  savedAt: number;
};

/** Where a computer or browser kept one account's last queue before profiles, next to its history (`historyStorageKey`). */
export const queueStorageKey = (userId: string): string => `parrot.queue.${userId}`;

/** Where a device keeps one profile's last queue (ACCT-PROF-01), next to its history (`profileHistoryStorageKey`). */
export const profileQueueStorageKey = (userId: string, profileId: string): string => `parrot.queue.${userId}.${profileId}`;

/** Where one profile's Home (its history and last queue) lives in localStorage, and whether it may adopt the account's. */
export type ProfileHomeKeys = { history: string; queue: string; isMain: boolean };

/**
 * ACCT-SQUAD-02: each profile's own history and last queue on the desktop and in the browser. With no profile known
 * (a first start offline, a preview without profiles) the account's keys, which the main profile adopts later.
 */
export const profileHomeKeys = (userId: string, profile: { id: string; isMain: boolean } | null): ProfileHomeKeys =>
  profile
    ? { history: profileHistoryStorageKey(userId, profile.id), queue: profileQueueStorageKey(userId, profile.id), isMain: profile.isMain }
    : { history: historyStorageKey(userId), queue: queueStorageKey(userId), isMain: false };

const REPEAT_MODES: readonly RepeatMode[] = ["off", "all", "one"];

/** The saved queue read back from storage; null for nothing saved or anything unreadable. */
export const parseSavedQueue = (raw: string | null | undefined): SavedQueue | null => {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<SavedQueue> | null;
    if (!value || value.version !== 1 || !Array.isArray(value.songs) || value.songs.length === 0) return null;
    if (!value.songs.every((id) => typeof id === "string")) return null;
    const position = typeof value.position === "number" && Number.isInteger(value.position) ? value.position : -1;
    if (position < 0 || position >= value.songs.length) return null;
    const count = value.songs.length;
    const queued =
      Array.isArray(value.queued) &&
      value.queued.length === count &&
      new Set(value.queued).size === count &&
      value.queued.every((index) => Number.isInteger(index) && index >= 0 && index < count)
        ? value.queued
        : value.songs.map((_, index) => index);
    return {
      version: 1,
      songs: value.songs,
      queued,
      position,
      shuffle: value.shuffle === true,
      repeat: REPEAT_MODES.includes(value.repeat as RepeatMode) ? (value.repeat as RepeatMode) : "off",
      positionMs: typeof value.positionMs === "number" && value.positionMs > 0 ? value.positionMs : 0,
      savedAt: typeof value.savedAt === "number" ? value.savedAt : 0,
    };
  } catch {
    return null;
  }
};

/**
 * The queue to save after the player's queue changed. An empty queue (stopped, cleared, a refused stream) keeps the
 * session saved before, so Home still offers it. The position carries over while the same song plays on in the same
 * session: songs added, shuffle or repeat turned on or off around it, or the session restored with songs left out (the
 * new songs hold all the saved ones, or the saved ones hold all the new ones). Another song, or the same song started
 * again in a new queue (its album, Start listening), starts at 0; the position cadence fills it in.
 */
export const rememberQueue = <T>(previous: SavedQueue | null, queue: PlayQueue<T>, idOf: (track: T) => string, now: number): SavedQueue | null => {
  const current = currentEntry(queue);
  if (!current) return previous;
  const songs = queue.entries.map((entry) => idOf(entry.track));
  const indexOf = new Map(queue.entries.map((entry, index) => [entry.key, index]));
  const queued = queue.queued.map((entry) => indexOf.get(entry.key)).filter((index): index is number => index !== undefined);
  const sameSong = previous !== null && previous.songs[previous.position] === idOf(current.track);
  const sameSession = sameSong && (holdsAll(songs, previous.songs) || holdsAll(previous.songs, songs));
  if (sameSong && !sameSession) console.info("[parrot-last-queue] same song in a new queue: its place starts at 0", { trackId: idOf(current.track), songs: songs.length });
  const next: SavedQueue = {
    version: 1,
    songs,
    queued: queued.length === songs.length ? queued : songs.map((_, index) => index),
    position: queue.position,
    shuffle: queue.shuffle,
    repeat: queue.repeat,
    positionMs: sameSession ? previous.positionMs : 0,
    savedAt: now,
  };
  if (previous && sameSavedQueue(previous, next)) return previous;
  return next;
};

const holdsAll = (songs: readonly string[], others: readonly string[]): boolean => {
  const set = new Set(songs);
  return others.every((id) => set.has(id));
};

/**
 * The queue to save from the phone's native player (`AudioPlayback.getQueue()`): its songs in list order (`ids`, the
 * order they were queued in), the order it plays them (`order`, indices into `ids`: the shuffle order with shuffle on,
 * the list order with it off) and the song playing (`index`, into `ids`). The whole queue is kept, the songs already
 * played too, so Resume puts Previous back as it was and a shuffled queue keeps its order. An order that is not one
 * place per song falls back to the list order. Null-safe: nothing playing keeps the session saved before.
 */
export const rememberPlayerQueue = (
  previous: SavedQueue | null,
  player: { ids: readonly string[]; order: readonly number[]; index: number; shuffle: boolean; repeat: RepeatMode; positionMs: number },
  now: number,
): SavedQueue | null => {
  const count = player.ids.length;
  if (count === 0 || !Number.isInteger(player.index) || player.index < 0 || player.index >= count) return previous;
  const fits = isPermutation(player.order, count);
  if (!fits) console.warn("[parrot-last-queue] player order does not fit its songs: saved in list order", { songs: count, order: player.order.length });
  const order = fits ? player.order : player.ids.map((_, index) => index);
  const placeOf = new Array<number>(count);
  order.forEach((listIndex, place) => {
    placeOf[listIndex] = place;
  });
  const next: SavedQueue = {
    version: 1,
    songs: order.map((listIndex) => player.ids[listIndex]),
    queued: player.ids.map((_, listIndex) => placeOf[listIndex]),
    position: placeOf[player.index],
    shuffle: player.shuffle,
    repeat: player.repeat,
    positionMs: Math.max(0, player.positionMs),
    savedAt: now,
  };
  if (previous && sameSavedQueue(previous, next)) return previous;
  return next;
};

/** True when `order` holds every index below `count` exactly once. */
const isPermutation = (order: readonly number[], count: number): boolean => {
  if (order.length !== count) return false;
  const seen = new Set<number>();
  for (const index of order) {
    if (!Number.isInteger(index) || index < 0 || index >= count || seen.has(index)) return false;
    seen.add(index);
  }
  return true;
};

/**
 * The restored queue as a list-and-order player takes it (the phone's native player, `AudioPlayback.setQueue`): the
 * songs in the order they were queued, the one to start on (an index into them), and with shuffle on the play order as
 * indices into them, so the player keeps it and draws nothing; with shuffle off no order (the list is the play order).
 * The songs before the restored one stay loaded, so Previous goes back through them.
 */
export const playerQueueOf = <T>(restored: RestoredQueue<T>): { tracks: T[]; start: number; order: number[] | undefined } => {
  const { entries, queued, position, shuffle } = restored.queue;
  const listIndex = new Map(queued.map((entry, index) => [entry, index]));
  const tracks = queued.map((entry) => entry.track);
  const start = listIndex.get(entries[position]!) ?? 0;
  const order = shuffle ? entries.map((entry) => listIndex.get(entry) ?? -1) : undefined;
  return { tracks, start, order: order && isPermutation(order, tracks.length) ? order : undefined };
};

/** Whether two sessions hold the same songs, order, place, shuffle and repeat (their `savedAt` aside). */
export const sameSavedQueue = (a: SavedQueue, b: SavedQueue): boolean =>
  a.position === b.position &&
  a.shuffle === b.shuffle &&
  a.repeat === b.repeat &&
  a.positionMs === b.positionMs &&
  a.songs.length === b.songs.length &&
  a.songs.every((id, index) => id === b.songs[index]) &&
  a.queued.every((index, at) => index === b.queued[at]);

/** The saved queue with how far into its song it got (the position cadence, a pause); unchanged for another song. */
export const rememberPosition = (saved: SavedQueue | null, trackId: string, positionMs: number, now: number): SavedQueue | null => {
  if (!saved || saved.songs[saved.position] !== trackId) return saved;
  const ms = Math.max(0, Math.round(positionMs));
  if (ms === saved.positionMs) return saved;
  return { ...saved, positionMs: ms, savedAt: now };
};

/** The saved queue put back on the songs still in the library: the queue to load, its song and where it starts. */
export type RestoredQueue<T> = { queue: PlayQueue<T>; track: T; startMs: number };

/**
 * The saved queue on today's library (`tracks`): songs no longer in it are left out. When the song that was playing is
 * gone, the next song still there plays from its start (else the one before it). Null when no song is left, so Home
 * falls back to "Start listening". The entries' keys start at `nextKey`.
 */
export const restoreQueue = <T extends { id: string }>(saved: SavedQueue | null, tracks: readonly T[], nextKey = 0): RestoredQueue<T> | null => {
  if (!saved) return null;
  const byId = new Map(tracks.map((track) => [track.id, track]));
  const kept: number[] = [];
  const entryAt = new Map<number, QueueEntry<T>>();
  for (const [index, id] of saved.songs.entries()) {
    const track = byId.get(id);
    if (!track) continue;
    entryAt.set(index, { key: nextKey + kept.length, track });
    kept.push(index);
  }
  if (kept.length === 0) return null;
  const at =
    kept.indexOf(saved.position) >= 0
      ? kept.indexOf(saved.position)
      : kept.findIndex((index) => index > saved.position) >= 0
        ? kept.findIndex((index) => index > saved.position)
        : kept.length - 1;
  const entries = kept.map((index) => entryAt.get(index)!);
  const queued = saved.queued.map((index) => entryAt.get(index)).filter((entry): entry is QueueEntry<T> => entry !== undefined);
  const queue: PlayQueue<T> = {
    ...emptyQueue<T>(),
    entries,
    queued: queued.length === entries.length ? queued : entries,
    position: at,
    shuffle: saved.shuffle,
    repeat: saved.repeat,
    nextKey: nextKey + entries.length,
  };
  return { queue, track: entries[at]!.track, startMs: kept[at] === saved.position ? saved.positionMs : 0 };
};

/**
 * Home's "Jump back in" card (PAR-HOME-01), the same on the desktop and in the browser. `session`: the last listening
 * session's song, with its button. While the player holds a song of the library the card follows it (`button.live`:
 * Pause while it plays, else Resume where it stands, and pressing it pauses or continues), unless it is paused and the
 * saved queue is not its own: another song, or the same song elsewhere (`OWN_PLACE_MS`). The saved queue is the newer
 * of this device's and the library's (`newerSavedQueue`) and this device rewrites its own at each pause, so such a
 * queue was saved later on another device and wins. Otherwise it offers the saved queue (`restored`); a device whose
 * history predates the saved queue offers the last album's song (`entry`).
 * `start`: nothing played here, the library's first album ("Start listening").
 */
export type HomeJump<T, A> =
  | { kind: "session"; track: T; button: HomeJumpButton; restored: RestoredQueue<T> | null; entry: HistoryAlbum | null }
  | { kind: "start"; album: A };

/**
 * The card's heading (PAR-HOME-01), on every device: "Now playing" while its song plays (its button is Pause), "Jump
 * back in" once paused or with nothing loaded (its button is Resume or Play), "Start listening" before anything played.
 */
export type HomeJumpHeading = "nowPlaying" | "jumpBackIn" | "startListening";

export const homeJumpHeading = (jump: HomeJump<unknown, unknown>): HomeJumpHeading =>
  jump.kind === "start" ? "startListening" : jump.button.kind === "pause" ? "nowPlaying" : "jumpBackIn";

/**
 * How far a paused player may stand from the saved place and still be the device that saved it: the desktop and the
 * browser save the place every `HISTORY_POSITION_EVERY_MS` while it moves, so a short seek while paused is not saved.
 */
const OWN_PLACE_MS = HISTORY_POSITION_EVERY_MS + 1_000;

export const homeJump = <T extends { id: string; albumId: string; disc: number; number: number | null; title: string }, A extends { id: string }>(
  view: { jump: { album: A; entry: HistoryAlbum | null } | null },
  saved: SavedQueue | null,
  tracks: readonly T[],
  now: HomeNowPlaying | null,
): HomeJump<T, A> | null => {
  const live = now ? tracks.find((track) => track.id === now.trackId) : undefined;
  const restored = now?.playing && live ? null : restoreQueue(saved, tracks);
  const elsewhere = restored !== null && (restored.track.id !== now?.trackId || Math.abs(restored.startMs - now.positionMs) > OWN_PLACE_MS);
  if (now && live && (now.playing || !elsewhere)) {
    const kind = now.playing ? "pause" : now.positionMs >= 1000 ? "resume" : "play";
    return { kind: "session", track: live, button: { kind, trackId: live.id, positionMs: now.positionMs, live: true }, restored: null, entry: null };
  }
  if (restored) {
    const button: HomeJumpButton = { kind: restored.startMs >= 1000 ? "resume" : "play", trackId: restored.track.id, positionMs: restored.startMs, live: false };
    return { kind: "session", track: restored.track, button, restored, entry: null };
  }
  const jump = view.jump;
  if (!jump) return null;
  if (jump.entry) {
    const start = homeAlbumStart(tracks, jump.album.id, jump.entry, false);
    const track = start.tracks[start.index];
    if (track) {
      const button: HomeJumpButton = { kind: start.startMs >= 1000 ? "resume" : "play", trackId: track.id, positionMs: start.startMs, live: false };
      return { kind: "session", track, button, restored: null, entry: jump.entry };
    }
  }
  return { kind: "start", album: jump.album };
};

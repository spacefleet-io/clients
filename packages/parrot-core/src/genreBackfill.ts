/**
 * Genres for albums already in the library (PAR-GENRE-01): an album imported before the catalog's votes, or tagged only
 * with a placeholder such as "Music", holds no genre. The desktop app asks our metadata service for each such album
 * (by its id, else by artist and title) and stores its top three votes through the library's normal save, so every
 * device shows them. Never an album whose genre the user set, never a file genre the catalog or the user gave; the
 * album's songs that hold no genre of their own (a placeholder) take the album's text, as an album edit does.
 */
import type { MusicAlbum, MusicAlbumsQuery } from "@space/shared/api";
import { createParrotOp, type AlbumRow, type ParrotLibraryOp, type TrackRow } from "@space/parrot-library-db-definition";
import type { ParrotAutoLyricsOnError, ParrotCanSpend } from "./autoLyrics";
import { PARROT_COPY_CHANGES_BATCH, PARROT_COPY_CHANGES_GAP_MS, parrotAlbumPayload } from "./copyChanges";
import { joinParrotGenres, tidyParrotGenres, type ParrotGenreIndex } from "./genres";
import type { ParrotLibraryQuery } from "./manage";

/**
 * What this device remembers (on the device only): the albums the catalog copy `version` answered with no votes or
 * no matching album, so they are not asked again until a new copy lands.
 */
export type ParrotGenreBackfillMemory = { version: string | null; tried: string[] };

export type ParrotGenreBackfillReport = {
  /** Albums with no genre the user did not set, not remembered as tried under this copy. */
  candidates: number;
  /** Albums that got the catalog's votes. */
  filled: number;
  /** Songs that got their album's new genre (their own was a placeholder). */
  songsFilled: number;
  /** Found, but nobody voted genres for the album nor its artist. */
  noVotes: number;
  /** No album with this id, or none whose title and artist match. */
  noMatch: number;
  /** Remembered as answered with nothing under this copy: not asked. */
  skipped: number;
  failed: number;
  stopped: boolean;
};

export type ParrotGenreBackfillArgs = {
  /** Read fresh for each album, so an album edited or deleted meanwhile is left alone. */
  query: () => ParrotLibraryQuery;
  /** The catalog's genre list: its votes are tidied against it, and its version keys the memory. */
  index: ParrotGenreIndex;
  /** One album's lookup (`musicAlbums`). */
  albums: (question: MusicAlbumsQuery) => Promise<{ results: MusicAlbum[] }>;
  /** Keeps a batch of ops in the library (publishes it); a refusal stops the pass. */
  publish: (ops: ParrotLibraryOp[]) => Promise<boolean>;
  memory: { read: () => ParrotGenreBackfillMemory; write: (next: ParrotGenreBackfillMemory) => void };
  /** Shared with the lyrics pass (`parrotAutoLyricsOnError`): a 503 pause is waited out, no ticket stops the pass. */
  onError: ParrotAutoLyricsOnError;
  /** The ticket floor: false stops the pass before its next lookup. */
  canSpend?: ParrotCanSpend;
  now: () => number;
  newId: () => string;
  sleep: (ms: number) => Promise<void>;
  /** Stops the pass between albums (sign-out, app quit); the next pass asks again. */
  signal?: AbortSignal;
  /** Progress lines ("[genres] backfill …" on the desktop). */
  log?: (line: string) => void;
  gapMs?: number;
  batchSize?: number;
};

/** The row as SQLite reads it: `genre_edited` is 0 or 1 there, not the op's boolean. */
type Candidate = Omit<AlbumRow, "genreEdited"> & { genreEdited: number; artistName: string | null };

const ALBUM_SQL = `SELECT al.id, al.title, al.album_artist_id AS albumArtistId, al.year, al.kind,
  al.music_id AS musicId, al.music_edition_id AS musicEditionId, al.cover_object_key AS coverObjectKey,
  al.cover_thumb_object_key AS coverThumbObjectKey, al.created_at AS createdAt, al.genre, al.genre_edited AS genreEdited,
  ar.name AS artistName
  FROM albums al LEFT JOIN artists ar ON ar.id = al.album_artist_id`;

/** Songs that may take their album's genre: not set by the user, holding a text (a NULL one already shows the album's). */
const SONG_SQL = `SELECT id, album_id AS albumId, disc, number, title, artist_id AS artistId, duration_ms AS durationMs,
  music_id AS musicId, year, genre FROM tracks WHERE genre_edited = 0 AND genre IS NOT NULL`;

const hasNoGenre = (genre: string | null | undefined, index: ParrotGenreIndex) => tidyParrotGenres(genre, index).length === 0;

const candidate = async (query: ParrotLibraryQuery, id: string) => (await query<Candidate>(`${ALBUM_SQL} WHERE al.id = ?`, [id]))[0] ?? null;

const placeholderSongs = async (query: ParrotLibraryQuery, albumId: string, index: ParrotGenreIndex) =>
  (await query<TrackRow>(`${SONG_SQL} AND album_id = ? ORDER BY disc, number`, [albumId])).filter((t) => hasNoGenre(t.genre, index));

/** A name compared loosely: no accents, no case, letters and digits only ("Hybrid Theory!" is "hybridtheory"). */
const fold = (text: string | null | undefined) =>
  (text ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");

/** The lookup's answer for `album`: the one with its id, else (no id) one whose title and an artist match its own. */
const pick = (album: Candidate, results: readonly MusicAlbum[]): MusicAlbum | undefined => {
  if (album.musicId) return results.find((r) => r.id?.toLowerCase() === album.musicId?.toLowerCase());
  const title = fold(album.title);
  const artist = fold(album.artistName);
  return results.find((r) => fold(r.title) === title && [r.artist, ...(r.artists ?? [])].some((a) => fold(a.name) === artist));
};

/** Runs one pass over the library's albums with no genre; resolves with what it did. */
export const runParrotGenreBackfill = async (args: ParrotGenreBackfillArgs): Promise<ParrotGenreBackfillReport> => {
  const report: ParrotGenreBackfillReport = { candidates: 0, filled: 0, songsFilled: 0, noVotes: 0, noMatch: 0, skipped: 0, failed: 0, stopped: false };
  const log = args.log ?? (() => {});
  const { index } = args;
  const remembered = args.memory.read();
  // A new catalog copy may have votes for albums that had none: ask them all again.
  const tried = new Set(remembered.version === index.version ? remembered.tried : []);
  const rows = await args.query()<Candidate>(`${ALBUM_SQL} WHERE al.genre_edited = 0 ORDER BY al.title COLLATE NOCASE, al.id`);
  const empty = rows.filter((album) => hasNoGenre(album.genre, index));
  const todo = empty.filter((album) => !tried.has(album.id));
  report.skipped = empty.length - todo.length;
  report.candidates = todo.length;
  log(`start: ${empty.length} of ${rows.length} albums not given a genre by the user hold none, ${todo.length} to ask (${report.skipped} answered before, copy ${index.version ?? "none"})`);

  const remember = () => args.memory.write({ version: index.version, tried: [...tried] });
  const gapMs = args.gapMs ?? PARROT_COPY_CHANGES_GAP_MS;
  const batchSize = Math.max(1, args.batchSize ?? PARROT_COPY_CHANGES_BATCH);
  const meta = () => ({ id: args.newId(), createdAt: new Date(args.now()).toISOString() });
  let pending: ParrotLibraryOp[] = [];
  let pendingAlbums = 0;
  const flush = async () => {
    if (pending.length === 0) return true;
    const ops = pending;
    pending = [];
    pendingAlbums = 0;
    log(`publishing ${ops.length} changes`);
    return args.publish(ops);
  };
  const stop = async (why: string) => {
    report.stopped = true;
    remember();
    log(`stopped (${why}): ${JSON.stringify(report)}`);
    return report;
  };

  let first = true;
  let failedInARow = 0;
  for (const listed of todo) {
    if (!first) await args.sleep(gapMs);
    first = false;
    if (args.signal?.aborted) return stop("aborted");
    if (args.canSpend && !(await args.canSpend())) return stop("ticket floor");
    // Read again: an album given a genre or deleted meanwhile is left alone.
    const album = await candidate(args.query(), listed.id);
    if (!album || album.genreEdited || !hasNoGenre(album.genre, index)) continue;
    let found: MusicAlbum | undefined;
    try {
      const { results } = await args.albums({ artist: album.artistName ?? "", album: album.title, ...(album.musicId ? { id: album.musicId } : {}), limit: 1 });
      found = pick(album, results);
    } catch (error) {
      report.failed += 1;
      failedInARow += 1;
      log(`lookup failed for "${album.title}" (${failedInARow} in a row)`);
      const next = args.onError(error, failedInARow);
      if (next.kind === "stop") return stop("lookup error");
      if (next.kind === "wait") await args.sleep(next.ms);
      continue;
    }
    failedInARow = 0;
    if (!found) {
      report.noMatch += 1;
      tried.add(album.id);
      log(`no match for "${album.artistName ?? ""} – ${album.title}"`);
      continue;
    }
    const text = joinParrotGenres(tidyParrotGenres((found.genres ?? []).join(";"), index));
    if (!text) {
      report.noVotes += 1;
      tried.add(album.id);
      log(`no votes for "${album.artistName ?? ""} – ${album.title}"`);
      continue;
    }
    const songs = await placeholderSongs(args.query(), album.id, index);
    pending.push(createParrotOp("album.upsert", { ...parrotAlbumPayload(album), genre: text }, meta()));
    for (const song of songs) pending.push(createParrotOp("track.upsert", { ...song, genre: text }, meta()));
    report.filled += 1;
    report.songsFilled += songs.length;
    log(`filled "${album.artistName ?? ""} – ${album.title}" with "${text}" (${songs.length} songs)`);
    pendingAlbums += 1;
    if (pendingAlbums >= batchSize && !(await flush())) return stop("publish refused");
  }
  if (!(await flush())) return stop("publish refused");
  remember();
  log(`done: ${JSON.stringify(report)}`);
  return report;
};

/**
 * The pass's ops planned again on `query`'s library (another device published meanwhile): an album deleted, given a
 * genre by the user or holding a genre now is left out with its songs; each op takes the current row with the new
 * genre, and a song keeps a genre given to it meanwhile.
 */
export const rebaseParrotGenreBackfillOps = async (query: ParrotLibraryQuery, ops: readonly ParrotLibraryOp[], index: ParrotGenreIndex): Promise<ParrotLibraryOp[]> => {
  const rebased: ParrotLibraryOp[] = [];
  const kept = new Set<string>();
  for (const op of ops) {
    if (op.type !== "album.upsert") continue;
    const current = await candidate(query, op.payload.id);
    if (!current || current.genreEdited || !hasNoGenre(current.genre, index)) continue;
    kept.add(current.id);
    rebased.push({ ...op, payload: { ...parrotAlbumPayload(current), genre: op.payload.genre ?? null } });
  }
  for (const op of ops) {
    if (op.type !== "track.upsert" || !kept.has(op.payload.albumId)) continue;
    const [current] = await query<TrackRow>(`${SONG_SQL} AND id = ?`, [op.payload.id]);
    if (!current || current.albumId !== op.payload.albumId || !hasNoGenre(current.genre, index)) continue;
    rebased.push({ ...op, payload: { ...current, genre: op.payload.genre ?? null } });
  }
  return rebased;
};

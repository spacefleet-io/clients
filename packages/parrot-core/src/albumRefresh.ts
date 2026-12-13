/**
 * PAR-LIB-12: the user refreshes one album's song list from our music library, from the album page's "…" menu. The
 * album is looked up (by its music id when it has one, else by its exact title and artist), and the found song list
 * is stored as the album's track list, so the songs the user lacks or deleted show greyed on its page (PAR-LIB-05).
 * Only the track list changes, plus the music id of an album that had none: the album's title, year, cover and the
 * user's hand edits stay as they are (the daily copy refresh, PAR-COPY-01, owns those).
 */
import type { MusicAlbum, MusicAlbumsQuery } from "@space/shared/api";
import { foldSearchText } from "@space/shared/fuzzySearch";
import { createParrotOp, parseParrotTracklist, type ParrotLibraryOp } from "@space/parrot-library-db-definition";
import { heldParrotAlbum, parrotAlbumPayload, parrotListedFromMusic, sameParrotListed, type HeldParrotAlbum } from "./copyChanges";
import type { ParrotLibraryQuery } from "./manage";

export type ParrotAlbumRefreshOutcome = "refreshed" | "unchanged" | "not-found" | "failed";

export type ParrotAlbumRefreshResult = {
  outcome: ParrotAlbumRefreshOutcome;
  /** Songs on the found list (0 when nothing was found). */
  songs: number;
};

export type ParrotAlbumRefreshArgs = {
  query: ParrotLibraryQuery;
  albumId: string;
  albums: (question: MusicAlbumsQuery) => Promise<{ results: MusicAlbum[] }>;
  /** Keeps the ops in the library (publishes them); false means they were not kept. */
  publish: (ops: ParrotLibraryOp[]) => Promise<boolean>;
  now: () => number;
  newId: () => string;
  log?: (message: string, detail?: Record<string, unknown>) => void;
};

/** Candidates asked for when the album has no music id: editions and namesakes come back together. */
const TITLE_CANDIDATES = 5;

const nameKey = (value: string | null | undefined) =>
  foldSearchText(value ?? "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** The lookup's question for a held album: by its music id when it has one, else by its title and artist. */
export const parrotAlbumRefreshQuestion = (album: Pick<HeldParrotAlbum, "title" | "musicId" | "artistName">): MusicAlbumsQuery =>
  album.musicId
    ? { artist: album.artistName ?? "", album: album.title, id: album.musicId, limit: 1 }
    : { artist: album.artistName ?? "", album: album.title, limit: TITLE_CANDIDATES };

/**
 * The lookup's answer that is this album: the same music id, or, for an album with none, the first answer whose title
 * and artist name are the album's (case, accents and punctuation aside). A namesake by another artist is never taken.
 */
export const findParrotAlbumInMusic = (album: Pick<HeldParrotAlbum, "title" | "musicId" | "artistName">, results: readonly MusicAlbum[]) => {
  if (album.musicId) {
    const id = album.musicId.toLowerCase();
    return results.find((r) => r.id?.toLowerCase() === id) ?? null;
  }
  const title = nameKey(album.title);
  const artist = nameKey(album.artistName);
  if (!title) return null;
  return (
    results.find(
      (r) => nameKey(r.title) === title && [r.artist, ...(r.artists ?? [])].some((credit) => nameKey(credit?.name) === artist)
    ) ?? null
  );
};

/**
 * The ops that store the found song list on the album: one album upsert carrying the album's own row (its hand-edit
 * flags untouched), the new track list, and the found music id when the album had none. Empty when the found list is
 * empty or already stored and the id is unchanged.
 */
export const planParrotAlbumSongList = (album: HeldParrotAlbum, found: MusicAlbum, meta: () => { id: string; createdAt: string }): ParrotLibraryOp[] => {
  const listed = parrotListedFromMusic(found.tracks);
  if (listed.length === 0) return [];
  const musicId = album.musicId ?? found.id;
  if (sameParrotListed(parseParrotTracklist(album.tracklistJson), listed) && musicId === album.musicId) return [];
  return [createParrotOp("album.upsert", { ...parrotAlbumPayload({ ...album, musicId }), tracklist: listed }, meta())];
};

/**
 * The refresh's ops planned again on `query`'s library (a save or another device changed it since the lookup): each
 * album takes its current row with the found song list, and the found music id only if it still has none. An album
 * deleted meanwhile is left out.
 */
export const rebaseParrotAlbumSongListOps = async (query: ParrotLibraryQuery, ops: readonly ParrotLibraryOp[]): Promise<ParrotLibraryOp[]> => {
  const rebased: ParrotLibraryOp[] = [];
  for (const op of ops) {
    if (op.type !== "album.upsert") continue;
    const current = await heldParrotAlbum(query, op.payload.id);
    if (!current) continue;
    rebased.push({ ...op, payload: { ...parrotAlbumPayload({ ...current, musicId: current.musicId ?? op.payload.musicId }), tracklist: op.payload.tracklist ?? null } });
  }
  return rebased;
};

export const refreshParrotAlbumSongList = async (args: ParrotAlbumRefreshArgs): Promise<ParrotAlbumRefreshResult> => {
  const log = args.log ?? (() => {});
  const album = await heldParrotAlbum(args.query, args.albumId);
  if (!album) {
    log("album refresh: album not in library", { albumId: args.albumId });
    return { outcome: "not-found", songs: 0 };
  }
  const question = parrotAlbumRefreshQuestion(album);
  log("album refresh: looking up", { albumId: album.id, title: album.title, artist: album.artistName, musicId: album.musicId });
  let found: MusicAlbum | null;
  try {
    found = findParrotAlbumInMusic(album, (await args.albums(question)).results);
  } catch (error) {
    log("album refresh: lookup failed", { albumId: album.id, error: error instanceof Error ? error.message : String(error) });
    return { outcome: "failed", songs: 0 };
  }
  if (!found || found.tracks.length === 0) {
    log("album refresh: no match in our music library", { albumId: album.id, matched: Boolean(found) });
    return { outcome: "not-found", songs: 0 };
  }
  const songs = found.tracks.length;
  const meta = () => ({ id: args.newId(), createdAt: new Date(args.now()).toISOString() });
  const ops = planParrotAlbumSongList(album, found, meta);
  if (ops.length === 0) {
    log("album refresh: song list already up to date", { albumId: album.id, musicId: found.id, songs });
    return { outcome: "unchanged", songs };
  }
  let kept: boolean;
  try {
    kept = await args.publish(ops);
  } catch (error) {
    log("album refresh: publish failed", { albumId: album.id, error: error instanceof Error ? error.message : String(error) });
    return { outcome: "failed", songs };
  }
  log(kept ? "album refresh: song list stored" : "album refresh: publish refused", {
    albumId: album.id,
    musicId: found.id,
    songs,
    hadList: album.tracklistJson !== null,
  });
  return { outcome: kept ? "refreshed" : "failed", songs };
};

/**
 * Deleting and editing what is in the user's music library (PAR-LIB-03, PAR-LIB-04): pure planners that read the
 * library through a query function and return the ops to publish plus the stored objects to delete. Every app that
 * manages the library uses these, so a song, album or artist leaves (or changes) the same way everywhere.
 */
import type { MusicAlbum } from "@space/shared/api";
import { startStorageByTitle, type StorageByTitle } from "@space/shared/storageByTitle";
import {
  createParrotOp,
  parseParrotTracklist,
  PARROT_LIBRARY_SPLIT_FILES_SCHEMA_VERSION,
  type AlbumRow,
  type ArtistRow,
  type ParrotLibraryOp,
  type TrackRow,
} from "@space/parrot-library-db-definition";
import { parrotTrackByTitle } from "./importMatch";
import { ALBUM_TRACKLIST_SQL } from "./queries";
import { MAIN_VIEWING_SCOPE, scopeParrotOps, type ViewingScope } from "./profileScope";
import { planParrotSongFieldChanges } from "./songFieldChanges";
import { PARROT_BPM_DETECTOR_KEY, PARROT_BPM_DETECTOR_SQL, parrotBpmDetectorOf, parrotSongMoreOps, SONG_FIELD_TABLES_SQL, type ParrotSongMoreEdit } from "./songFields";

/**
 * Runs a read-only statement on the library file and returns its rows: synchronously (bun:sqlite, node:sqlite,
 * better-sqlite3 on the desktop) or as a promise (the phone's SQLite only runs async). The planners await either.
 */
export type ParrotLibraryQuery = <Row>(sql: string, params?: readonly (string | number | null)[]) => Row[] | Promise<Row[]>;

export type ParrotManageContext = {
  now: number;
  newId: () => string;
  /** The importer's ID scheme, so an artist or album typed by the user lands on the row an import would use. */
  ids: { artistId: (name: string) => string; albumId: (albumArtistId: string, title: string) => string };
  /** The profile editing: a song's values of its own fields land under its prefix, the rest is the account's (ACCT-SQUAD-02). */
  scope?: ViewingScope;
};

export type ParrotManageKind = "track" | "album" | "artist";
export type ParrotManageTarget = { kind: ParrotManageKind; id: string };

export type ParrotDeletePlan = {
  ops: ParrotLibraryOp[];
  /** Audio chunks of every removed song, both cover copies of every removed album and both photo copies of every removed artist: deleted from storage first. */
  objectKeys: string[];
  trackCount: number;
  albumCount: number;
};

const ALBUM_COLUMNS = `id, title, album_artist_id AS albumArtistId, year, kind, music_id AS musicId,
  music_edition_id AS musicEditionId, cover_object_key AS coverObjectKey, cover_thumb_object_key AS coverThumbObjectKey,
  created_at AS createdAt, genre, year_edited = 1 AS yearEdited, genre_edited = 1 AS genreEdited, edited = 1 AS edited`;
const TRACK_COLUMNS = `id, album_id AS albumId, disc, number, title, artist_id AS artistId, duration_ms AS durationMs,
  music_id AS musicId, year, genre, year_edited = 1 AS yearEdited, genre_edited = 1 AS genreEdited`;

const placeholders = (n: number) => Array.from({ length: n }, () => "?").join(", ");

const first = async <Row>(rows: Row[] | Promise<Row[]>): Promise<Row | null> => (await rows)[0] ?? null;
const albumRow = (query: ParrotLibraryQuery, id: string) => first(query<AlbumRow>(`SELECT ${ALBUM_COLUMNS} FROM albums WHERE id = ?`, [id]));
const trackRow = (query: ParrotLibraryQuery, id: string) => first(query<TrackRow>(`SELECT ${TRACK_COLUMNS} FROM tracks WHERE id = ?`, [id]));
const artistRow = (query: ParrotLibraryQuery, id: string) => first(query<ArtistRow>("SELECT id, music_id AS musicId, name, sort_name AS sortName FROM artists WHERE id = ?", [id]));
const albumTracks = async (query: ParrotLibraryQuery, albumId: string) =>
  query<TrackRow>(`SELECT ${TRACK_COLUMNS} FROM tracks WHERE album_id = ? ORDER BY disc, number`, [albumId]);

/**
 * Where a song titled `title` belongs on the album's stored tracklist, among the slots no other owned song fills; null
 * when the tracklist is unknown, the title is not on it, or the song already sits there (PAR-LIB-05).
 */
const tracklistSlot = async (query: ParrotLibraryQuery, albumId: string, trackId: string, title: string, current: { disc: number; number: number | null }) => {
  const listed = parseParrotTracklist((await first(query<{ tracklist: string | null }>(ALBUM_TRACKLIST_SQL, [albumId])))?.tracklist ?? null);
  if (!listed) return null;
  const taken = new Set((await albumTracks(query, albumId)).filter((t) => t.id !== trackId && t.number != null).map((t) => `${t.disc}:${t.number}`));
  const slot = parrotTrackByTitle(title, listed.filter((l) => !taken.has(`${l.disc}:${l.number}`)));
  if (!slot || (slot.disc === current.disc && slot.number === current.number)) return null;
  return { disc: slot.disc, number: slot.number };
};

/**
 * Every stored object of the given songs' files: their chunks, then the file's own tags object when it was stored
 * split (PAR-FMT-01; only a library at schema 11 has that column, API-VER-01).
 */
const chunkKeys = async (query: ParrotLibraryQuery, trackIds: readonly string[]) => {
  if (trackIds.length === 0) return [];
  const version = (await first(query<{ user_version: number }>("PRAGMA user_version")))?.user_version ?? 0;
  const tags =
    version >= PARROT_LIBRARY_SPLIT_FILES_SCHEMA_VERSION
      ? `UNION ALL
           SELECT f.tags_object_key, f.track_id, f.id, 2147483647 FROM track_files f
           WHERE f.tags_object_key IS NOT NULL AND f.track_id IN (${placeholders(trackIds.length)})`
      : "";
  const rows = await query<{ objectKey: string }>(
    `SELECT objectKey FROM (
           SELECT c.object_key AS objectKey, f.track_id AS trackId, f.id AS fileId, c.idx AS idx FROM track_file_chunks c JOIN track_files f ON f.id = c.track_file_id
           WHERE f.track_id IN (${placeholders(trackIds.length)})
           ${tags}
         ) ORDER BY trackId, fileId, idx`,
    tags ? [...trackIds, ...trackIds] : [...trackIds]
  );
  return rows.map((r) => r.objectKey);
};

const coverKeys = (album: Pick<AlbumRow, "coverObjectKey" | "coverThumbObjectKey">) =>
  [album.coverObjectKey, album.coverThumbObjectKey].filter((k): k is string => !!k);

/**
 * STOR-USE-01: what each album takes of the storage, its songs' files and its cover; `stored` is the server's list of
 * Parrot's objects with their sizes. Artist photos belong to no album and count under "everything else".
 */
export const parrotStorageByAlbum = async (
  query: ParrotLibraryQuery,
  stored: ReadonlyArray<{ key: string; countedBytes?: number }>
): Promise<StorageByTitle> => {
  const counter = startStorageByTitle(stored);
  const albums = await query<Pick<AlbumRow, "id" | "title" | "coverObjectKey" | "coverThumbObjectKey"> & { artist: string | null }>(
    `SELECT a.id, a.title, r.name AS artist, a.cover_object_key AS coverObjectKey, a.cover_thumb_object_key AS coverThumbObjectKey
     FROM albums a LEFT JOIN artists r ON r.id = a.album_artist_id`
  );
  for (const album of albums) {
    const tracks = await query<{ id: string }>("SELECT id FROM tracks WHERE album_id = ?", [album.id]);
    const songs = await chunkKeys(query, tracks.map((track) => track.id));
    counter.addTitle({ id: album.id, title: album.title, detail: album.artist }, [...songs, ...coverKeys(album)]);
  }
  return counter.result();
};

/** Both stored copies of the given artists' photos (PAR-META-15). */
const pictureKeys = async (query: ParrotLibraryQuery, artistIds: readonly string[]) =>
  artistIds.length === 0
    ? []
    : (
        await query<{ large: string | null; thumb: string | null }>(
          `SELECT picture_object_key AS large, picture_thumb_object_key AS thumb FROM artists WHERE id IN (${placeholders(artistIds.length)}) ORDER BY id`,
          artistIds
        )
      ).flatMap((row) => [row.large, row.thumb].filter((k): k is string => !!k));

/** Albums of `candidates` left with no song once `goneTracks` are removed. */
const emptiedAlbums = async (query: ParrotLibraryQuery, candidates: Iterable<string>, goneTracks: ReadonlySet<string>) => {
  const emptied: string[] = [];
  for (const albumId of new Set(candidates)) {
    if ((await albumTracks(query, albumId)).every((t) => goneTracks.has(t.id))) emptied.push(albumId);
  }
  return emptied;
};

/** Artists of `candidates` no remaining song or album points at once the given songs and albums are removed. */
const orphanedArtists = async (
  query: ParrotLibraryQuery,
  candidates: Iterable<string>,
  goneTracks: ReadonlySet<string>,
  goneAlbums: ReadonlySet<string>,
  changed: { tracks?: ReadonlyMap<string, string>; albums?: ReadonlyMap<string, string> } = {}
) => {
  const orphaned: string[] = [];
  for (const artistId of new Set(candidates)) {
    const tracks = await query<{ id: string }>("SELECT id FROM tracks WHERE artist_id = ?", [artistId]);
    const albums = await query<{ id: string }>("SELECT id FROM albums WHERE album_artist_id = ?", [artistId]);
    const trackUsed = tracks.some((t) => !goneTracks.has(t.id) && (changed.tracks?.get(t.id) ?? artistId) === artistId);
    const albumUsed = albums.some((a) => !goneAlbums.has(a.id) && (changed.albums?.get(a.id) ?? artistId) === artistId);
    const newlyUsed = [...(changed.tracks?.values() ?? []), ...(changed.albums?.values() ?? [])].includes(artistId);
    if (!trackUsed && !albumUsed && !newlyUsed) orphaned.push(artistId);
  }
  return orphaned;
};

/**
 * The `album.upsert` ops that keep the deleted songs on the song list of each album that stays, so its page shows them
 * greyed out (PAR-LIB-05). An album with no stored list gets one made of all its numbered songs; a listed album gains
 * only the slots it lacks. A song with no number has no slot and is left off.
 */
const keptTracklistOps = async (query: ParrotLibraryQuery, tracks: readonly TrackRow[], goneAlbums: ReadonlySet<string>, meta: () => { id: string; createdAt: string }) => {
  const ops: ParrotLibraryOp[] = [];
  for (const albumId of new Set(tracks.map((t) => t.albumId))) {
    if (goneAlbums.has(albumId)) continue;
    const album = await albumRow(query, albumId);
    if (!album) continue;
    const stored = parseParrotTracklist((await first(query<{ tracklist: string | null }>(ALBUM_TRACKLIST_SQL, [albumId])))?.tracklist ?? null);
    const source = stored ? tracks.filter((t) => t.albumId === albumId) : await albumTracks(query, albumId);
    const listed = new Set((stored ?? []).map((l) => `${l.disc}:${l.number}`));
    const added = source
      .filter((t): t is TrackRow & { number: number } => t.number != null)
      .sort((a, b) => a.disc - b.disc || a.number - b.number)
      .filter((t) => {
        const slot = `${t.disc}:${t.number}`;
        if (listed.has(slot)) return false;
        listed.add(slot);
        return true;
      })
      .map((t) => ({ disc: t.disc, number: t.number, title: t.title, durationMs: t.durationMs }));
    if (added.length === 0) continue;
    const tracklist = [...(stored ?? []), ...added];
    ops.push(createParrotOp("album.upsert", { ...album, yearEdited: !!album.yearEdited, genreEdited: !!album.genreEdited, tracklist }, meta()));
  }
  return ops;
};

/**
 * What deleting a song, an album or an artist removes. An album takes its songs; an artist takes the albums it is
 * the album artist of and its songs on other albums. Albums left empty and artists nothing points at any more go too.
 * An album that stays keeps its deleted songs on its song list, shown greyed out (PAR-LIB-05).
 */
export const planParrotDelete = async (
  query: ParrotLibraryQuery,
  target: ParrotManageTarget,
  ctx: Pick<ParrotManageContext, "now" | "newId">
): Promise<ParrotDeletePlan> => {
  const meta = () => ({ id: ctx.newId(), createdAt: new Date(ctx.now).toISOString() });
  const explicitAlbums: string[] = [];
  let tracks: TrackRow[] = [];
  const artistCandidates: string[] = [];
  if (target.kind === "track") {
    const track = await trackRow(query, target.id);
    if (track) tracks = [track];
  } else if (target.kind === "album") {
    if (await albumRow(query, target.id)) explicitAlbums.push(target.id);
    tracks = await albumTracks(query, target.id);
  } else {
    if (await artistRow(query, target.id)) artistCandidates.push(target.id);
    explicitAlbums.push(...(await query<{ id: string }>("SELECT id FROM albums WHERE album_artist_id = ?", [target.id])).map((r) => r.id));
    const ids = explicitAlbums;
    tracks = await query<TrackRow>(
      `SELECT ${TRACK_COLUMNS} FROM tracks WHERE artist_id = ?${ids.length ? ` OR album_id IN (${placeholders(ids.length)})` : ""} ORDER BY album_id, disc, number`,
      [target.id, ...ids]
    );
  }
  const goneTracks = new Set(tracks.map((t) => t.id));
  const goneAlbumIds = [...new Set([...explicitAlbums, ...(await emptiedAlbums(query, tracks.map((t) => t.albumId), goneTracks))])];
  const goneAlbums: AlbumRow[] = [];
  for (const id of goneAlbumIds) {
    const album = await albumRow(query, id);
    if (album) goneAlbums.push(album);
  }
  const goneAlbumSet = new Set(goneAlbumIds);
  artistCandidates.push(...tracks.map((t) => t.artistId), ...goneAlbums.map((a) => a.albumArtistId));
  const goneArtists = await orphanedArtists(query, artistCandidates, goneTracks, goneAlbumSet);
  const ops: ParrotLibraryOp[] = [
    ...tracks.filter((t) => !goneAlbumSet.has(t.albumId)).map((t) => createParrotOp("track.delete", { id: t.id }, meta())),
    ...(await keptTracklistOps(query, tracks, goneAlbumSet, meta)),
    ...goneAlbums.map((a) => createParrotOp("album.delete", { id: a.id }, meta())),
    ...goneArtists.map((id) => createParrotOp("artist.delete", { id }, meta())),
  ];
  return {
    ops,
    objectKeys: [...(await chunkKeys(query, [...goneTracks])), ...goneAlbums.flatMap(coverKeys), ...(await pictureKeys(query, goneArtists))],
    trackCount: goneTracks.size,
    albumCount: goneAlbums.length,
  };
};

export type ParrotTrackEdit = {
  title: string;
  artist: string;
  album: string;
  number: number | null;
  disc: number;
  year: number | null;
  genre: string | null;
};

export type ParrotAlbumEdit = {
  title: string;
  albumArtist: string;
  year: number | null;
  genre: string | null;
  /** A new cover already uploaded; absent keeps the current one. */
  cover?: { coverObjectKey: string; coverThumbObjectKey: string | null };
};

/**
 * The artist edit (PAR-META-31): the name, and either a new photo already uploaded or "automatic" (the stored photo
 * goes and the automatic pass asks again); absent keeps the current photo.
 */
export type ParrotArtistEdit = {
  name: string;
  picture?: { pictureObjectKey: string; pictureThumbObjectKey: string | null } | "automatic";
};

export type ParrotEditTarget =
  /** `more`: what the song's "More options" changed, its tempo and the user's own fields (PAR-FIELD-01, PAR-FIELD-02). */
  | { kind: "track"; id: string; edit: ParrotTrackEdit; more?: ParrotSongMoreEdit }
  | { kind: "album"; id: string; edit: ParrotAlbumEdit }
  | { kind: "artist"; id: string; edit: ParrotArtistEdit };

export type ParrotEditPlan = {
  ops: ParrotLibraryOp[];
  /** Stored objects nothing points at after the edit (a replaced cover or photo, the cover of an album a move emptied). */
  objectKeys: string[];
  /** Why the edit cannot be made (nothing is published): a rename onto another artist of the library (PAR-META-31). */
  error?: string;
};

const clean = (value: string) => value.replace(/\s+/g, " ").trim();
const cleanOrNull = (value: string | null) => (value === null ? null : clean(value) || null);

/** The values the edit dialog opens with. */
export const parrotTrackEditValues = async (query: ParrotLibraryQuery, trackId: string): Promise<ParrotTrackEdit | null> => {
  const track = await trackRow(query, trackId);
  if (!track) return null;
  const album = await albumRow(query, track.albumId);
  const artist = await artistRow(query, track.artistId);
  return {
    title: track.title,
    artist: artist?.name ?? "",
    album: album?.title ?? "",
    number: track.number,
    disc: track.disc,
    // A year or genre the user emptied on the song stays empty; otherwise the album's shows through (PAR-META-17).
    year: track.yearEdited ? (track.year ?? null) : (track.year ?? album?.year ?? null),
    genre: track.genreEdited ? (track.genre ?? null) : (track.genre ?? album?.genre ?? null),
  };
};

export const parrotAlbumEditValues = async (query: ParrotLibraryQuery, albumId: string): Promise<(ParrotAlbumEdit & { coverObjectKey: string | null }) | null> => {
  const album = await albumRow(query, albumId);
  if (!album) return null;
  const artist = await artistRow(query, album.albumArtistId);
  return {
    title: album.title,
    albumArtist: artist?.name ?? "",
    year: album.year,
    genre: album.genre ?? null,
    coverObjectKey: album.coverThumbObjectKey ?? album.coverObjectKey,
  };
};

export const parrotArtistEditValues = async (query: ParrotLibraryQuery, artistId: string): Promise<{ name: string; pictureObjectKey: string | null } | null> => {
  const artist = await first(
    query<{ name: string; large: string | null; thumb: string | null }>(
      "SELECT name, picture_object_key AS large, picture_thumb_object_key AS thumb FROM artists WHERE id = ?",
      [artistId]
    )
  );
  return artist ? { name: artist.name, pictureObjectKey: artist.large ? (artist.thumb ?? artist.large) : null } : null;
};

/** The artist of the library already called `name` (letter case aside), if any. */
const artistNamed = (query: ParrotLibraryQuery, name: string) =>
  first(query<ArtistRow>("SELECT id, music_id AS musicId, name, sort_name AS sortName FROM artists WHERE lower(name) = lower(?) ORDER BY id LIMIT 1", [name]));

/**
 * The ops that apply the user's edit (PAR-LIB-04). Row IDs never change: an edit rewrites the row. A typed artist or
 * album that does not exist yet is created under the importer's ID; an album or artist the edit leaves unused goes.
 */
export const planParrotEdit = async (query: ParrotLibraryQuery, target: ParrotEditTarget, ctx: ParrotManageContext): Promise<ParrotEditPlan> => {
  const meta = () => ({ id: ctx.newId(), createdAt: new Date(ctx.now).toISOString() });
  const ops: ParrotLibraryOp[] = [];
  const ensureArtist = async (rawName: string, fallbackId: string) => {
    const name = clean(rawName);
    if (!name) return fallbackId;
    // PAR-META-31: an artist the user renamed is found under its new name, whatever ID the importer gave it; one found
    // only by the ID of the name typed was renamed away from it and keeps the user's name.
    const named = await artistNamed(query, name);
    const id = named?.id ?? ctx.ids.artistId(name);
    const existing = named ?? (await artistRow(query, id));
    if (!existing || (named && existing.name !== name)) {
      ops.push(createParrotOp("artist.upsert", { id, musicId: existing?.musicId ?? null, name, sortName: name }, meta()));
    }
    return id;
  };

  if (target.kind === "artist") {
    const artist = await artistRow(query, target.id);
    if (!artist) return { ops: [], objectKeys: [] };
    const e = target.edit;
    const name = clean(e.name) || artist.name;
    // PAR-META-31 (agent reading): a rename onto another artist of the library is refused, never merged; a new letter
    // case of its own name is a respell.
    const other = await artistNamed(query, name);
    if (other && other.id !== artist.id) return { ops: [], objectKeys: [], error: `An artist named ${other.name} is already in your library` };
    // The row keeps its ID: its albums and songs point at it and follow the new name with no op of their own.
    const picture = e.picture === "automatic" ? { clearPicture: true } : (e.picture ?? {});
    ops.push(createParrotOp("artist.upsert", { id: artist.id, musicId: artist.musicId ?? null, name, sortName: name, ...picture }, meta()));
    const replaced = e.picture
      ? (await pictureKeys(query, [artist.id])).filter((k) => e.picture === "automatic" || (k !== e.picture?.pictureObjectKey && k !== e.picture?.pictureThumbObjectKey))
      : [];
    return { ops, objectKeys: replaced };
  }

  if (target.kind === "album") {
    const album = await albumRow(query, target.id);
    if (!album) return { ops: [], objectKeys: [] };
    const e = target.edit;
    const albumArtistId = await ensureArtist(e.albumArtist, album.albumArtistId);
    const genre = cleanOrNull(e.genre);
    // PAR-META-17: a year or genre the user changed, emptied included, is his from now on; one he left as it was keeps
    // the flag it had, so an untouched field still follows later imports.
    const yearEdited = e.year !== album.year || !!album.yearEdited;
    const genreEdited = genre !== (album.genre ?? null) || !!album.genreEdited;
    const title = clean(e.title) || album.title;
    // PAR-COPY-01: a title, artist or cover the user changed is his; a new music copy no longer refreshes the album.
    const edited = title !== album.title || albumArtistId !== album.albumArtistId || !!e.cover || !!album.edited;
    ops.push(
      createParrotOp(
        "album.upsert",
        {
          ...album,
          title,
          albumArtistId,
          year: e.year,
          genre,
          yearEdited,
          genreEdited,
          edited,
          coverObjectKey: e.cover?.coverObjectKey ?? null,
          coverThumbObjectKey: e.cover ? e.cover.coverThumbObjectKey : null,
        },
        meta()
      )
    );
    // The album's year and genre are its songs' too.
    for (const track of await albumTracks(query, album.id)) {
      ops.push(
        createParrotOp(
          "track.upsert",
          { ...track, year: e.year, genre, yearEdited: yearEdited || !!track.yearEdited, genreEdited: genreEdited || !!track.genreEdited },
          meta()
        )
      );
    }
    const replacedCover = e.cover ? coverKeys(album).filter((k) => k !== e.cover?.coverObjectKey && k !== e.cover?.coverThumbObjectKey) : [];
    const goneArtists =
      albumArtistId === album.albumArtistId
        ? []
        : await orphanedArtists(query, [album.albumArtistId], new Set(), new Set(), { albums: new Map([[album.id, albumArtistId]]) });
    ops.push(...goneArtists.map((id) => createParrotOp("artist.delete", { id }, meta())));
    return { ops, objectKeys: [...replacedCover, ...(await pictureKeys(query, goneArtists))] };
  }

  const track = await trackRow(query, target.id);
  if (!track) return { ops: [], objectKeys: [] };
  const e = target.edit;
  const oldAlbum = await albumRow(query, track.albumId);
  const artistId = await ensureArtist(e.artist, track.artistId);
  let albumId = track.albumId;
  const albumTitle = clean(e.album);
  if (oldAlbum && albumTitle && albumTitle.toLowerCase() !== oldAlbum.title.toLowerCase()) {
    // A song moved to another album keeps its album artist; the album is found or created like an import would.
    albumId = ctx.ids.albumId(oldAlbum.albumArtistId, albumTitle);
    if (!(await albumRow(query, albumId))) {
      ops.push(
        createParrotOp(
          "album.upsert",
          {
            id: albumId,
            title: albumTitle,
            albumArtistId: oldAlbum.albumArtistId,
            year: e.year,
            kind: oldAlbum.kind,
            musicId: null,
            musicEditionId: null,
            coverObjectKey: null,
            coverThumbObjectKey: null,
            createdAt: ctx.now,
            genre: cleanOrNull(e.genre),
          },
          meta()
        )
      );
    }
  } else if (oldAlbum && albumTitle && albumTitle !== oldAlbum.title) {
    // Only the case changed: the album keeps its row and takes the new spelling.
    ops.push(
      createParrotOp(
        "album.upsert",
        {
          ...oldAlbum,
          title: albumTitle,
          coverObjectKey: null,
          coverThumbObjectKey: null,
          yearEdited: !!oldAlbum.yearEdited,
          genreEdited: !!oldAlbum.genreEdited,
          // The user respelled the album's title: his from now on (PAR-COPY-01).
          edited: true,
        },
        meta()
      )
    );
  }
  // PAR-META-17: what the dialog opened with; a year or genre changed from it, emptied included, is the user's.
  const opened = await parrotTrackEditValues(query, track.id);
  const genre = cleanOrNull(e.genre);
  const title = clean(e.title) || track.title;
  // PAR-LIB-05 (issue #2507): a song whose number the user left as it was takes its own title's track on the album's
  // tracklist, so a song moved from another edition fills its slot instead of sitting beside a greyed copy.
  const typedPlace = e.number !== (opened?.number ?? null) || e.disc !== (opened?.disc ?? 1);
  const place = typedPlace ? null : await tracklistSlot(query, albumId, track.id, title, { disc: e.disc > 0 ? e.disc : 1, number: e.number });
  ops.push(
    createParrotOp(
      "track.upsert",
      {
        ...track,
        title,
        artistId,
        albumId,
        number: place?.number ?? e.number,
        disc: place?.disc ?? (e.disc > 0 ? e.disc : 1),
        year: e.year,
        genre,
        yearEdited: e.year !== (opened?.year ?? null) || !!track.yearEdited,
        genreEdited: genre !== (opened?.genre ?? null) || !!track.genreEdited,
      },
      meta()
    )
  );
  const objectKeys: string[] = [];
  const goneAlbums = albumId !== track.albumId && oldAlbum ? await emptiedAlbums(query, [oldAlbum.id], new Set([track.id])) : [];
  for (const id of goneAlbums) {
    ops.push(createParrotOp("album.delete", { id }, meta()));
    if (oldAlbum) objectKeys.push(...coverKeys(oldAlbum));
  }
  const candidates = [...(artistId !== track.artistId ? [track.artistId] : []), ...(goneAlbums.length && oldAlbum ? [oldAlbum.albumArtistId] : [])];
  const goneArtists = await orphanedArtists(query, candidates, new Set(), new Set(goneAlbums), { tracks: new Map([[track.id, artistId]]) });
  ops.push(...goneArtists.map((id) => createParrotOp("artist.delete", { id }, meta())));
  if (target.more) {
    const own = [...(await planParrotSongFieldChanges(query, target.more, ctx)), ...parrotSongMoreOps(track.id, target.more, ctx)];
    ops.push(...scopeParrotOps(ctx.scope ?? MAIN_VIEWING_SCOPE, own));
  }
  return { ops, objectKeys: [...objectKeys, ...(await pictureKeys(query, goneArtists))] };
};


/**
 * Even volume (PAR-PLAY-03): the op that stores a song's measured loudness, the rest of its row unchanged. Null when
 * the song is gone or already has a value (its file's ReplayGain tag or an earlier measurement wins).
 */
export const planParrotTrackLoudness = async (
  query: ParrotLibraryQuery,
  trackId: string,
  measured: { gainDb: number; peak: number },
  ctx: Pick<ParrotManageContext, "now" | "newId">
): Promise<ParrotLibraryOp | null> => {
  const track = await first(query<TrackRow & { measured: number }>(`SELECT ${TRACK_COLUMNS}, gain_db IS NOT NULL AS measured FROM tracks WHERE id = ?`, [trackId]));
  if (!track || track.measured) return null;
  const { measured: _known, ...row } = track;
  return createParrotOp("track.upsert", { ...row, gainDb: measured.gainDb, peak: measured.peak }, { id: ctx.newId(), createdAt: new Date(ctx.now).toISOString() });
};

/**
 * Built-in BPM (PAR-FIELD-02): the op that stores a song's tempo measured on this device, `none` when no beat was
 * found. Null when the song is gone, its tempo was typed by the user (a measurement never replaces it), or the
 * measurement says what the library already holds. Any other tempo (measured earlier, here or on another device, or
 * read from the file's tags by an older import) is replaced by the new measurement, "no beat" included (Chris
 * 2026-12-02: non manually set tempos are "recalculated and reset").
 */
export const planParrotTrackBpm = async (
  query: ParrotLibraryQuery,
  trackId: string,
  bpm: number | null,
  ctx: Pick<ParrotManageContext, "now" | "newId">
): Promise<ParrotLibraryOp | null> => {
  // Below schema 13 (no field or tempo op yet) no song has a tempo; the op itself takes the library there.
  const known = (await query<{ name: string }>(SONG_FIELD_TABLES_SQL)).length > 0;
  const track = await first(
    query<{ bpm: number | null; source: string | null }>(
      known ? "SELECT bpm, bpm_source AS source FROM tracks WHERE id = ?" : "SELECT NULL AS bpm, NULL AS source FROM tracks WHERE id = ?",
      [trackId]
    )
  );
  if (!track || track.source === "user") return null;
  const source = bpm === null ? "none" : "detected";
  if (track.source === source && track.bpm === bpm) return null;
  return createParrotOp("track_bpm.set", { trackId, bpm, source }, { id: ctx.newId(), createdAt: new Date(ctx.now).toISOString() });
};

/**
 * PAR-FIELD-02: the op that records that every measured tempo of the library comes from tempo detector `version`, so
 * no device measures them again. Null when the library already says this version or a newer one.
 */
export const planParrotBpmDetector = async (
  query: ParrotLibraryQuery,
  version: number,
  ctx: Pick<ParrotManageContext, "now" | "newId">
): Promise<ParrotLibraryOp | null> => {
  if (parrotBpmDetectorOf(await query<{ value: string }>(PARROT_BPM_DETECTOR_SQL)) >= version) return null;
  return createParrotOp("setting.set", { key: PARROT_BPM_DETECTOR_KEY, value: String(version) }, { id: ctx.newId(), createdAt: new Date(ctx.now).toISOString() });
};

/** A song kept as is at import, now matched with confidence to one track (disc, number) of `album` (PAR-UP-05). */
export type ParrotTrackPlacement = { trackId: string; album: MusicAlbum; disc: number; number: number };

/**
 * The ops that move songs kept as is onto the tracks they were matched to (PAR-UP-05, issue #2531): each joins the
 * library's album of that id in the metadata, else the album an import of it would make (created with the full
 * tracklist), takes the track's title and place and loses its unidentified mark. A song no longer unidentified (the
 * user edited it, another device placed it) or whose track another song already fills stays as it is. Albums the
 * moves leave empty go, with their covers; so do artists nothing points at any more.
 */
export const planParrotTrackPlacements = async (
  query: ParrotLibraryQuery,
  placements: readonly ParrotTrackPlacement[],
  ctx: ParrotManageContext
): Promise<ParrotEditPlan> => {
  const meta = () => ({ id: ctx.newId(), createdAt: new Date(ctx.now).toISOString() });
  const ops: ParrotLibraryOp[] = [];
  /** The albums songs land on, by their album artist: none of them is left empty. */
  const targets = new Map<string, string>();
  const newArtists = new Set<string>();
  const moved = new Map<string, string>();
  const taken = new Set<string>();
  for (const placement of placements) {
    const track = await first(query<TrackRow & { unidentified: number | null }>(`SELECT ${TRACK_COLUMNS}, unidentified FROM tracks WHERE id = ?`, [placement.trackId]));
    const slot = placement.album.tracks.find((t) => t.disc === placement.disc && t.number === placement.number);
    if (!track || track.unidentified !== 1 || !slot) continue;
    const albumArtist = clean(placement.album.artist.name);
    const albumArtistId = ctx.ids.artistId(albumArtist);
    const group = placement.album.id;
    const known = group ? await first(query<AlbumRow>(`SELECT ${ALBUM_COLUMNS} FROM albums WHERE music_id = ? ORDER BY id`, [group])) : null;
    const albumId = known?.id ?? ctx.ids.albumId(albumArtistId, clean(placement.album.title));
    const album = known ?? (await albumRow(query, albumId));
    const place = `${albumId}\u0000${slot.disc}:${slot.number}`;
    const filled = (await albumTracks(query, albumId)).some((t) => t.id !== track.id && !moved.has(t.id) && t.disc === slot.disc && t.number === slot.number);
    if (filled || taken.has(place)) continue;
    taken.add(place);
    const tracklist = placement.album.tracks.map((t) => ({ disc: t.disc, number: t.number, title: t.title, durationMs: t.durationMs }));
    if (!album && !targets.has(albumId)) {
      if (!(await artistRow(query, albumArtistId)) && !newArtists.has(albumArtistId)) {
        ops.push(createParrotOp("artist.upsert", { id: albumArtistId, musicId: placement.album.artist.id, name: albumArtist, sortName: albumArtist, keepName: true }, meta()));
        newArtists.add(albumArtistId);
      }
      ops.push(
        createParrotOp(
          "album.upsert",
          {
            id: albumId,
            title: clean(placement.album.title),
            albumArtistId,
            year: placement.album.year,
            kind: "studio",
            musicId: group,
            musicEditionId: null,
            coverObjectKey: null,
            coverThumbObjectKey: null,
            createdAt: ctx.now,
            genre: null,
            tracklist,
          },
          meta()
        )
      );
    } else if (album && !targets.has(albumId) && !parseParrotTracklist((await first(query<{ tracklist: string | null }>(ALBUM_TRACKLIST_SQL, [albumId])))?.tracklist ?? null)) {
      // The album an earlier import stored without its tracklist gets this one, like an import of its files would.
      ops.push(createParrotOp("album.upsert", { ...album, yearEdited: !!album.yearEdited, genreEdited: !!album.genreEdited, tracklist }, meta()));
    }
    targets.set(albumId, album?.albumArtistId ?? albumArtistId);
    if (albumId !== track.albumId) moved.set(track.id, track.albumId);
    ops.push(
      createParrotOp(
        "track.upsert",
        {
          ...track,
          albumId,
          disc: slot.disc,
          number: slot.number,
          title: slot.title,
          musicId: slot.id ?? track.musicId,
          yearEdited: !!track.yearEdited,
          genreEdited: !!track.genreEdited,
          unidentified: false,
        },
        meta()
      )
    );
  }
  const objectKeys: string[] = [];
  const left = [...new Set(moved.values())].filter((id) => !targets.has(id));
  const goneAlbums = await emptiedAlbums(query, left, new Set(moved.keys()));
  const goneArtists: string[] = [];
  for (const id of goneAlbums) {
    const album = await albumRow(query, id);
    ops.push(createParrotOp("album.delete", { id }, meta()));
    if (!album) continue;
    objectKeys.push(...coverKeys(album));
    goneArtists.push(album.albumArtistId);
  }
  const orphaned = await orphanedArtists(query, goneArtists, new Set(), new Set(goneAlbums), { albums: targets });
  ops.push(...orphaned.map((id) => createParrotOp("artist.delete", { id }, meta())));
  return { ops, objectKeys: [...objectKeys, ...(await pictureKeys(query, orphaned))] };
};

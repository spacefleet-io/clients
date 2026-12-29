// The Parrot library on the phone: the account's encrypted snapshot (`/library/*` under `x-space-app: parrot`), opened
// with the library key and kept as a SQLite file for the screens' queries. Playlist and heart edits are written into
// that copy and published back as the next snapshot (./saveEdits, PAR-PL-02/03/04). That copy is also the offline
// library (PAR-OFFL-01, OFFL-NET-01): the phone opens it at once on every start, and keeps it when the server cannot
// be reached.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Buffer } from "buffer";
import { Platform } from "react-native";
import RNFS from "react-native-fs";
import SQLite from "react-native-sqlite-storage";
import crypto from "react-native-quick-crypto";
import {
  downloadStorageObjectViaTunnel,
  getLibraryDbForLaunch,
  getLibraryMeta,
  listStorageObjectsByApp,
  putLibraryDb,
  uploadStorageObjectViaTunnel,
} from "@space/shared/api";
import { TRUSTED_CHUNK_REFS_VERSION } from "@space/shared/contracts/library";
import { openRemoteLibrarySnapshot } from "@space/mobile-shell/librarySnapshot";
import { STORAGE_FORMAT_VERSION } from "@space/library-db-definition/storageFormat";
import { decryptBase64ToBytes, decryptBytesToBytes, encryptBytesToBytes } from "@space/mobile-shell/libraryEnvelope";
import { keptLibraryKeyIsStale, keptLibraryKeyVerdict } from "@space/mobile-shell/kept-library-key";
import { fflateCodec } from "@space/mobile-shell/libraryOps";
import { parrotLibraryMigrationStatements } from "@space/parrot-library-db-definition/migrations";
import { publishLibrarySnapshotWith, type LibrarySnapshotPublishDeps } from "@space/library-db-definition/snapshotPublish";
import { PARROT_OP_STREAM_VERSION, parseParrotTracklist, type ParrotLibraryOp, type ParrotListedTrack, type ParrotPhotoCredit } from "@space/parrot-library-db-definition/ops";
import { createPhoneOpsSaver, type PhoneLibraryState } from "./saveEdits";
import { phoneCoverCopies } from "./coverCopies";
import { appSqliteDb } from "@space/mobile-shell/app-data";
import * as sdk from "@space/sdk";
import { API_BASE_URL } from "../config";
import { SPACE_APP_HEADER } from "@space/shared/appScope";
import { createPhoneCovers, setPhoneCoverSource } from "./covers";
import { phoneSongStartHold } from "./songStart";
import type { MusicAlbum, MusicAlbumsQuery, MusicArtistImage, MusicCoverSize, MusicImage, MusicLyrics, MusicLyricsQuery, MusicRecording, MusicRecordingsQuery } from "@space/shared/api";
import type { StorageByTitle } from "@space/shared/storageByTitle";
import type { TunnelUploadSource } from "@space/shared/storageTunnel";
import type { StorageByTitleSource } from "@space/shared/useStorageByTitle";
import type { MetadataClient } from "@space/metadata-client";
import {
  buildParrotPlaylists,
  decodeParrotPlaylistFilters,
  deleteParrotLeftovers,
  type ParrotLeftoverReport,
  isSmartPlaylist,
  parrotSmartPlaylistSongs,
  PARROT_LIKED_PLAYLIST_ID,
  PLAYLIST_FILTER_TABLES_SQL,
  PLAYLIST_FILTERS_SQL,
  withParrotLikedPlaylist,
  withParrotSmartPlaylistSongs,
  withParrotSongFields,
  type ParrotLibraryFilters,
  type ParrotPlaylistFiltersRow,
  type ParrotSmartPlaylistSort,
  type ParrotSongMatchContext,
  queryParrotSongFieldLibrary,
  type ParrotSongFieldLibrary,
  parrotAlbumEditValues,
  parrotArtistEditValues,
  parrotTrackEditValues,
  planParrotDelete,
  parrotStorageByAlbum,
  planParrotHome,
  readParrotLastSession,
  readParrotListeningHistory,
  type ListeningHistory,
  type ParrotHome,
  type SavedQueue,
  saveParrotEdit,
  type ParrotEditCover,
  type ParrotEditTarget,
  type ParrotEditValues,
  type ParrotSuggestLibrary,
  type ParrotLibraryQuery,
  type ParrotManageTarget,
  fetchParrotLyrics,
  parrotAutoLyricsOnError,
  runParrotAutoLyrics,
  createParrotLyricsPending,
  queueParrotAutoLyrics,
  rebaseParrotArtistPictureOps,
  rebaseParrotAlbumCoverOps,
  runParrotAutoAlbumCovers,
  type ParrotAlbumCoversAsked,
  type ParrotAutoAlbumCoversReport,
  rebaseParrotCopyRefreshOps,
  rebaseParrotAlbumSongListOps,
  refreshParrotAlbumSongList,
  type ParrotAlbumRefreshResult,
  runParrotCopyChanges,
  type ParrotCopyChangesArgs,
  type ParrotCopyChangesReport,
  type ParrotCopyCheck,
  parrotArtistPictureCredit,
  runParrotAutoArtistPictures,
  type ParrotAutoArtistPicturesReport,
  type ParrotAutoLyricsReport,
  PLAYLIST_TRACKS_SQL,
  PLAYLISTS_SQL,
  toParrotLyrics,
  parrotLyricsOpsToKeep,
  PARROT_LYRICS_KEEP_SQL,
  planParrotOwnLyrics,
  planParrotRemoveOwnLyrics,
  type ParrotOwnLyrics,
  TRACK_LYRICS_SQL,
  type ParrotCanSpend,
  type ParrotLyrics,
  type ParrotLyricsRow,
  type ParrotPlaylist,
  type ParrotPlaylistEdit,
  type ParrotPlaylistRow,
  type ParrotPlaylistTrackRow,
  buildParrotTags,
  PLAYLIST_TAGS_SQL,
  TAG_TABLES_SQL,
  TAGS_SQL,
  type ParrotPlaylistTagRow,
  type ParrotTag,
  type ParrotTagRow,
  type ViewingScope,
  parrotProfileLibraryMoves,
  parrotScopedId,
  parrotScopesOfIds,
  runParrotOriginalConversion,
  type ParrotOriginalConversionMemory,
  type ParrotOriginalConversionReport,
} from "@space/parrot-core";
import { openSfv1, sealSfv1 } from "./sfv1";
import { phoneChunkReads } from "./chunkReads";
import { NO_LIBRARY_MOVES, type ProfileLibraryMoves } from "@space/shared/profileStore";
import { activeViewingScope, onActiveScopeChanged } from "./activeProfile";
import { isLikedPlaylist, PLAYLIST_SONGS_SQL, PLAYLIST_TABLE_SQL } from "./playlists";
import { phoneGenreIndex } from "./genreIndex";
import {
  ALBUM_COVERS_SQL,
  ALBUM_TRACKS_SQL,
  ALBUM_TRACKLIST_SQL,
  ALBUMS_SQL,
  ALL_TRACK_FILES_SQL,
  ARTIST_ALBUMS_SQL,
  ARTISTS_SQL,
  FILE_CHUNKS_SQL,
  SONGS_SQL,
  sortTracks,
  toChunkedFile,
  keepLibraryFromRows,
  toTrackFileRow,
  TRACK_FILES_SQL,
  type AlbumRow,
  type KeepLibrary,
  type ArtistRow,
  type ChunkedFile,
  type ParrotCoverKeys,
  type RawTrackFileRow,
  type SongRow,
  type TrackFileChunkRow,
  type TrackFileRow,
  type TrackRow,
  parrotLibraryUpgradeStatements,
} from "@space/parrot-core";

SQLite.enablePromise(true);

const DB_NAME = "parrot.library.sqlite";
/** Where the SQLite plugin keeps a database on this device (Android `databases/`, iPhone `Library/LocalDatabase`, Apple TV Caches). */
const deviceDb = (name: string) =>
  appSqliteDb(Platform.OS, Platform.isTV, { document: RNFS.DocumentDirectoryPath, library: RNFS.LibraryDirectoryPath, caches: RNFS.CachesDirectoryPath }, name, "localDatabase");
const dbPath = () => deviceDb(DB_NAME).path;
const openLibraryFile = () => SQLite.openDatabase({ name: DB_NAME, location: deviceDb(DB_NAME).location });

let db: SQLite.SQLiteDatabase | null = null;
/** The last open found the account has no library yet (`LIBRARY_MISSING`): profile moves have nothing to move. */
let libraryMissing = false;
/** The server version the open copy is: the snapshot opened, or the one this phone published since. */
let openedVersion = 0;

const closeDb = async () => {
  const open = db;
  db = null;
  if (open) await open.close().catch(() => undefined);
};

/**
 * The open library being replaced in place (a newer snapshot, a save undone, PAR-SYNC-01): it is closed while the new
 * file is written and opened, so a read meanwhile (a song tapped, a page reading again) waits for the new one instead
 * of failing with LIBRARY_NOT_OPEN.
 */
let replacing: Promise<void> | null = null;
const replaceDb = async <T>(work: () => Promise<T>): Promise<T> => {
  const run = work();
  const settled = run.then(
    () => undefined,
    () => undefined
  );
  replacing = settled;
  try {
    return await run;
  } finally {
    if (replacing === settled) replacing = null;
  }
};

/** The open library; one being replaced is waited for. */
const openDb = async (): Promise<SQLite.SQLiteDatabase> => {
  if (!db && replacing) {
    log("parrot.library.read_waits_for_reopen", {});
    await replacing;
  }
  if (!db) throw new Error("LIBRARY_NOT_OPEN");
  return db;
};

const log = (event: string, payload: Record<string, unknown>) => console.log(event, JSON.stringify(payload));

/** The session the open library came with: covers are downloaded and opened with it. */
let session: { token: string; libraryKey: string } | null = null;

const covers = createPhoneCovers({
  dir: `${RNFS.CachesDirectoryPath}/parrot-covers`,
  files: {
    exists: (path) => RNFS.exists(path),
    mkdir: (dir) => RNFS.mkdir(dir),
    writeBytes: (path, bytes) => RNFS.writeFile(path, Buffer.from(bytes).toString("base64"), "base64"),
    move: (from, to) => RNFS.moveFile(from, to),
    remove: (path) => RNFS.unlink(path).catch(() => undefined),
    removeDir: (dir) => RNFS.unlink(dir).catch(() => undefined),
    list: async (dir) =>
      (await RNFS.readDir(dir).catch(() => []))
        .filter((item) => item.isFile())
        .map((item) => ({ name: item.name, size: Number(item.size), usedAt: item.mtime?.getTime() ?? 0 })),
    touch: (path) => RNFS.touch(path, new Date()).then(() => undefined),
  },
  download: (objectKey) => {
    if (!session) throw new Error("LIBRARY_NOT_OPEN");
    return downloadStorageObjectViaTunnel(session.token, objectKey, { clientType: "mobile", clientVersion: "parrot-mobile", purpose: "library" });
  },
  open: (sealed) => {
    if (!session) throw new Error("LIBRARY_NOT_OPEN");
    return decryptBytesToBytes(session.libraryKey, sealed);
  },
  log,
});
setPhoneCoverSource(covers);

/** The cover keys of the open library's albums, read once per opened snapshot. */
let coverKeys: Promise<Map<string, ParrotCoverKeys>> | null = null;

/**
 * Downloads and opens the account's Parrot library. Throws `LIBRARY_MISSING` when the account has none yet and
 * `DECRYPT_FAILED` when the key does not open it. The library read is bounded (OFFL-NET-01): a link that never answers
 * fails it within `LAUNCH_REQUEST_TIMEOUT_MS` instead of holding the start.
 */
export const openLibrary = async (token: string, libraryKey: string): Promise<{ snapshotVersion: number }> => {
  libraryMissing = false;
  const { dbBytes, snapshotVersion } = await openRemoteLibrarySnapshot(libraryKey, {
    getLibraryDb: () => getLibraryDbForLaunch(token, "parrot"),
    download: async (objectKey) => {
      const bytes = await downloadStorageObjectViaTunnel(token, objectKey, {
        clientType: "mobile",
        clientVersion: "parrot-mobile",
        // Library data stays readable when unpaid and while the silo is saturated (STOR-BW-09).
        purpose: "library",
      });
      log("parrot.library.downloaded", { objectKey, bytes: bytes.byteLength, offset: bytes.byteOffset });
      return bytes;
    },
    decrypt: (key, envelope) =>
      decryptBytesToBytes(key, envelope).catch((err: unknown) => {
        log("parrot.library.decrypt_failed", {
          bytes: envelope.byteLength,
          offset: envelope.byteOffset,
          message: err instanceof Error ? err.message : String(err),
        });
        throw err;
      }),
    inflate: fflateCodec,
    supportedStorageFormatVersion: STORAGE_FORMAT_VERSION,
    log,
  }).catch((error: unknown) => {
    libraryMissing = error instanceof Error && error.message === "LIBRARY_MISSING";
    throw error;
  });
  await replaceDb(async () => {
    await closeDb();
    coverKeys = null;
    const path = dbPath();
    await RNFS.mkdir(path.slice(0, path.lastIndexOf("/")));
    // Written beside the copy, then moved over it: a write cut short (the app killed, the disk full) never leaves a
    // broken file where the offline copy was.
    const pending = `${path}.download`;
    await RNFS.writeFile(pending, Buffer.from(dbBytes).toString("base64"), "base64");
    await RNFS.unlink(path).catch(() => undefined);
    await RNFS.moveFile(pending, path);
    const opened = await openLibraryFile();
    // A snapshot published by an older build is brought to schema 10 in the phone's own copy (e.g. the small cover
    // column, PAR-META-04); a file at 11 stays there (API-VER-01). The next playlist save publishes it at that schema.
    const [version] = await opened.executeSql("PRAGMA user_version");
    const fileVersion = Number(version.rows.item(0)?.user_version ?? 0);
    const statements = parrotLibraryUpgradeStatements(fileVersion);
    if (statements.length) {
      await opened.sqlBatch(statements);
      log("parrot.library.migrated", { from: fileVersion, statements: statements.length });
    }
    db = opened;
    openedVersion = snapshotVersion;
    session = { token, libraryKey };
  });
  await recordLibraryCopy();
  return { snapshotVersion };
};

/** The version of the library copy on the phone: written on every open and publish, it opens that copy offline. */
const COPY_KEY = "parrot.library.offlineCopy";
/** Device-local memory of when each album's cover was last asked for (PAR-META-20): `{albumId: at}`. */
const ALBUM_COVERS_ASKED_KEY = "parrot.albumCovers.asked";
/** Device-local memory of the last music-copy check (PAR-COPY-01): `{checkedAt, version}`. */
const COPY_CHANGES_CHECK_KEY = "parrot.copyChanges.check";
/** Device-local memory of the split-originals conversion (PAR-FMT-01): a `ParrotOriginalConversionMemory`. */
export const CONVERT_ORIGINALS_KEY = "parrot.originals.convert";
const recordLibraryCopy = async () => {
  if (db) await AsyncStorage.setItem(COPY_KEY, String(openedVersion));
};

/**
 * Opens the library copy the phone holds, without the server (PAR-OFFL-01, OFFL-NET-01): the start shows it at once,
 * and it stays open while the server cannot be reached. Whether or not anything is kept, the copy of the library is
 * on the phone until sign-out. Null when there is no copy (never opened on this phone, or signed out).
 */
export const openLibraryCopy = async (token: string, libraryKey: string): Promise<{ snapshotVersion: number } | null> => {
  const marker = await AsyncStorage.getItem(COPY_KEY).catch(() => null);
  if (!(await RNFS.exists(dbPath()))) {
    log("parrot.library.no_copy", { marker });
    return null;
  }
  await replaceDb(async () => {
    await closeDb();
    coverKeys = null;
    db = await openLibraryFile();
  });
  // A copy from a build that only marked it while something was kept has no marker: version 0 still opens it, and
  // the server's version replaces it as soon as it answers.
  openedVersion = Number(marker) || 0;
  session = { token, libraryKey };
  log("parrot.library.opened_copy", { version: openedVersion, marked: marker !== null });
  return { snapshotVersion: openedVersion };
};

/** The signed-in session's token while a library is open; the ticket issuance (lib/lookup.ts) reads it. */
export const libraryToken = (): string | null => session?.token ?? null;

/** Sign out: the library file, its offline marker and the kept covers go with the session. */
export const removeLibrary = async () => {
  session = null;
  libraryMissing = false;
  coverKeys = null;
  await closeDb();
  await RNFS.unlink(dbPath()).catch(() => undefined);
  await AsyncStorage.removeItem(COPY_KEY).catch(() => undefined);
  await AsyncStorage.removeItem(ALBUM_COVERS_ASKED_KEY).catch(() => undefined);
  await AsyncStorage.removeItem(COPY_CHANGES_CHECK_KEY).catch(() => undefined);
  await AsyncStorage.removeItem(CONVERT_ORIGINALS_KEY).catch(() => undefined);
  await covers.clear();
};

const query = async <T>(sql: string, params: unknown[] = []): Promise<T[]> => {
  const [result] = await (await openDb()).executeSql(sql, params);
  const rows: T[] = [];
  for (let i = 0; i < result.rows.length; i += 1) rows.push(result.rows.item(i) as T);
  return rows;
};

/** A row with its album's two cover keys (PAR-META-04); both null for the drawn tile. Pictures are asked for by tiles. */
export type WithCoverKeys<T> = T & ParrotCoverKeys;

export type AlbumWithCover = WithCoverKeys<AlbumRow>;

const albumCoverKeys = () => {
  coverKeys ??= query<ParrotCoverKeys & { id: string }>(ALBUM_COVERS_SQL).then(
    (rows) => new Map(rows.map((row) => [row.id, { coverObjectKey: row.coverObjectKey, coverThumbObjectKey: row.coverThumbObjectKey }]))
  );
  return coverKeys.catch((error: unknown) => {
    coverKeys = null;
    throw error;
  });
};

const NO_COVER: ParrotCoverKeys = { coverObjectKey: null, coverThumbObjectKey: null };

/** `rows` with their album's cover keys: the list is ready without waiting for a single picture. */
const withCoverKeys = async <T>(rows: T[], albumIdOf: (row: T) => string): Promise<Array<WithCoverKeys<T>>> => {
  const keys = await albumCoverKeys();
  return rows.map((row) => ({ ...row, ...(keys.get(albumIdOf(row)) ?? NO_COVER) }));
};

export const listAlbums = async (): Promise<AlbumWithCover[]> => withCoverKeys(await query<AlbumRow>(ALBUMS_SQL), (album) => album.id);

/** One album as the Albums view lists it (its page re-reads it after an edit); null once it is gone. */
export const albumHeader = async (albumId: string): Promise<AlbumWithCover | null> => (await listAlbums()).find((album) => album.id === albumId) ?? null;

export const listAlbumTracks = async (albumId: string): Promise<TrackRow[]> =>
  sortTracks(await query<TrackRow>(ALBUM_TRACKS_SQL, [albumId]));

/** The album's full tracklist from the metadata, owned and missing songs (PAR-LIB-05); null when unknown. */
export const listAlbumTracklist = async (albumId: string): Promise<ParrotListedTrack[] | null> =>
  parseParrotTracklist((await query<{ tracklist: string | null }>(ALBUM_TRACKLIST_SQL, [albumId]))[0]?.tracklist);

export const listArtists = (): Promise<ArtistRow[]> => query<ArtistRow>(ARTISTS_SQL);

/** An artist's photo (PAR-META-15): both copies' keys and the credit line's parts; null when it has none. */
export const readArtistPicture = async (
  artistId: string
): Promise<{ pictureObjectKey: string; pictureThumbObjectKey: string | null; credit: ParrotPhotoCredit | null } | null> => {
  const row = (
    await query<Pick<ArtistRow, "pictureObjectKey" | "pictureThumbObjectKey" | "pictureAuthor" | "pictureLicence" | "pictureLicenceUrl">>(
      `SELECT picture_object_key AS pictureObjectKey, picture_thumb_object_key AS pictureThumbObjectKey,
              picture_author AS pictureAuthor, picture_licence AS pictureLicence, picture_licence_url AS pictureLicenceUrl
         FROM artists WHERE id = ?`,
      [artistId]
    )
  )[0];
  if (!row?.pictureObjectKey) return null;
  return { pictureObjectKey: row.pictureObjectKey, pictureThumbObjectKey: row.pictureThumbObjectKey, credit: parrotArtistPictureCredit(row) };
};

/** The artist's name as the open library has it now; `null` when it is not there (deleted, or not open yet). An open
 * artist page shows a rename saved on another device (PAR-SYNC-01) instead of the name it was opened with. */
export const readArtistName = async (artistId: string): Promise<string | null> =>
  (await query<{ name: string }>(`SELECT name FROM artists WHERE id = ?`, [artistId]))[0]?.name ?? null;

export const listArtistAlbums = async (artistId: string): Promise<AlbumWithCover[]> =>
  withCoverKeys(await query<AlbumRow>(ARTIST_ALBUMS_SQL, [artistId]), (album) => album.id);

/** Every song with its album's cover keys (PAR-META-04). */
export const listSongs = async (): Promise<Array<WithCoverKeys<SongRow>>> => withCoverKeys(await query<SongRow>(SONGS_SQL), (song) => song.albumId);

/**
 * The active profile's own fields with their values and every song's tempo (PAR-FIELD-01, PAR-FIELD-02, ACCT-SQUAD-02:
 * fields are the profile's, BPM the account's); none below schema 13.
 */
export const listSongFields = (): Promise<ParrotSongFieldLibrary> => queryParrotSongFieldLibrary(query, activeViewingScope());

/** The stored filters of the playlists that keep themselves up to date (PAR-PL-07); none below schema 14. */
const playlistFilterRows = async (): Promise<ParrotPlaylistFiltersRow[]> =>
  (await query<{ name: string }>(PLAYLIST_FILTER_TABLES_SQL)).length === 0 ? [] : query<ParrotPlaylistFiltersRow>(PLAYLIST_FILTERS_SQL);

/** Every song with `scope`'s fields, and what matching them against its filters reads besides (PAR-PL-07). */
const songsToMatch = async (likedSongIds: ReadonlySet<string>, scope: ViewingScope) => {
  const [songs, fields] = await Promise.all([listSongs(), queryParrotSongFieldLibrary(query, scope)]);
  const context: ParrotSongMatchContext = { likedSongIds, genreIndex: phoneGenreIndex(), songFields: fields.defs };
  return { songs: withParrotSongFields(songs, fields), context };
};

/** `scope`'s playlists as stored (no stand-in "Liked songs", no worked-out songs), by its own ids. */
const scopedPlaylists = async (scope: ViewingScope): Promise<ParrotPlaylist[]> => {
  if ((await query<{ name: string }>(PLAYLIST_TABLE_SQL)).length === 0) return [];
  return buildParrotPlaylists(await query<ParrotPlaylistRow>(PLAYLISTS_SQL), await query<ParrotPlaylistTrackRow>(PLAYLIST_TRACKS_SQL), await playlistFilterRows(), scope);
};

/** `scope`'s playlists, "Liked songs" first; one that keeps itself up to date holds the songs its filters keep now. */
const playlistsOf = async (scope: ViewingScope): Promise<ParrotPlaylist[]> => {
  const playlists = withParrotLikedPlaylist(await scopedPlaylists(scope));
  if (!playlists.some(isSmartPlaylist)) return playlists;
  const { songs, context } = await songsToMatch(new Set(playlists.find((playlist) => isLikedPlaylist(playlist.id))?.trackIds ?? []), scope);
  return withParrotSmartPlaylistSongs(playlists, songs, context);
};

/**
 * The active profile's playlists (ACCT-SQUAD-02), "Liked songs" first (empty when the library predates playlists). A
 * playlist that keeps itself up to date holds the songs its filters keep now, worked out on this phone (PAR-PL-07).
 */
export const listPlaylists = (): Promise<ParrotPlaylist[]> => playlistsOf(activeViewingScope());

/**
 * Whether the active profile still has the stored playlist `playlistId` (UX-CRASH-02: a page tells a deleted playlist
 * from an empty one). Only for stored playlists: "Liked songs" is never stored as a row, the caller never asks for it.
 * A failed read throws (it is not an answer), so it is never taken for "gone".
 */
export const playlistExists = async (playlistId: string): Promise<boolean> =>
  (await scopedPlaylists(activeViewingScope())).some((playlist) => playlist.id === playlistId);

const openSession = () => {
  if (!session) throw new Error("LIBRARY_NOT_OPEN");
  return session;
};

const tagsOf = async (scope: ViewingScope): Promise<ParrotTag[]> => {
  if ((await query<{ name: string }>(TAG_TABLES_SQL)).length === 0) return [];
  return buildParrotTags(await query<ParrotTagRow>(TAGS_SQL), await query<ParrotPlaylistTagRow>(PLAYLIST_TAGS_SQL), undefined, scope);
};

/** The active profile's tags (PAR-PL-06, ACCT-SQUAD-02), each with the playlists carrying it; none below schema 12. */
export const listTags = (): Promise<ParrotTag[]> => tagsOf(activeViewingScope());

const openState = async (): Promise<PhoneLibraryState> => {
  const [version] = await query<{ user_version: number }>("PRAGMA user_version");
  const scope = activeViewingScope();
  return { baseVersion: openedVersion, schemaVersion: Number(version?.user_version ?? 0), scope, playlists: await scopedPlaylists(scope), tags: await tagsOf(scope) };
};

const reopen = async () => {
  const { token, libraryKey } = openSession();
  await openLibrary(token, libraryKey);
};

/**
 * Screens that read the open library again when it changes: before the server has the change (PAR-PL-03), and at the
 * version a save of this phone's landed at, which may be another device's newer library it opened (PAR-SYNC-01).
 */
const changeListeners = new Set<(openedVersion: number) => void>();
/**
 * Runs `listener` with the server version the open library is, whenever a change is written into it or undone, or a
 * save lands; returns the unsubscribe.
 */
export const onLibraryChanged = (listener: (openedVersion: number) => void) => {
  changeListeners.add(listener);
  return () => void changeListeners.delete(listener);
};
const libraryChanged = () => {
  for (const listener of changeListeners) listener(openedVersion);
};

// Another profile became the active one: every screen reads its playlists, fields and tags again (ACCT-SQUAD-02).
onActiveScopeChanged(libraryChanged);

/** The open library's file as it was before the save under way changed it. */
const backupPath = () => `${dbPath()}.before-save`;

/** Copies the open library aside; the returned function closes it, puts the copy back and opens that instead. */
const keepOpenCopy = async (): Promise<() => Promise<void>> => {
  if (!db) throw new Error("LIBRARY_NOT_OPEN");
  await db.executeSql("PRAGMA wal_checkpoint(TRUNCATE)");
  await RNFS.unlink(backupPath()).catch(() => undefined);
  await RNFS.copyFile(dbPath(), backupPath());
  return () =>
    replaceDb(async () => {
      await closeDb();
      coverKeys = null;
      for (const leftover of [dbPath(), `${dbPath()}-wal`, `${dbPath()}-shm`]) await RNFS.unlink(leftover).catch(() => undefined);
      await RNFS.copyFile(backupPath(), dbPath());
      db = await openLibraryFile();
      log("parrot.library.change_undone", { version: openedVersion });
    });
};

/** Publishing a snapshot from this phone (`@space/library-db-definition/snapshotPublish`) under `current()`'s session. */
const phoneSnapshotDeps = (current: () => { token: string; libraryKey: string }): LibrarySnapshotPublishDeps => ({
  seal: (plaintext) => encryptBytesToBytes(current().libraryKey, plaintext),
  codec: fflateCodec,
  sha256Hex: async (bytes) => crypto.createHash("sha256").update(Buffer.from(bytes)).digest("hex") as string,
  randomId: () => crypto.randomUUID(),
  uploadChunk: async (objectKey, bytes) => {
    // Each part waits while a song waits for its first sound (PAR-PLAY-17), so a save in progress yields too.
    await phoneSongStartHold.whenFree("library_chunk");
    await uploadStorageObjectViaTunnel(current().token, objectKey, bytes, {
      clientType: "mobile",
      clientVersion: "parrot-mobile",
      objectNamespace: "library",
      logicalRef: objectKey,
      uploadId: crypto.randomUUID(),
    });
  },
  putSnapshot: (put) =>
    putLibraryDb(
      current().token,
      put.baseVersion,
      put.manifestBase64,
      put.snapshotId,
      put.chunkSize,
      put.keyProbeBase64,
      false,
      null,
      null,
      "parrot",
      put.chunkRefs,
      { client: "parrot-mobile", refsVersion: TRUSTED_CHUNK_REFS_VERSION },
      { storageFormatVersion: STORAGE_FORMAT_VERSION, opStreamVersion: PARROT_OP_STREAM_VERSION },
      put.checkedKeyProbe
    ),
  log,
});

const CLAIM_DB_NAME = "parrot.claim.sqlite";
const claimFilePath = () => deviceDb(CLAIM_DB_NAME).path;

/** The claim running now: every claim uses the one `parrot.claim.sqlite`, so a second one joins it (#3350 S15). */
let claiming: Promise<{ version: number }> | null = null;

/**
 * A new key made on this phone becomes the account's key (UX-KEY-01): an empty Parrot library is published with it
 * over version 0, which also writes the account's key probe, as the desktop apps do when they make the key. Until
 * then no other device can check a key against it, and this phone's own start check would find no probe and forget
 * the key. Rejects as the PUT does (409: another device made the account's library first). A call while a claim runs
 * (a second tap) waits for that claim instead of deleting its file under it.
 */
export const claimAccountKey = (token: string, libraryKey: string): Promise<{ version: number }> => {
  if (claiming) {
    log("parrot.library.claim.joined", {});
    return claiming;
  }
  claiming = claimOnce(token, libraryKey).finally(() => {
    claiming = null;
  });
  return claiming;
};

const claimOnce = async (token: string, libraryKey: string): Promise<{ version: number }> => {
  const removeClaimFile = async () => {
    for (const leftover of [claimFilePath(), `${claimFilePath()}-wal`, `${claimFilePath()}-shm`, `${claimFilePath()}-journal`]) {
      await RNFS.unlink(leftover).catch(() => undefined);
    }
  };
  await removeClaimFile();
  log("parrot.library.claim.start", {});
  try {
    const empty = await SQLite.openDatabase({ name: CLAIM_DB_NAME, location: deviceDb(CLAIM_DB_NAME).location });
    try {
      await empty.sqlBatch(parrotLibraryMigrationStatements(0).map((sql): [string, unknown[]] => [sql, []]));
      await empty.executeSql("PRAGMA wal_checkpoint(TRUNCATE)").catch(() => undefined);
    } finally {
      await empty.close().catch(() => undefined);
    }
    const bytes = new Uint8Array(Buffer.from(await RNFS.readFile(claimFilePath(), "base64"), "base64"));
    // The key step chose "make a key" because the account had no probe: the claim says so (`checkedKeyProbe: null`),
    // and the API refuses it (412) when another device made the account's key in between (PRIV-KEY-06/10).
    const deps = phoneSnapshotDeps(() => ({ token, libraryKey }));
    const { version } = await publishLibrarySnapshotWith(bytes, 0, {
      ...deps,
      putSnapshot: (put) => deps.putSnapshot({ ...put, checkedKeyProbe: null }),
    });
    log("parrot.library.claim.done", { version });
    return { version };
  } finally {
    await removeClaimFile();
  }
};

/**
 * A snapshot carries a new key probe made with the open key, so a phone whose key the account no longer has (erased or
 * remade elsewhere) must never publish one: it would make its old key the account's again for every device
 * (UX-KEY-01). Each save checks the probe right before its PUT; a failed meta request rejects, as the PUT would.
 */
const keyCheckedSnapshotDeps = (deps: LibrarySnapshotPublishDeps): LibrarySnapshotPublishDeps => ({
  ...deps,
  putSnapshot: async (put) => {
    const { token, libraryKey } = openSession();
    const meta = await getLibraryMeta(token, "parrot");
    const verdict = await keptLibraryKeyVerdict(libraryKey, meta, decryptBase64ToBytes);
    if (keptLibraryKeyIsStale(verdict)) {
      log("parrot.library.snapshot.key_mismatch", { verdict });
      throw new Error("KEY_MISMATCH");
    }
    // The probe just checked rides the PUT: the API refuses it when the account's key changed since (PRIV-KEY-06/10).
    return deps.putSnapshot({ ...put, checkedKeyProbe: meta.keyProbe ?? null });
  },
});

/** Every change the phone saves goes through this one queue, each built on the library the previous one left. */
const saver = createPhoneOpsSaver({
  current: openState,
  loadLatest: async () => {
    await reopen();
    return openState();
  },
  run: async (statements) => {
    if (!db) throw new Error("LIBRARY_NOT_OPEN");
    await db.sqlBatch(statements.map(({ sql, params }): [string, unknown[]] => [sql, [...params]]));
  },
  readBytes: async () => {
    if (!db) throw new Error("LIBRARY_NOT_OPEN");
    // Android opens SQLite in WAL mode: fold the log into the file before reading it.
    await db.executeSql("PRAGMA wal_checkpoint(TRUNCATE)");
    return new Uint8Array(Buffer.from(await RNFS.readFile(dbPath(), "base64"), "base64"));
  },
  published: (version) => {
    openedVersion = version;
    void recordLibraryCopy();
  },
  reload: reopen,
  keep: keepOpenCopy,
  changed: libraryChanged,
  snapshot: keyCheckedSnapshotDeps(phoneSnapshotDeps(openSession)),
  now: Date.now,
  newId: () => crypto.randomUUID(),
  log: (message) => console.log(message),
});

/**
 * Saves playlist and heart edits (PAR-PL-02/03/04) as the account's next library snapshot; resolves to its version.
 * Rejects when the save failed, with the server's library open again.
 */
export const saveLibraryEdits = saver.savePlaylistEdits;

/**
 * Opens the server's library again when it holds a newer snapshot than the one open here: a change saved on another
 * device (PAR-SYNC-01). Runs in the save queue, so it never reopens under a save, and a save of this phone's own that the
 * stream reports is already open by then. Resolves to the version now open, or `null` when nothing changed.
 */
export const catchUpLibrary = (snapshotVersion: number): Promise<number | null> =>
  saver.serial(async () => {
    if (!db || !session || snapshotVersion <= openedVersion) return null;
    const from = openedVersion;
    await reopen();
    log("parrot.library.caught_up", { from, to: openedVersion });
    libraryChanged();
    return openedVersion;
  });

/** The open library as the shared planners read it (@space/parrot-core). */
export const libraryQuery: ParrotLibraryQuery = <T>(sql: string, params: readonly unknown[] = []) => query<T>(sql, [...params]);

/**
 * PAR-HOME-02: the profile's last session any device saved, as the open library holds it; null with no library open
 * or none saved yet. `scope` is the profile's (ACCT-SQUAD-02).
 */
export const readLastSession = async (scope: ViewingScope): Promise<SavedQueue | null> => (db ? readParrotLastSession(libraryQuery, scope) : null);

/** STOR-USE-01: what each album takes of the account's storage, for Settings; rejects while no library is open. */
export const readStorageByAlbum = async (): Promise<StorageByTitle> => {
  const { objects } = await listStorageObjectsByApp(openSession().token, "parrot");
  if (!db) throw new Error("library not open");
  const storage = await parrotStorageByAlbum(libraryQuery, objects);
  log("parrot.library.storage_by_album", { pieces: objects.length, albums: storage.titles.length, totalBytes: storage.totalBytes, otherBytes: storage.otherBytes });
  return storage;
};

/** The same reader as the plan panel takes it, on the phone and the TV. */
export const storageByAlbumSource: StorageByTitleSource = { appId: "parrot", load: readStorageByAlbum };

/**
 * PAR-HOME-02: the profile's plays from every device, as the open library holds them; null with no library open or
 * none saved yet. Home shows them merged with the phone's own.
 */
export const readListeningHistory = async (scope: ViewingScope): Promise<ListeningHistory | null> => (db ? readParrotListeningHistory(libraryQuery, scope) : null);

/**
 * Publishes this phone's Home (its session and its plays) to the profile's in the library, in one save in the save
 * queue; nothing when no library is open or it already holds them (another device's newer pause wins, plays merge).
 * Resolves to the version, or null.
 */
export const saveHome = (scope: ViewingScope, home: ParrotHome): Promise<number | null> =>
  saver.serial(async () => {
    if (!db) return null;
    const plan = () => planParrotHome(libraryQuery, scope, home, { now: Date.now(), newId: () => crypto.randomUUID() });
    const ops = await plan();
    if (!ops.length) return null;
    log("parrot.library.home.save", {
      session: home.session ? { songs: home.session.songs.length, position: home.session.position, positionMs: Math.round(home.session.positionMs), savedAt: home.session.savedAt } : null,
      historyAlbums: home.history?.albums.length ?? null,
      ops: ops.length,
    });
    return saver.publish("home", ops, plan);
  });

const openLibraryMoves = parrotProfileLibraryMoves({
  ready: async () => undefined,
  query: () => libraryQuery,
  save: async (what, ops) => void (await saver.serial(() => saver.publish(what, ops, () => ops))),
  newId: () => crypto.randomUUID(),
  log: (message) => console.log(message),
});

const libraryMovesNow = (): ProfileLibraryMoves => {
  if (db) return openLibraryMoves;
  if (libraryMissing) return NO_LIBRARY_MOVES;
  throw new Error("LIBRARY_NOT_OPEN");
};

/**
 * What deleting a profile or making another one the main does to the profiles' rows in the library (ACCT-PROF-02,
 * ACCT-SQUAD-02), published like any other change. Nothing to move when the account has no library yet; the library
 * must be open otherwise (the store reports the phone as offline).
 */
export const profileLibraryMoves: ProfileLibraryMoves = {
  ensureReady: async () => libraryMovesNow().ensureReady(),
  wipeProfileViewing: async (profileId) => libraryMovesNow().wipeProfileViewing(profileId),
  promoteProfileToMain: async (profileId) => libraryMovesNow().promoteProfileToMain(profileId),
  healMainPromotion: async (profileId) => libraryMovesNow().healMainPromotion(profileId),
  listViewingProfileIds: async () => libraryMovesNow().listViewingProfileIds(),
};

const planDelete = (target: ParrotManageTarget) => planParrotDelete(libraryQuery, target, { now: Date.now(), newId: () => crypto.randomUUID() });

/** Removes stored objects from the account's Parrot storage (`x-space-app: parrot`). */
const deleteObjects = (keys: string[]) =>
  sdk.unwrap(
    sdk.deleteStorageObjects({
      client: sdk.createSpaceClient({ baseUrl: API_BASE_URL, token: openSession().token }),
      headers: { [SPACE_APP_HEADER]: "parrot" },
      body: { keys },
    })
  );

/** STOR-PLACE-06: deletes the stored pieces nothing in the library uses any more; null when it could not judge them. */
export const deleteLeftovers = (): Promise<ParrotLeftoverReport | null> =>
  saver.serial(async () => {
    const { token } = openSession();
    return deleteParrotLeftovers({
      listStored: async () => (await listStorageObjectsByApp(token, "parrot")).objects,
      serverVersion: async () => {
        const meta = await getLibraryMeta(token, "parrot");
        return meta.snapshotVersion ?? meta.version ?? 0;
      },
      openVersion: () => (db && session?.token === token ? openedVersion : null),
      query: libraryQuery,
      remove: deleteObjects,
      now: Date.now,
    });
  });

/** What a delete would remove, for the confirm dialog (PAR-LIB-03): nothing is changed. */
export const previewDelete = async (target: ParrotManageTarget): Promise<{ trackCount: number; albumCount: number }> => {
  const plan = await planDelete(target);
  return { trackCount: plan.trackCount, albumCount: plan.albumCount };
};

/**
 * PAR-LIB-03: deletes a song, an album or an artist, as the desktop does: the stored files first (if storage refuses,
 * nothing is removed), then the rows, published as the next snapshot. Resolves to the library version after it.
 */
export const deleteFromLibrary = (target: ParrotManageTarget): Promise<number> =>
  saver.serial(async () => {
    const plan = await planDelete(target);
    log("parrot.library.delete", { kind: target.kind, tracks: plan.trackCount, albums: plan.albumCount, objects: plan.objectKeys.length, ops: plan.ops.length });
    if (plan.ops.length === 0) return openedVersion;
    if (plan.objectKeys.length > 0) await deleteObjects(plan.objectKeys);
    try {
      return await saver.publish(`delete ${target.kind} ${target.id}`, plan.ops, async () => (await planDelete(target)).ops);
    } finally {
      coverKeys = null;
    }
  });

/**
 * PAR-LIB-12: looks the album up in our music library and stores the found song list as its track list, so the songs
 * the user deleted show greyed. Saved through the same queue as any edit (planned again on a library another device
 * published); `version` is the library's after the save, null when nothing was saved.
 */
export const refreshAlbumSongs = async (
  albumId: string,
  albums: (question: MusicAlbumsQuery) => Promise<{ results: MusicAlbum[] }>
): Promise<{ result: ParrotAlbumRefreshResult; version: number | null }> => {
  let version: number | null = null;
  const result = await refreshParrotAlbumSongList({
    query: libraryQuery,
    albumId,
    albums,
    publish: async (ops) => {
      const kept = () => rebaseParrotAlbumSongListOps(libraryQuery, ops);
      if ((await kept()).length === 0) return true;
      try {
        version = await saver.save(`album ${albumId} song list`, kept);
        return true;
      } catch (error) {
        log("parrot.album_refresh.save_failed", { albumId, message: error instanceof Error ? error.message : String(error) });
        return false;
      }
    },
    now: Date.now,
    newId: () => crypto.randomUUID(),
    log: (message, detail) => log("parrot.album_refresh", { message, ...detail }),
  });
  log("parrot.album_refresh.done", { albumId, ...result, saved: version !== null });
  return { result, version };
};

/**
 * The library as the edit dialog's autocomplete ranks it (PAR-META-18): every artist, album and song with the names it
 * is matched on. Read once when the dialog opens (and again after the library changed), never per keystroke.
 */
export const readSuggestLibrary = async (): Promise<ParrotSuggestLibrary> => {
  const [artists, albums, tracks] = await Promise.all([
    query<ParrotSuggestLibrary["artists"][number]>("SELECT id, name FROM artists"),
    query<ParrotSuggestLibrary["albums"][number]>(
      `SELECT al.id AS id, al.title AS title, COALESCE(ar.name, '') AS artist, al.year AS year, al.kind AS kind, al.music_id AS musicId
         FROM albums al LEFT JOIN artists ar ON ar.id = al.album_artist_id`
    ),
    query<ParrotSuggestLibrary["tracks"][number]>(
      `SELECT t.id AS id, t.title AS title, COALESCE(ar.name, '') AS artist, t.album_id AS albumId, al.title AS album,
              t.number AS number, t.disc AS disc, COALESCE(t.year, al.year) AS year
         FROM tracks t LEFT JOIN artists ar ON ar.id = t.artist_id LEFT JOIN albums al ON al.id = t.album_id`
    ),
  ]);
  log("parrot.library.suggest_read", { artists: artists.length, albums: albums.length, tracks: tracks.length });
  return { artists, albums, tracks };
};

/** The cover of an album picked in the edit dialog's autocomplete, by its lookup id, for review; nothing is saved. */
export const fetchSuggestionCover = async (coverId: string, client: Pick<MetadataClient, "musicCover">): Promise<ParrotEditCover | null> => {
  const { cover } = await client.musicCover(coverId, 500);
  return cover ? { kind: "file", bytes: new Uint8Array(Buffer.from(cover.base64, "base64")), mime: cover.mime } : null;
};

/** The details the edit form opens with (PAR-META-16): a song's or an album's current values; null when it is gone. */
export const getEditValues = async (target: ParrotManageTarget): Promise<ParrotEditValues> => {
  if (target.kind === "track") {
    const edit = await parrotTrackEditValues(libraryQuery, target.id);
    return edit && { kind: "track", edit };
  }
  if (target.kind !== "album") return null;
  const values = await parrotAlbumEditValues(libraryQuery, target.id);
  if (!values) return null;
  const { coverObjectKey: _cover, ...edit } = values;
  return { kind: "album", edit };
};

/** The artist form's values (PAR-META-31): the artist's name and the key of its photo's small copy; null when it is gone. */
export const getArtistEditValues = (artistId: string) => parrotArtistEditValues(libraryQuery, artistId);

/**
 * PAR-META-16/17: saves edited details of a song or an album, and an album's new cover (sealed with the library key
 * in both sizes), through the shared `saveParrotEdit`. Resolves to the library version after it; rejects when nothing
 * was saved.
 */
export const editDetails = (target: ParrotEditTarget, cover: ParrotEditCover | null): Promise<number> =>
  saver.serial(async () => {
    const { token, libraryKey } = openSession();
    let version = openedVersion;
    try {
      const result = await saveParrotEdit<null, { ok: true }>({
        target,
        cover,
        db: null,
        scope: activeViewingScope(),
        query: () => libraryQuery,
        makeCoverCopies: phoneCoverCopies,
        storeCover: async (bytes) => {
          const sealed = await encryptBytesToBytes(libraryKey, bytes);
          await phoneSongStartHold.whenFree("edited_cover");
          return uploadStorageObjectViaTunnel(token, `assets/${crypto.randomUUID()}`, sealed, {
            objectNamespace: "library",
            contentType: "application/octet-stream",
            clientType: "mobile",
            clientVersion: "parrot-mobile",
            counting: { role: "artwork" },
          });
        },
        publish: async (ops, build) => {
          version = await saver.publish(`edit ${target.kind} ${target.id}`, ops, () => build(null));
          return { ok: true };
        },
        deleteObjects,
        newId: () => crypto.randomUUID(),
        log: (message) => console.log(message),
        fail: (message) => console.warn(message),
      });
      if (result !== "unchanged" && !result.ok) throw new Error(result.error);
      return version;
    } finally {
      coverKeys = null;
    }
  });

/** The song's lyrics as the Lyrics sheet draws them (PAR-LYR-01); null when it has none or the library is closed. */
export const readTrackLyrics = async (trackId: string): Promise<ParrotLyrics | null> => {
  if (!db) return null;
  return toParrotLyrics((await query<ParrotLyricsRow>(TRACK_LYRICS_SQL, [trackId]))[0]);
};

/**
 * PAR-LYR-05: asks our lyrics library for the words of a song whose file has none (only its names, length and
 * id in the metadata go out, through an anonymous ticket) and keeps an answer in the library like any edit. Resolves to
 * what the sheet shows now; a failed lookup or save rejects.
 */
export const fetchTrackLyrics = async (
  trackId: string,
  lookup: (question: MusicLyricsQuery) => Promise<MusicLyrics>
): Promise<{ outcome: "found" | "none"; lyrics: ParrotLyrics | null }> => {
  const read = <Row,>(sql: string, params?: readonly (string | number | null)[]) => query<Row>(sql, [...(params ?? [])]);
  const found = await fetchParrotLyrics({ query: read, trackId, lookup, now: Date.now, newId: () => crypto.randomUUID() });
  log("lyrics.fetch", { trackId, kind: found.kind });
  // "No lyrics" is kept too, so every device shows it as final (PAR-LYR-04); a later fetch asks again.
  if (found.kind === "found" || found.kind === "none") {
    const op = found.op;
    await saver.save(`lyrics for song ${trackId}`, async () => parrotLyricsOpsToKeep([op], await query<{ id: string; source: string | null }>(PARROT_LYRICS_KEEP_SQL)));
  }
  const lyrics = await readTrackLyrics(trackId);
  return { outcome: lyrics?.synced || lyrics?.plain ? "found" : "none", lyrics };
};

/**
 * PAR-LYR-08/11: keeps (`lyrics` given) or removes (null) the user's own lyrics of a song like any edit, and resolves
 * to what the sheet shows now. Lyrics with no words reject.
 */
export const saveOwnLyrics = async (trackId: string, lyrics: ParrotOwnLyrics | null): Promise<ParrotLyrics | null> => {
  const context = { now: Date.now(), newId: () => crypto.randomUUID() };
  const op = lyrics ? planParrotOwnLyrics(trackId, lyrics, context) : planParrotRemoveOwnLyrics(trackId, context);
  if (!op) throw new Error("The lyrics have no words.");
  await saver.save(`${lyrics ? "own lyrics of" : "own lyrics removed from"} song ${trackId}`, async () =>
    parrotLyricsOpsToKeep([op], await query<{ id: string; source: string | null }>(PARROT_LYRICS_KEEP_SQL))
  );
  log(lyrics ? "lyrics.own_set" : "lyrics.own_remove", { trackId });
  return readTrackLyrics(trackId);
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * The songs the phone's automatic pass still has to settle (PAR-LYR-06): the Lyrics sheet says "Looking for lyrics…"
 * for them and reads its song again when this set changes.
 */
export const lyricsPending = createParrotLyricsPending();

/** The library opened while a pass runs: its songs never looked up wait for the next pass, pending from now on. */
export const queueAutoLyrics = (): Promise<void> => queueParrotAutoLyrics(libraryQuery, lyricsPending);

/**
 * PAR-LYR-01: the automatic lookup on the phone, the same pass the desktop runs (`runParrotAutoLyrics`): every song
 * never looked up is asked for its words one at a time, and each batch of answers (the words, or the final "No
 * lyrics") is saved like any edit, through the same queue. Songs deleted meanwhile are left out of a batch, also when
 * it is planned again on a library another device published. `saved` gets each new library version. Nothing is saved
 * once `signal` is aborted (sign-out). The songs still to settle are held in `lyricsPending`.
 */
export const autoFetchLyrics = (args: {
  lookup: (question: MusicLyricsQuery) => Promise<MusicLyrics>;
  signal: AbortSignal;
  canSpend: ParrotCanSpend;
  saved: (version: number) => void;
}): Promise<ParrotAutoLyricsReport> =>
  runParrotAutoLyrics({
    query: () => libraryQuery,
    lookup: args.lookup,
    publish: async (ops) => {
      if (args.signal.aborted || !db) return false;
      const existing = async () => parrotLyricsOpsToKeep(ops, await query<{ id: string; source: string | null }>(PARROT_LYRICS_KEEP_SQL));
      if ((await existing()).length === 0) return true;
      try {
        const version = await saver.save(`lyrics for ${ops.length} song(s), looked up on their own`, existing);
        args.saved(version);
        return true;
      } catch (error) {
        log("lyrics.auto_save_failed", { message: error instanceof Error ? error.message : String(error) });
        return false;
      }
    },
    onError: (error, failedInARow) => {
      log("lyrics.auto_lookup_failed", { failedInARow, message: error instanceof Error ? error.message : String(error) });
      return parrotAutoLyricsOnError(error, failedInARow);
    },
    now: Date.now,
    newId: () => crypto.randomUUID(),
    sleep,
    signal: args.signal,
    pending: lyricsPending,
    canSpend: args.canSpend,
  });

/** Seals one picture copy (cover or artist photo) with the library key and stores it; resolves to its object key. */
export const storeSealedCopy = async (bytes: Uint8Array): Promise<string> => {
  const { token, libraryKey } = openSession();
  const sealed = await encryptBytesToBytes(libraryKey, bytes);
  await phoneSongStartHold.whenFree("picture_copy");
  return uploadStorageObjectViaTunnel(token, `assets/${crypto.randomUUID()}`, sealed, {
    objectNamespace: "library",
    contentType: "application/octet-stream",
    clientType: "mobile",
    clientVersion: "parrot-mobile",
    counting: { role: "artwork" },
  });
};

/**
 * PAR-META-15: the artist-photo pass on the phone, the same one the desktop runs (`runParrotAutoArtistPictures`):
 * every artist with an id in the metadata and no photo is asked for one, a found photo is sealed with the library key in
 * both sizes like an album cover, and each batch is saved like any edit, through the same queue (planned again on a
 * library another device published: artists gone are left out, a rename made there is kept). `saved` gets each new
 * library version; `onWaiting` the artists still to ask (their photos shimmer, PAR-META-20). Nothing is saved once
 * `signal` is aborted (sign-out).
 */
export const autoFetchArtistPictures = (args: {
  lookup: (artistId: string) => Promise<{ image: MusicArtistImage | null }>;
  albums: (question: MusicAlbumsQuery) => Promise<{ results: MusicAlbum[] }>;
  recordings: (question: MusicRecordingsQuery) => Promise<{ results: MusicRecording[] }>;
  signal: AbortSignal;
  canSpend: ParrotCanSpend;
  saved: (version: number) => void;
  onWaiting: (artistIds: readonly string[]) => void;
}): Promise<ParrotAutoArtistPicturesReport> =>
  runParrotAutoArtistPictures({
    query: () => libraryQuery,
    lookup: args.lookup,
    albums: args.albums,
    recordings: args.recordings,
    fromBase64: (base64) => new Uint8Array(Buffer.from(base64, "base64")),
    makeCopies: phoneCoverCopies,
    store: storeSealedCopy,
    publish: async (ops) => {
      if (args.signal.aborted || !db) return false;
      const existing = () => rebaseParrotArtistPictureOps(libraryQuery, ops);
      if ((await existing()).length === 0) return true;
      try {
        args.saved(await saver.save(`photos for ${ops.length} artist(s), looked up on their own`, existing));
        return true;
      } catch (error) {
        log("artist_pictures.auto_save_failed", { message: error instanceof Error ? error.message : String(error) });
        return false;
      }
    },
    onError: (error, failedInARow) => {
      log("artist_pictures.auto_lookup_failed", { failedInARow, message: error instanceof Error ? error.message : String(error) });
      return parrotAutoLyricsOnError(error, failedInARow);
    },
    onWaiting: args.onWaiting,
    now: Date.now,
    newId: () => crypto.randomUUID(),
    sleep,
    signal: args.signal,
    canSpend: args.canSpend,
  });

/** The phone's memory of the cover lookups, read once before a pass; each answer is kept at once. */
const loadAlbumCoversAsked = async (): Promise<ParrotAlbumCoversAsked> => {
  const askedAt = new Map<string, number>();
  try {
    const kept = await AsyncStorage.getItem(ALBUM_COVERS_ASKED_KEY);
    for (const [albumId, at] of Object.entries(kept ? (JSON.parse(kept) as Record<string, unknown>) : {})) if (typeof at === "number") askedAt.set(albumId, at);
  } catch (error) {
    log("album_covers.asked_read_failed", { message: error instanceof Error ? error.message : String(error) });
  }
  return {
    at: (albumId) => askedAt.get(albumId) ?? null,
    mark: (albumId, at) => {
      askedAt.set(albumId, at);
      AsyncStorage.setItem(ALBUM_COVERS_ASKED_KEY, JSON.stringify(Object.fromEntries(askedAt))).catch((error: unknown) =>
        log("album_covers.asked_write_failed", { albumId, message: error instanceof Error ? error.message : String(error) })
      );
    },
  };
};

/**
 * PAR-META-20: the album-cover pass on the phone, the same one the desktop runs (`runParrotAutoAlbumCovers`): every
 * album with a known id in the metadata and no cover is asked for one, a found cover is sealed with the library key in both
 * sizes, and each batch is saved like any edit, through the same queue (planned again on a library another device
 * published: albums gone or given a cover meanwhile are left out). Which albums were asked lately is remembered on this
 * device only. `onWaiting` gets the albums still to ask (their covers shimmer); `saved` gets each new library version.
 * Nothing is saved once `signal` is aborted (sign-out).
 */
export const autoFetchAlbumCovers = async (args: {
  lookup: (albumId: string, size: MusicCoverSize) => Promise<{ cover: MusicImage | null }>;
  signal: AbortSignal;
  canSpend: ParrotCanSpend;
  saved: (version: number) => void;
  onWaiting: (albumIds: readonly string[]) => void;
}): Promise<ParrotAutoAlbumCoversReport> =>
  runParrotAutoAlbumCovers({
    query: () => libraryQuery,
    lookup: args.lookup,
    fromBase64: (base64) => new Uint8Array(Buffer.from(base64, "base64")),
    makeCopies: phoneCoverCopies,
    store: storeSealedCopy,
    publish: async (ops) => {
      if (args.signal.aborted || !db) return false;
      const existing = () => rebaseParrotAlbumCoverOps(libraryQuery, ops);
      if ((await existing()).length === 0) return true;
      try {
        const version = await saver.save(`covers for ${ops.length} album(s), looked up on their own`, existing);
        coverKeys = null;
        args.saved(version);
        return true;
      } catch (error) {
        log("album_covers.auto_save_failed", { message: error instanceof Error ? error.message : String(error) });
        return false;
      }
    },
    asked: await loadAlbumCoversAsked(),
    onError: (error, failedInARow) => {
      log("album_covers.auto_lookup_failed", { failedInARow, message: error instanceof Error ? error.message : String(error) });
      return parrotAutoLyricsOnError(error, failedInARow);
    },
    onWaiting: args.onWaiting,
    now: Date.now,
    newId: () => crypto.randomUUID(),
    sleep,
    signal: args.signal,
    canSpend: args.canSpend,
  });

/** The phone's memory of the last music-copy check, read once before a pass. */
const loadCopyChangesCheck = async (): Promise<ParrotCopyCheck> => {
  try {
    const kept = await AsyncStorage.getItem(COPY_CHANGES_CHECK_KEY);
    const stored = (kept ? JSON.parse(kept) : {}) as Partial<ParrotCopyCheck>;
    return { checkedAt: typeof stored.checkedAt === "number" ? stored.checkedAt : null, version: typeof stored.version === "string" ? stored.version : null };
  } catch (error) {
    log("copy_changes.check_read_failed", { message: error instanceof Error ? error.message : String(error) });
    return { checkedAt: null, version: null };
  }
};

/**
 * PAR-COPY-01: the music-copy refresh on the phone, the same pass the desktop runs (`runParrotCopyChanges`): at most
 * once a day, ONE shared list of the albums each new copy changed is asked, and only the held, unedited albums on it
 * are looked up and saved like any edit, through the same queue (planned again on a library another device published).
 * The last check is remembered on this device only. Nothing is saved once `signal` is aborted (sign-out).
 */
export const autoRefreshCopyChanges = async (args: {
  changes: ParrotCopyChangesArgs["changes"];
  albums: ParrotCopyChangesArgs["albums"];
  signal: AbortSignal;
  canSpend: ParrotCanSpend;
  saved: (version: number) => void;
}): Promise<ParrotCopyChangesReport> => {
  let remembered = await loadCopyChangesCheck();
  return runParrotCopyChanges({
    query: () => libraryQuery,
    changes: args.changes,
    albums: args.albums,
    publish: async (ops) => {
      if (args.signal.aborted || !db) return false;
      const existing = () => rebaseParrotCopyRefreshOps(libraryQuery, ops);
      if ((await existing()).length === 0) return true;
      try {
        args.saved(await saver.save(`details of ${ops.filter((op) => op.type === "album.upsert").length} album(s) refreshed from a new copy`, existing));
        return true;
      } catch (error) {
        log("copy_changes.save_failed", { message: error instanceof Error ? error.message : String(error) });
        return false;
      }
    },
    memory: {
      read: () => remembered,
      write: (next) => {
        remembered = next;
        AsyncStorage.setItem(COPY_CHANGES_CHECK_KEY, JSON.stringify(next)).catch((error: unknown) =>
          log("copy_changes.check_write_failed", { message: error instanceof Error ? error.message : String(error) })
        );
      },
    },
    onError: (error, failedInARow) => {
      log("copy_changes.lookup_failed", { failedInARow, message: error instanceof Error ? error.message : String(error) });
      return parrotAutoLyricsOnError(error, failedInARow);
    },
    now: Date.now,
    newId: () => crypto.randomUUID(),
    sleep,
    signal: args.signal,
    canSpend: args.canSpend,
  });
};

/** Stores one sealed piece of a song; `declaredBytes` is what it counts for in the account's storage (STOR-USE-02). */
export const uploadSongPiece = (
  rawKey: string,
  sealed: Uint8Array | TunnelUploadSource,
  { placementId, declaredBytes }: { placementId: string; declaredBytes: number }
): Promise<string> =>
  uploadStorageObjectViaTunnel(openSession().token, rawKey, sealed, {
    objectNamespace: "media",
    contentType: "application/octet-stream",
    clientType: "mobile",
    clientVersion: "parrot-mobile",
    placementId,
    counting: { role: "source", declaredBytes },
  });

/**
 * Saves the ops `rebase` plans as the account's next library, in the save queue; planned again on a library another
 * device published first. `what` names them in the log. Nothing is saved once `signal` is aborted.
 */
export const publishSongOps = (args: {
  what: string;
  signal: AbortSignal;
  saved: (version: number) => void;
  rebase: (library: ParrotLibraryQuery) => Promise<ParrotLibraryOp[]>;
}): Promise<void> =>
  saver.serial(async () => {
    args.signal.throwIfAborted();
    if (!db) throw new Error("LIBRARY_NOT_OPEN");
    const plan = () => args.rebase(libraryQuery);
    const ops = await plan();
    if (ops.length === 0) return;
    const version = await saver.publish(`${ops.length} op(s) ${args.what}`, ops, plan);
    coverKeys = null;
    args.saved(version);
  });

/** The open library's key; throws when none is open. */
export const openLibraryKey = (): string => openSession().libraryKey;

/** Whether the account's songs are stored split (PAR-FMT-01), as the server says now. */
export const splitsOriginals = async (): Promise<boolean> => (await getLibraryMeta(openSession().token, "parrot")).splitOriginals === true;

/** Files larger than this stay whole on the phone (peak memory is about three times the file); a computer converts them. */
const CONVERT_MAX_BYTES = 128 * 1024 * 1024;

/** The conversion memory on the phone; null for none or anything unreadable (the pass then starts over, idempotently). */
const readConversionMemory = async (): Promise<ParrotOriginalConversionMemory | null> => {
  try {
    const raw = await AsyncStorage.getItem(CONVERT_ORIGINALS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ParrotOriginalConversionMemory> | null;
    if (!parsed || typeof parsed.pending !== "object" || !parsed.pending || typeof parsed.skipped !== "object" || !parsed.skipped) {
      log("convert_originals.memory_invalid", {});
      return null;
    }
    return { pending: parsed.pending, skipped: parsed.skipped };
  } catch (error) {
    log("convert_originals.memory_read_failed", { message: error instanceof Error ? error.message : String(error) });
    return null;
  }
};

/** Waits `ms`, or less when `signal` aborts. */
const sleepUnless = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done);
  });

/**
 * PAR-FMT-01: the phone's pass converting the songs stored whole into the split format, the same pass every Parrot
 * client runs (`runParrotOriginalConversion`). It runs once the library is loaded and the account's library is in the
 * split format (`LibraryMeta.splitOriginals`); each converted song is saved like any edit, through the same queue
 * (planned again on a library another device published). What it has stored and not yet settled is remembered on the
 * phone (removed at sign-out), so a pass cut short (app killed, sign-out) carries on at the next one. `saved` gets each
 * published version; `converted` the files whose new row was just published (a kept copy of them is fetched again).
 */
export const autoConvertOriginals = async (args: {
  signal: AbortSignal;
  saved: (version: number) => void;
  converted?: (fileIds: string[]) => void;
}): Promise<ParrotOriginalConversionReport> => {
  const remembered = await readConversionMemory();
  // The pass changes its remembered entries in place, so which files were already published is kept apart.
  const published = new Set(
    Object.entries(remembered?.pending ?? {})
      .filter(([, entry]) => entry.publishedAt != null)
      .map(([fileId]) => fileId)
  );
  return runParrotOriginalConversion({
    query: () => libraryQuery,
    download: (objectKey) =>
      downloadStorageObjectViaTunnel(openSession().token, objectKey, { clientType: "mobile", clientVersion: "parrot-mobile", purpose: "export" }),
    open: (sealed) => openSfv1(openSession().libraryKey, sealed),
    seal: (plain) => sealSfv1(openSession().libraryKey, plain),
    upload: uploadSongPiece,
    deleteObjects: async (keys) => {
      await deleteObjects(keys);
    },
    reads: phoneChunkReads,
    whenFree: () => phoneSongStartHold.whenFree("convert_originals"),
    publish: (rebase) => publishSongOps({ what: "converting a song stored whole", signal: args.signal, saved: args.saved, rebase }),
    storeCover: async (picture) => {
      const copies = await phoneCoverCopies(picture.bytes);
      if (!copies) return null;
      return {
        coverObjectKey: await storeSealedCopy(copies.large),
        coverThumbObjectKey: copies.thumb ? await storeSealedCopy(copies.thumb) : null,
      };
    },
    memory: {
      read: () => remembered,
      write: async (next) => {
        // Aborted at sign-out (or the key forgotten): the memory was removed with the library; writing it back would
        // hand this account's pass to the next one on the phone.
        if (args.signal.aborted) {
          log("convert_originals.memory_not_written", {});
          return;
        }
        const fresh = Object.entries(next.pending)
          .filter(([fileId, entry]) => entry.publishedAt != null && !published.has(fileId))
          .map(([fileId]) => fileId);
        for (const fileId of fresh) published.add(fileId);
        await AsyncStorage.setItem(CONVERT_ORIGINALS_KEY, JSON.stringify(next));
        if (fresh.length > 0) args.converted?.(fresh);
      },
    },
    newId: () => crypto.randomUUID(),
    now: Date.now,
    sleep: sleepUnless,
    signal: args.signal,
    log: (line) => console.log(line),
    maxBytes: CONVERT_MAX_BYTES,
  });
};

/** The filters `scope`'s playlist keeps itself up to date with (PAR-PL-07); null for any other playlist. */
const playlistFilters = async (scope: ViewingScope, playlistId: string): Promise<ParrotLibraryFilters | null> => {
  if ((await query<{ name: string }>(PLAYLIST_FILTER_TABLES_SQL)).length === 0) return null;
  const [row] = await query<{ filters: string }>("SELECT filters FROM playlist_filters WHERE playlist_id = ?", [parrotScopedId(scope, playlistId)]);
  return row ? decodeParrotPlaylistFilters(row.filters) : null;
};

/**
 * One of the active profile's playlists' songs in its order, with their album's cover keys (ACCT-SQUAD-02). A playlist
 * that keeps itself up to date: the songs its filters keep now, newest added first unless `sorted` (PAR-PL-07).
 */
export const listPlaylistSongs = async (playlistId: string, sorted?: ParrotSmartPlaylistSort | null): Promise<Array<WithCoverKeys<SongRow>>> => {
  const scope = activeViewingScope();
  const filters = isLikedPlaylist(playlistId) ? null : await playlistFilters(scope, playlistId);
  if (!filters) return withCoverKeys(await query<SongRow>(PLAYLIST_SONGS_SQL, [parrotScopedId(scope, playlistId)]), (song) => song.albumId);
  const liked = await query<{ trackId: string }>("SELECT track_id AS trackId FROM playlist_tracks WHERE playlist_id = ?", [
    parrotScopedId(scope, PARROT_LIKED_PLAYLIST_ID),
  ]);
  const { songs, context } = await songsToMatch(new Set(liked.map((row) => row.trackId)), scope);
  return parrotSmartPlaylistSongs(songs, filters, context, sorted);
};

/** The kept file of the cover stored under `objectKey`, downloaded and opened first when needed; null when none. */
export const coverUri = (objectKey: string | null | undefined) => covers.uriFor(objectKey);

/** The kept file of the cover stored under `objectKey` when it is already there; null otherwise (nothing is fetched). */
export const keptCoverUri = (objectKey: string | null | undefined) => covers.kept(objectKey);

/** Every stored file of `trackId`: its originals and its light copy (PAR-FMT-02); none when it has no stored file. */
export const trackFiles = async (trackId: string): Promise<TrackFileRow[]> =>
  (await query<RawTrackFileRow>(TRACK_FILES_SQL, [trackId])).map(toTrackFileRow);

/** `file` laid out for the media proxy: its chunk objects. */
export const chunkedFile = async (file: TrackFileRow): Promise<ChunkedFile> =>
  toChunkedFile(file, await query<TrackFileChunkRow>(FILE_CHUNKS_SQL, [file.id]));

/**
 * What keeping reads of the open library, once per load (PAR-OFFL-01): songs' albums, playlists and stored files.
 * What is kept is the phone's, not a profile's (ACCT-SQUAD-03): every profile's playlists are there, by stored id.
 */
export const readKeepLibrary = async (): Promise<KeepLibrary> => {
  const [tracks, playlists, files] = await Promise.all([
    query<{ id: string; albumId: string }>("SELECT id, album_id AS albumId FROM tracks"),
    (async () => {
      const storedIds = (await query<{ name: string }>(PLAYLIST_TABLE_SQL)).length === 0 ? [] : await query<{ id: string }>("SELECT id FROM playlists");
      const scopes = parrotScopesOfIds(storedIds.map((row) => row.id));
      const perScope = await Promise.all(
        scopes.map(async (scope) => (await playlistsOf(scope)).map((playlist) => ({ ...playlist, id: parrotScopedId(scope, playlist.id) })))
      );
      return perScope.flat();
    })(),
    query<RawTrackFileRow>(ALL_TRACK_FILES_SQL),
  ]);
  return keepLibraryFromRows({ tracks, playlists, files: files.map(toTrackFileRow) });
};

/**
 * Each stored file's first chunk object, and whether the file is stored whole (not split, PAR-FMT-01): what a copy kept
 * on the phone is checked against, since a file converted to the split format names new objects. A schema 10 library
 * holds only files stored whole.
 */
export const fileLayouts = async (): Promise<Map<string, { firstObjectKey: string; whole: boolean }>> => {
  const split = (await query<{ name: string }>("SELECT name FROM pragma_table_info('track_files')")).some((column) => column.name === "header_bytes");
  const whole = split ? "(f.header_bytes IS NULL AND f.source_size_bytes IS NULL AND f.tags_object_key IS NULL)" : "1";
  const rows = await query<{ id: string; firstObjectKey: string; whole: number }>(
    `SELECT f.id AS id, c.object_key AS firstObjectKey, ${whole} AS whole FROM track_files f JOIN track_file_chunks c ON c.track_file_id = f.id AND c.idx = 0`
  );
  return new Map(rows.map((row) => [row.id, { firstObjectKey: row.firstObjectKey, whole: !!row.whole }]));
};

/** One stored file's chunk objects and its song's title and artist, for the download queue and its notification. */
export const fileForDownload = async (file: { id: string; trackId: string }) => {
  const [song] = await query<{ title: string; artistName: string }>(
    "SELECT t.title AS title, COALESCE(ar.name, '') AS artistName FROM tracks t LEFT JOIN artists ar ON ar.id = t.artist_id WHERE t.id = ?",
    [file.trackId]
  );
  return { title: song?.title ?? "", artistName: song?.artistName ?? "", chunks: await query<TrackFileChunkRow>(FILE_CHUNKS_SQL, [file.id]) };
};

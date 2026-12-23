/**
 * The phone's and TV's reader of the Home part (LIB-SYNC-29): on a device that has no library yet, what Home paints
 * from, read from the small part while the whole library downloads. The part is opened in a file of its own, read once
 * and deleted; the caller gets plain values, never an open database, so nothing can save it as the library.
 */
import { Buffer } from "buffer";
import RNFS from "react-native-fs";
import type { SQLiteDatabase } from "react-native-sqlite-storage";
import { assertLibraryCompatible, currentLibrarySupport } from "@space/library-db-definition/compatibility";
import { applyOpToHomePartAsync, parseHomePartManifest, type AsyncHomePartDb } from "@space/library-db-definition/homePart";
import { LIBRARY_HOME_PART_APPLICATION_ID } from "@space/library-db-definition/sqliteImage";
import type { MediaRow, PlaylistRow } from "@space/shared/libraryTypes";
import type { ViewingScope } from "@space/shared/profileViewing";
import { decryptBytesToBytes } from "../crypto";
import { ensureSchema } from "../librarySchema";
import { librarySqliteDb } from "../libraryStorage";
import type { LibraryTitleSettings } from "../titleSettings";
import { openSqliteDb, removeDbFile } from "./dbFiles";
import { readMediaRows, readPlaylistItems, readPlaylists, readTitleSettingRows } from "./homeReads";
import { readLibraryHomePart } from "./libraryReads";
import { fetchLibraryOpsPage } from "./opsPage";
import { createSnapshotId, decryptFileToDb } from "./snapshot";
import { queryAll } from "./sqlRows";
import { downloadChunksToFile } from "./transport";

const HOME_PART_DB_NAME = "library.home.sqlite";
const SUPPORT = currentLibrarySupport({});

/** What Home paints from while the whole library downloads. Read-only values: there is no database behind them. */
export type LibraryHomeSnapshot = {
  media: MediaRow[];
  playlists: PlaylistRow[];
  /** Media ids by playlist id. */
  playlistItems: ReadonlyMap<string, string[]>;
  titleSettings: LibraryTitleSettings;
  /** Every synced setting by key, as `readSetting` returns it. */
  settings: ReadonlyMap<string, { value: string | null; updatedAt: string }>;
  /** The library version the values show. */
  version: number;
};

/** Applies every change saved after the part; null when the server no longer has them all. */
const applyLaterChanges = async (
  db: SQLiteDatabase,
  token: string,
  keyBase64: string,
  fromVersion: number
): Promise<{ version: number; ops: number } | null> => {
  const part: AsyncHomePartDb = {
    write: async (statements) => {
      if (statements.length) await db.sqlBatch(statements.map(({ sql, params }): [string, unknown[]] => [sql, [...params]]));
    },
    get: async (sql, params) => (await queryAll(db, sql, [...params]))[0],
  };
  let version = fromVersion;
  let applied = 0;
  for (;;) {
    const page = await fetchLibraryOpsPage(token, keyBase64, version);
    assertLibraryCompatible({ opStreamVersion: page.opStreamVersion }, SUPPORT);
    if (page.tooOld) return null;
    for (const { op } of page.ops) await applyOpToHomePartAsync(part, op, createSnapshotId);
    applied += page.ops.length;
    version = page.version;
    if (!page.hasMore || page.ops.length === 0) return { version, ops: applied };
  }
};

const readSnapshot = async (db: SQLiteDatabase, scope: ViewingScope, version: number): Promise<LibraryHomeSnapshot> => {
  const playlists = await readPlaylists(db, scope);
  const playlistItems = new Map<string, string[]>();
  for (const { id } of playlists) playlistItems.set(id, await readPlaylistItems(db, scope, id));
  const settings = await queryAll<{ key: string; value: string | null; updated_at: string | null }>(
    db,
    "SELECT key, value, updated_at FROM app_settings;"
  );
  return {
    media: await readMediaRows(db, scope),
    playlists,
    playlistItems,
    titleSettings: await readTitleSettingRows(db),
    settings: new Map(settings.map((row) => [row.key, { value: row.value, updatedAt: row.updated_at ?? "" }])),
    version,
  };
};

const readPart = async (token: string, keyBase64: string, scope: ViewingScope): Promise<LibraryHomeSnapshot | null> => {
  const startedAt = Date.now();
  const info = await readLibraryHomePart(token);
  assertLibraryCompatible(
    { storageFormatVersion: info.storageFormatVersion, opStreamVersion: info.opStreamVersion },
    SUPPORT
  );
  if (!info.manifest || !info.snapshotId) {
    console.warn("library.home_part.absent", JSON.stringify({ exists: info.exists, durationMs: Date.now() - startedAt }));
    return null;
  }
  const manifest = parseHomePartManifest(
    await decryptBytesToBytes(keyBase64, new Uint8Array(Buffer.from(info.manifest, "base64"))),
    info.snapshotId
  );
  const sealedPath = `${RNFS.CachesDirectoryPath}/library-home-${info.snapshotId}.blob`;
  const dbPath = librarySqliteDb(HOME_PART_DB_NAME).path;
  // A read the system killed left its file behind.
  await removeDbFile(dbPath);
  let db: SQLiteDatabase | null = null;
  try {
    await downloadChunksToFile(token, manifest, sealedPath);
    await decryptFileToDb(keyBase64, sealedPath, dbPath);
    const downloadedMs = Date.now() - startedAt;
    db = await openSqliteDb(HOME_PART_DB_NAME);
    const [marker] = await queryAll<{ application_id: number }>(db, "PRAGMA application_id;");
    if (marker?.application_id !== LIBRARY_HOME_PART_APPLICATION_ID) throw new Error("HOME_PART_MARKER_MISSING");
    await ensureSchema(db);
    // The file is deleted right after the read: no write needs to survive a crash.
    await db.executeSql("PRAGMA synchronous=OFF;");
    const head = await applyLaterChanges(db, token, keyBase64, info.snapshotVersion);
    if (!head) {
      console.warn(
        "library.home_part.too_old",
        JSON.stringify({ snapshotVersion: info.snapshotVersion, durationMs: Date.now() - startedAt })
      );
      return null;
    }
    const home = await readSnapshot(db, scope, head.version);
    console.warn(
      "library.home_part.read",
      JSON.stringify({
        snapshotVersion: info.snapshotVersion,
        version: head.version,
        ops: head.ops,
        titles: home.media.length,
        sealedBytes: manifest.chunks.reduce((sum, chunk) => sum + chunk.size, 0),
        downloadedMs,
        durationMs: Date.now() - startedAt,
      })
    );
    return home;
  } finally {
    // Closed before the unlink: the native layer keeps connections by database name.
    await db?.close().catch(() => undefined);
    await removeDbFile(dbPath).catch(() => undefined);
    await RNFS.unlink(sealedPath).catch(() => undefined);
  }
};

let lastRead: Promise<unknown> = Promise.resolve();

/**
 * What Home shows for one viewing profile, or null when the saved library has no part (an older app saved it) or its
 * later changes are gone. Throws on a part that does not open; the caller then waits for the whole library. Reads run
 * one after the other: they share one database file.
 */
export const readLibraryHome = (
  token: string,
  keyBase64: string,
  scope: ViewingScope
): Promise<LibraryHomeSnapshot | null> => {
  const read = lastRead.then(() => readPart(token, keyBase64, scope));
  lastRead = read.catch(() => undefined);
  return read;
};

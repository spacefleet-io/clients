/**
 * The desktop runtime's reader of the Home part (LIB-SYNC-29): on a computer that has no library yet, the lists Home
 * paints from, read from the small part while the whole library downloads. The part is opened in memory, read once and
 * dropped: it is never written to this device's library files, so nothing can save it as the library.
 */
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { assertLibraryCompatible, currentLibrarySupport } from "@space/library-db-definition/compatibility";
import { applyOpToHomePart, parseHomePartManifest } from "@space/library-db-definition/homePart";
import { ensureLibrarySchema } from "@space/library-db-definition/migrations";
import { isLibraryHomePartImage } from "@space/library-db-definition/sqliteImage";
import type { LibrarySnapshot } from "@space/shared/libraryTypes";
import { MAIN_VIEWING_SCOPE, viewingScopeFor, type ViewingScope } from "@space/shared/profileViewing";
import { getLibraryHomePart, getLibraryOps } from "./api";
import { decryptBytesToBytes } from "./crypto";
import { createOrm, openDatabaseImage, type MainSqliteDatabase, type SqliteDatabase } from "./db";
import { accountLibraryDir, libraryOwnerFor, type LibraryAccount } from "./libraryAccount";
import { LibraryLists } from "./libraryLists";
import { openLibraryOpEntries } from "./libraryOpDownload";
import { scopeLogger } from "./logger";
import { decryptLibraryPayload } from "./payloadCodec";
import { downloadChunks } from "./snapshotTransport";

const logger = scopeLogger("library-home-part");
const SUPPORT = currentLibrarySupport({});

/** What Home paints from, read from a Home part. `version` is the library version the lists show. */
export type LibraryHomeLists = Required<
  Pick<LibrarySnapshot, "media" | "playlists" | "playlistItems" | "settings" | "version">
>;

class HomePartLists extends LibraryLists {
  protected readonly core: MainSqliteDatabase;
  protected readonly metadata: MainSqliteDatabase;

  constructor(db: SqliteDatabase, scope: ViewingScope) {
    super();
    this.core = createOrm(db);
    this.metadata = this.core;
    this.viewingScope = scope;
  }

  read(version: number): LibraryHomeLists {
    return {
      media: this.listMedia(),
      playlists: this.listPlaylists(),
      playlistItems: this.listPlaylistItemsMap(),
      settings: this.listSettingsMap(),
      version,
    };
  }
}

/** Applies every change saved after the part; null when the server no longer has them all. */
const applyLaterChanges = async (
  db: SqliteDatabase,
  token: string,
  keyBase64: string,
  fromVersion: number
): Promise<{ version: number; ops: number } | null> => {
  const part = {
    run: (sql: string, params: ReadonlyArray<unknown>) => void db.prepare(sql).run(...params),
    get: (sql: string, params: ReadonlyArray<string>) => db.prepare(sql).get(...params) as Record<string, unknown> | undefined,
  };
  let version = fromVersion;
  let applied = 0;
  for (;;) {
    const page = await getLibraryOps(token, version);
    assertLibraryCompatible({ opStreamVersion: page.opStreamVersion }, SUPPORT);
    if (page.tooOld) return null;
    const ops = await openLibraryOpEntries(token, keyBase64, page.ops);
    db.transaction(() => {
      for (const op of ops) applyOpToHomePart(part, op, randomUUID);
    })();
    applied += ops.length;
    version = page.version;
    if (!page.hasMore || page.ops.length === 0) return { version, ops: applied };
  }
};

/**
 * The account's Home lists for one viewing profile, or null when the saved library has no part (an older app saved
 * it), or its later changes are gone. Throws on a part that does not open; the caller then waits for the whole library.
 */
export const readLibraryHomeLists = async (
  token: string,
  keyBase64: string,
  scope: ViewingScope = MAIN_VIEWING_SCOPE
): Promise<LibraryHomeLists | null> => {
  const startedAt = Date.now();
  const info = await getLibraryHomePart(token);
  assertLibraryCompatible(
    { storageFormatVersion: info.storageFormatVersion, opStreamVersion: info.opStreamVersion },
    SUPPORT
  );
  if (!info.manifest || !info.snapshotId) {
    logger.info({ exists: info.exists, durationMs: Date.now() - startedAt }, "library.home_part.absent");
    return null;
  }
  const manifest = parseHomePartManifest(
    await decryptBytesToBytes(keyBase64, new Uint8Array(Buffer.from(info.manifest, "base64"))),
    info.snapshotId
  );
  const sealed = await downloadChunks(token, manifest);
  const bytes = await decryptLibraryPayload(keyBase64, sealed);
  if (!isLibraryHomePartImage(bytes)) throw new Error("HOME_PART_MARKER_MISSING");
  const downloadedMs = Date.now() - startedAt;
  const db = openDatabaseImage(bytes);
  try {
    ensureLibrarySchema(db);
    const head = await applyLaterChanges(db, token, keyBase64, info.snapshotVersion);
    if (!head) {
      logger.info({ snapshotVersion: info.snapshotVersion, durationMs: Date.now() - startedAt }, "library.home_part.too_old");
      return null;
    }
    const lists = new HomePartLists(db, scope).read(head.version);
    logger.info(
      {
        snapshotVersion: info.snapshotVersion,
        version: head.version,
        ops: head.ops,
        titles: lists.media.length,
        sealedBytes: sealed.length,
        downloadedMs,
        durationMs: Date.now() - startedAt,
      },
      "library.home_part.read"
    );
    return lists;
  } finally {
    db.close();
  }
};

/** The files that hold an account's library here. A first download writes them only once it has the whole library. */
const LOCAL_LIBRARY_FILES = ["library.core.sqlite", "library.sqlite", "cache.json"];

/**
 * The Home lists of `profile` while this computer downloads the account's library for the first time, or null when it
 * already has that library (it opens from disk) or the server has no part.
 */
export const readFirstLibraryHomeLists = async (input: {
  token: string;
  keyBase64: string;
  account: LibraryAccount;
  profile: { id: string; isMain: boolean };
}): Promise<LibraryHomeLists | null> => {
  const dir = accountLibraryDir(libraryOwnerFor(input.account));
  if (LOCAL_LIBRARY_FILES.some((file) => existsSync(join(dir, file)))) {
    logger.info({ reason: "library_on_disk" }, "library.home_part.skipped");
    return null;
  }
  return readLibraryHomeLists(input.token, input.keyBase64, viewingScopeFor(input.profile));
};

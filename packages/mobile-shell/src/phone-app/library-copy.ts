// The account's library on the phone: its encrypted snapshot, opened with the library key and kept as a SQLite file for
// the screens' queries. That copy is also the offline library (OFFL-NET-01): the phone opens it at once on every start
// and keeps it when the server cannot be reached, until sign-out. The app gives its schema upgrades, SQLite plugin,
// file module and storage; an app that also saves changes from the phone writes them through `run` and `readBytes`.
import type { LaterDeflateCodec } from "@space/library-db-definition/payloadCompression";
import { STORAGE_FORMAT_VERSION } from "@space/library-db-definition/storageFormat";
import { downloadStorageObjectViaTunnel, getLibraryDbForLaunch } from "@space/shared/api";
import type { SpaceAppId } from "@space/shared/appScope";
import { decryptBytesToBytes } from "../libraryEnvelope";
import { openRemoteLibrarySnapshot } from "../librarySnapshot";
import { readFileInParts, writeFileInParts, type PhoneFileParts } from "./file-parts";
import { phoneLibraryDb, type PhoneFiles } from "./library-claim";

/** The part of `react-native-fs` the library copy uses. */
export type PhoneLibraryFiles = PhoneFiles & PhoneFileParts & {
  exists: (path: string) => Promise<boolean>;
  mkdir: (dir: string) => Promise<void>;
  moveFile: (from: string, to: string) => Promise<void>;
  copyFile: (from: string, to: string) => Promise<void>;
};

/** The part of an open `react-native-sqlite-storage` database (its promise API) the library copy uses. */
export type PhoneLibraryDatabase = {
  executeSql: (sql: string, params?: unknown[]) => Promise<[{ rows: { length: number; item: (index: number) => unknown } }]>;
  sqlBatch: (statements: Array<string | [string, unknown[]]>) => Promise<unknown>;
  close: () => Promise<unknown>;
};

export type PhoneLibrarySession = { token: string; libraryKey: string };

export type PhoneLibraryCopy = {
  /**
   * Downloads and opens the account's library. Throws `LIBRARY_MISSING` when the account has none yet and
   * `DECRYPT_FAILED` when the key does not open it. The library read is bounded (OFFL-NET-01): a link that never
   * answers fails it within `LAUNCH_REQUEST_TIMEOUT_MS` instead of holding the start.
   */
  open: (token: string, libraryKey: string) => Promise<{ snapshotVersion: number }>;
  /** Opens the copy the phone holds, without the server; null when there is none (never opened here, or signed out). */
  openKept: (token: string, libraryKey: string) => Promise<{ snapshotVersion: number } | null>;
  /** Downloads and opens the server's library again under the open one's session. */
  reopen: () => Promise<void>;
  isOpen: () => boolean;
  /** The last `open` found the account has no library yet. */
  isMissing: () => boolean;
  /** The server version the open copy is: the snapshot opened, or the one this phone published since. */
  version: () => number;
  /** This phone published the open copy as `version`. */
  published: (version: number) => void;
  /** The session the open library came with; null once signed out. */
  session: () => PhoneLibrarySession | null;
  /** The same, throwing `LIBRARY_NOT_OPEN` when there is none. */
  openSession: () => PhoneLibrarySession;
  /** Reads the open library; one being replaced is waited for, and with none open it throws `LIBRARY_NOT_OPEN`. */
  query: <T>(sql: string, params?: unknown[]) => Promise<T[]>;
  /** Writes into the open copy, in one transaction. */
  run: (statements: ReadonlyArray<{ sql: string; params: readonly unknown[] }>) => Promise<void>;
  /** The open copy's file, whole. */
  readBytes: () => Promise<Uint8Array>;
  /**
   * Copies the open library aside before a save changes it; the returned function closes it, puts the copy back and
   * opens that instead. Until the save is `published`, undone, or replaced by the server's library, `openKept` in a
   * later start does the same: the app ended before the change reached the account.
   */
  keepAside: () => Promise<() => Promise<void>>;
  /** Sign-out: the file and its marker go with the session. */
  remove: () => Promise<void>;
};

/** `PRAGMA user_version` as a database file's header holds it. */
const schemaVersionOf = (dbBytes: Uint8Array) => new DataView(dbBytes.buffer, dbBytes.byteOffset).getUint32(60);

export const createPhoneLibraryCopy = ({
  app,
  upgradeStatements,
  sqlite,
  files,
  codec,
  storage,
  onClosed,
  log,
}: {
  app: SpaceAppId;
  /** What brings a file at `fileVersion`, published by an older build, to the schema this build reads. */
  upgradeStatements: (fileVersion: number) => readonly string[];
  sqlite: { openDatabase: (params: { name: string; location: "default" | "Documents" }) => Promise<PhoneLibraryDatabase> };
  files: PhoneLibraryFiles;
  /** Opens the compressed library, in native code: in JavaScript a big one stops the app for seconds (LIB-FMT-07). */
  codec: LaterDeflateCodec;
  /** The app's small settings store (AsyncStorage). */
  storage: { getItem: (key: string) => Promise<string | null>; setItem: (key: string, value: string) => Promise<void>; removeItem: (key: string) => Promise<void> };
  /** The open library is going (replaced, undone, signed out): forget what was read from it. */
  onClosed?: () => void;
  log: (event: string, payload: Record<string, unknown>) => void;
}): PhoneLibraryCopy => {
  const name = `${app}.library.sqlite`;
  /** The version of the copy on the phone, written on every open and publish: what it opens as offline. */
  const markerKey = `${app}.library.offlineCopy`;
  /** While a save is under way: the version of the copy it set aside. Still there at a start, that save never ended. */
  const unfinishedKey = `${app}.library.unfinishedSave`;
  const dbPath = () => phoneLibraryDb(files, name).path;
  /** Opens the file, brought to the schema this build reads: an older build published it, or left it on the phone. */
  const openFile = async (): Promise<PhoneLibraryDatabase> => {
    const opened = await sqlite.openDatabase({ name, location: phoneLibraryDb(files, name).location });
    try {
      const [version] = await opened.executeSql("PRAGMA user_version");
      const fileVersion = Number((version.rows.item(0) as { user_version?: number } | undefined)?.user_version ?? 0);
      const statements = upgradeStatements(fileVersion);
      if (statements.length) {
        await opened.sqlBatch([...statements]);
        log(`${app}.library.migrated`, { from: fileVersion, statements: statements.length });
      }
      return opened;
    } catch (error) {
      await opened.close().catch(() => undefined);
      throw error;
    }
  };

  let db: PhoneLibraryDatabase | null = null;
  let missing = false;
  let openedVersion = 0;
  let session: PhoneLibrarySession | null = null;
  /** Counts the sign-outs: an open still under way when one comes must not bring the library back to the phone. */
  let removals = 0;

  const closeDb = async () => {
    const open = db;
    db = null;
    onClosed?.();
    if (open) await open.close().catch(() => undefined);
  };

  /**
   * The open library being replaced in place (a newer snapshot, a save undone): it is closed while the new file is
   * moved over it and opened, so whoever needs it meanwhile waits for the new one instead of failing (#9020).
   */
  let replacing: Promise<void> | null = null;
  const replaceDb = async (work: () => Promise<void>): Promise<void> => {
    const run = work();
    const settled = run.catch(() => undefined);
    replacing = settled;
    try {
      await run;
    } finally {
      if (replacing === settled) replacing = null;
    }
  };

  const openDb = async (): Promise<PhoneLibraryDatabase> => {
    if (!db && replacing) {
      log(`${app}.library.read_waits_for_reopen`, {});
      await replacing;
    }
    if (!db) throw new Error("LIBRARY_NOT_OPEN");
    return db;
  };

  /** The newer library's file being written beside the open one, which stays readable until it is whole. */
  let writing: Promise<unknown> | null = null;
  const pendingPath = () => `${dbPath()}.download`;

  const openSession = (): PhoneLibrarySession => {
    if (!session) throw new Error("LIBRARY_NOT_OPEN");
    return session;
  };

  /** The open copy is a version the server has: it opens as that one from now on, with no save to undo. */
  const recordCopy = async () => {
    if (db) await storage.setItem(markerKey, String(openedVersion));
    await storage.removeItem(unfinishedKey);
  };
  /** The last publish being recorded; the next save waits for it, or its own mark could be the one removed. */
  let recording: Promise<void> = Promise.resolve();

  const asidePath = () => `${dbPath()}.before-save`;
  /** Opens the copy set aside at `version` in place of the open one. It stays aside, so one cut short starts over. */
  const putBack = (version: number, openedWith: PhoneLibrarySession | null) =>
    replaceDb(async () => {
      await closeDb();
      for (const leftover of [dbPath(), `${dbPath()}-wal`, `${dbPath()}-shm`]) await files.unlink(leftover).catch(() => undefined);
      await files.copyFile(asidePath(), dbPath());
      db = await openFile();
      openedVersion = version;
      session = openedWith;
      await recordCopy();
      log(`${app}.library.change_undone`, { version });
    });

  const open = async (token: string, libraryKey: string) => {
    missing = false;
    const startedAt = removals;
    const { dbBytes, snapshotVersion } = await openRemoteLibrarySnapshot(libraryKey, {
      getLibraryDb: () => getLibraryDbForLaunch(token, app),
      download: async (objectKey) => {
        const bytes = await downloadStorageObjectViaTunnel(token, objectKey, {
          clientType: "mobile",
          clientVersion: `${app}-mobile`,
          // Library data stays readable when unpaid and while the silo is saturated (STOR-BW-09).
          purpose: "library",
        });
        log(`${app}.library.downloaded`, { objectKey, bytes: bytes.byteLength, offset: bytes.byteOffset });
        return bytes;
      },
      decrypt: (key, envelope) =>
        decryptBytesToBytes(key, envelope).catch((err: unknown) => {
          log(`${app}.library.decrypt_failed`, {
            bytes: envelope.byteLength,
            offset: envelope.byteOffset,
            message: err instanceof Error ? err.message : String(err),
          });
          throw err;
        }),
      inflate: codec,
      supportedStorageFormatVersion: STORAGE_FORMAT_VERSION,
      log,
    }).catch((error: unknown) => {
      missing = error instanceof Error && error.message === "LIBRARY_MISSING";
      throw error;
    });
    if (removals !== startedAt) throw new Error("LIBRARY_REMOVED");
    // A library this build cannot read throws here, with the copy it can read still open and on the phone.
    upgradeStatements(schemaVersionOf(dbBytes));
    const path = dbPath();
    await files.mkdir(path.slice(0, path.lastIndexOf("/")));
    // Written beside the copy, then moved over it: a write cut short (the app killed, the disk full) never leaves a
    // broken file where the offline copy was.
    const write = writeFileInParts(files, pendingPath(), dbBytes);
    const written = write.catch(() => undefined);
    writing = written;
    try {
      await write;
    } finally {
      if (writing === written) writing = null;
    }
    if (removals !== startedAt) throw new Error("LIBRARY_REMOVED");
    await replaceDb(async () => {
      await closeDb();
      await files.unlink(path).catch(() => undefined);
      await files.moveFile(pendingPath(), path);
      db = await openFile();
      openedVersion = snapshotVersion;
      session = { token, libraryKey };
      await recordCopy();
    });
    if (removals !== startedAt) throw new Error("LIBRARY_REMOVED");
    return { snapshotVersion };
  };

  return {
    open,
    openKept: async (token, libraryKey) => {
      const startedAt = removals;
      const marker = await storage.getItem(markerKey).catch(() => null);
      // With a library already open, the save is this start's own and still under way.
      const unfinished = db || replacing ? null : await storage.getItem(unfinishedKey).catch(() => null);
      const undo = unfinished !== null && (await files.exists(asidePath()));
      const kept = undo || (await files.exists(dbPath()));
      if (removals !== startedAt) return null;
      if (!kept) {
        log(`${app}.library.no_copy`, { marker });
        return null;
      }
      if (undo) {
        await putBack(Number(unfinished) || 0, { token, libraryKey });
      } else {
        await replaceDb(async () => {
          await closeDb();
          db = await openFile();
          // A copy with no marker still opens, as version 0: the server's version replaces it as soon as it answers.
          openedVersion = Number(marker) || 0;
          session = { token, libraryKey };
        });
      }
      if (removals !== startedAt) return null;
      log(`${app}.library.opened_copy`, { version: openedVersion, marked: marker !== null });
      return { snapshotVersion: openedVersion };
    },
    reopen: async () => {
      const { token, libraryKey } = openSession();
      await open(token, libraryKey);
    },
    isOpen: () => db !== null || (replacing !== null && session !== null),
    isMissing: () => missing,
    version: () => openedVersion,
    published: (version) => {
      openedVersion = version;
      recording = recordCopy().catch((error: unknown) => log(`${app}.library.version_not_recorded`, { version, message: String(error) }));
    },
    session: () => session,
    openSession,
    query: async <T>(sql: string, params: unknown[] = []) => {
      const [result] = await (await openDb()).executeSql(sql, params);
      const rows: T[] = [];
      for (let i = 0; i < result.rows.length; i += 1) rows.push(result.rows.item(i) as T);
      return rows;
    },
    run: async (statements) => {
      await (await openDb()).sqlBatch(statements.map(({ sql, params }): [string, unknown[]] => [sql, [...params]]));
    },
    readBytes: async () => {
      // Android opens SQLite in WAL mode: fold the log into the file before reading it.
      await (await openDb()).executeSql("PRAGMA wal_checkpoint(TRUNCATE)");
      return readFileInParts(files, dbPath());
    },
    keepAside: async () => {
      await recording;
      const version = openedVersion;
      await (await openDb()).executeSql("PRAGMA wal_checkpoint(TRUNCATE)");
      await files.unlink(asidePath()).catch(() => undefined);
      await files.copyFile(dbPath(), asidePath());
      // Only a whole copy is one to go back to.
      await storage.setItem(unfinishedKey, String(version));
      return () => putBack(version, session);
    },
    remove: async () => {
      removals += 1;
      // A file being written is let through first, so what it leaves is erased too.
      await writing;
      await replacing;
      session = null;
      missing = false;
      await closeDb();
      // The library also lies readable in what a cut download or a save leaves beside it.
      for (const left of ["", "-wal", "-shm", ".download", ".before-save"]) await files.unlink(`${dbPath()}${left}`).catch(() => undefined);
      for (const key of [markerKey, unfinishedKey]) await storage.removeItem(key).catch(() => undefined);
    },
  };
};

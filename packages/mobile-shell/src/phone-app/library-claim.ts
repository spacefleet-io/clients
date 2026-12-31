// Publishing a phone app's library from the phone: the snapshot steps of `@space/library-db-definition/snapshotPublish`
// with the phone's crypto and storage tunnel, and the first one of all, the empty library: made with a new key, which
// becomes the account's, or with the key the account has from another app. The app gives its own library definition,
// SQLite plugin and file module.
import { Buffer } from "buffer";
import { Platform } from "react-native";
import crypto from "react-native-quick-crypto";
import type { LaterDeflateCodec } from "@space/library-db-definition/payloadCompression";
import { publishLibrarySnapshotWith, type LibrarySnapshotPublishDeps } from "@space/library-db-definition/snapshotPublish";
import { STORAGE_FORMAT_VERSION } from "@space/library-db-definition/storageFormat";
import { getLibraryMeta, putLibraryDb, uploadStorageObjectViaTunnel } from "@space/shared/api";
import type { SpaceAppId } from "@space/shared/appScope";
import { TRUSTED_CHUNK_REFS_VERSION } from "@space/shared/contracts/library";
import { appSqliteDb } from "../appData";
import { keptLibraryKeyIsStale, keptLibraryKeyVerdict } from "../keptLibraryKey";
import { decryptBase64ToBytes, encryptBytesToBytes } from "../libraryEnvelope";

type Log = (event: string, payload: Record<string, unknown>) => void;

/** The part of `react-native-fs` read here. */
export type PhoneFiles = {
  DocumentDirectoryPath: string;
  LibraryDirectoryPath: string;
  CachesDirectoryPath: string;
  readFile: (path: string, encoding: "base64") => Promise<string>;
  unlink: (path: string) => Promise<void>;
};

/** The part of `react-native-sqlite-storage` (its promise API) used here. */
export type PhoneSqlite = {
  openDatabase: (params: { name: string; location: "default" | "Documents" }) => Promise<{
    sqlBatch: (statements: [string, unknown[]][]) => Promise<unknown>;
    executeSql: (sql: string) => Promise<unknown>;
    close: () => Promise<unknown>;
  }>;
};

/** Where the SQLite plugin keeps a database on this device (Android `databases/`, iPhone `Library/LocalDatabase`, Apple TV Caches). */
export const phoneLibraryDb = (files: PhoneFiles, name: string) =>
  appSqliteDb(
    Platform.OS,
    Platform.isTV,
    { document: files.DocumentDirectoryPath, library: files.LibraryDirectoryPath, caches: files.CachesDirectoryPath },
    name,
    "localDatabase",
  );

export type PhoneLibraryPublisher = {
  app: SpaceAppId;
  /** The app's operation format, sent with each snapshot so an older app refuses what it cannot read. */
  opStreamVersion: number;
  /** Compresses the whole library, so in native code: in JavaScript a big one stops the app for seconds (LIB-FMT-07). */
  codec: LaterDeflateCodec;
  /** Waited for before each part is sent, so a save yields to what the user is waiting for. */
  beforeChunk?: () => Promise<void>;
  log: Log;
};

/** Publishing a snapshot from this phone under `current()`'s session. */
export const phoneSnapshotPublishDeps = (
  { app, opStreamVersion, codec, beforeChunk, log }: PhoneLibraryPublisher,
  current: () => { token: string; libraryKey: string },
): LibrarySnapshotPublishDeps => ({
  seal: (plaintext) => encryptBytesToBytes(current().libraryKey, plaintext),
  codec,
  sha256Hex: async (bytes) => crypto.createHash("sha256").update(Buffer.from(bytes)).digest("hex") as string,
  randomId: () => crypto.randomUUID(),
  uploadChunk: async (objectKey, bytes) => {
    await beforeChunk?.();
    await uploadStorageObjectViaTunnel(current().token, objectKey, bytes, {
      clientType: "mobile",
      clientVersion: `${app}-mobile`,
      objectNamespace: "library",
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
      app,
      put.chunkRefs,
      { client: `${app}-mobile`, refsVersion: TRUSTED_CHUNK_REFS_VERSION },
      { storageFormatVersion: STORAGE_FORMAT_VERSION, opStreamVersion },
      put.checkedKeyProbe,
    ),
  log,
});

/**
 * A snapshot carries a new key probe made with the open key, so a phone whose key the account no longer has (erased or
 * remade elsewhere) must never publish one: it would make its old key the account's again for every device
 * (UX-KEY-01). Each save checks the probe right before its PUT; a failed meta request rejects, as the PUT would.
 */
export const phoneKeyCheckedPublishDeps = (
  publisher: PhoneLibraryPublisher,
  current: () => { token: string; libraryKey: string },
): LibrarySnapshotPublishDeps => {
  const deps = phoneSnapshotPublishDeps(publisher, current);
  return {
    ...deps,
    putSnapshot: async (put) => {
      const { token, libraryKey } = current();
      const meta = await getLibraryMeta(token, publisher.app);
      const verdict = await keptLibraryKeyVerdict(libraryKey, meta, decryptBase64ToBytes);
      if (keptLibraryKeyIsStale(verdict)) {
        publisher.log(`${publisher.app}.library.snapshot.key_mismatch`, { verdict });
        throw new Error("KEY_MISMATCH");
      }
      // The probe just checked rides the PUT: the API refuses it when the account's key changed since (PRIV-KEY-06/10).
      return deps.putSnapshot({ ...put, checkedKeyProbe: meta.keyProbe ?? null });
    },
  };
};

/** The two ways a phone makes the account's first library of an app. Both use one file, so a second one joins it (#3350 S15). */
export const createPhoneFirstLibrary = ({
  publisher,
  emptyLibraryStatements,
  isConflict,
  sqlite,
  files,
}: {
  publisher: PhoneLibraryPublisher;
  /** The statements that make the app's empty library. */
  emptyLibraryStatements: () => readonly string[];
  /** True for the API's answer when another device published first. */
  isConflict: (error: unknown) => boolean;
  sqlite: PhoneSqlite;
  files: PhoneFiles;
}) => {
  const { app, log } = publisher;
  const name = `${app}.claim.sqlite`;
  let claiming: Promise<{ version: number }> | null = null;

  const publishEmptyLibrary = async (deps: LibrarySnapshotPublishDeps): Promise<{ version: number }> => {
    const { location, path } = phoneLibraryDb(files, name);
    const removeClaimFile = async () => {
      for (const leftover of [path, `${path}-wal`, `${path}-shm`, `${path}-journal`]) {
        await files.unlink(leftover).catch(() => undefined);
      }
    };
    await removeClaimFile();
    log(`${app}.library.claim.start`, {});
    try {
      const empty = await sqlite.openDatabase({ name, location });
      try {
        await empty.sqlBatch(emptyLibraryStatements().map((sql): [string, unknown[]] => [sql, []]));
        await empty.executeSql("PRAGMA wal_checkpoint(TRUNCATE)").catch(() => undefined);
      } finally {
        await empty.close().catch(() => undefined);
      }
      const bytes = new Uint8Array(Buffer.from(await files.readFile(path, "base64"), "base64"));
      const { version } = await publishLibrarySnapshotWith(bytes, 0, deps);
      log(`${app}.library.claim.done`, { version });
      return { version };
    } finally {
      await removeClaimFile();
    }
  };

  return {
    /**
     * A new key made on this phone becomes the account's key (UX-KEY-01): an empty library of the app is published with
     * it over version 0, which also writes the account's key probe, as the desktop apps do when they make the key. Until
     * then no other device can check a key against it, and this phone's own start check would find no probe and forget
     * the key. Rejects as the PUT does (409: another device made the account's library first). A call while a claim runs
     * (a second tap) waits for that claim instead of deleting its file under it.
     */
    claimAccountKey: (token: string, libraryKey: string): Promise<{ version: number }> => {
      if (claiming) {
        log(`${app}.library.claim.joined`, {});
        return claiming;
      }
      // The key step chose "make a key" because the account had no probe: the claim says so (`checkedKeyProbe: null`),
      // and the API refuses it (412) when another device made the account's key in between (PRIV-KEY-06/10).
      const deps = phoneSnapshotPublishDeps(publisher, () => ({ token, libraryKey }));
      claiming = publishEmptyLibrary({ ...deps, putSnapshot: (put) => deps.putSnapshot({ ...put, checkedKeyProbe: null }) }).finally(() => {
        claiming = null;
      });
      return claiming;
    },
    /**
     * Makes the app's library of an account that has a key from another app and nothing in this one yet. The key is
     * checked against the account's probe right before the PUT. Resolves too when another device made the library first:
     * that one is the account's.
     */
    createMissingLibrary: async (token: string, libraryKey: string): Promise<void> => {
      claiming ??= publishEmptyLibrary(phoneKeyCheckedPublishDeps(publisher, () => ({ token, libraryKey }))).finally(() => {
        claiming = null;
      });
      await claiming.catch((error: unknown) => {
        if (!isConflict(error)) throw error;
        log(`${app}.library.claim.made_elsewhere`, {});
      });
    },
  };
};

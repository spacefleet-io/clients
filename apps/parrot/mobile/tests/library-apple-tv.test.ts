/**
 * @test-id PARROT-MOBILE-LIBRARY-APPLE-TV-001
 * @level unit (real SQLite files, real envelope, real frame, real library module; fake API, files and device)
 * @bugfix @regression-proof
 * @req PAR-TV-01[parrot-tv]
 * @why Release run 108035 (Parrot 0.1.177): the Apple TV app links no `@space/mobile-upload`, and since #9081 the
 *   library module compressed and opened the library with that package's native code (LIB-FMT-07). A new account's
 *   library never opened on the Apple TV, and the app called it a damaged library. Every other library test replaces
 *   `@space/mobile-upload/deflate`; this one keeps it, and changes what the device links instead.
 * @covers apps/parrot/mobile/src/lib/library.ts apps/parrot/mobile/src/lib/libraryCodec.ts packages/mobile-upload/src/deflate.ts
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { appendFile, copyFile, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { constants, deflateRawSync, inflateRawSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SUITE = "[PARROT-MOBILE-LIBRARY-APPLE-TV-001]";

/** The iPhone's native half: the system's zlib at level 6, a sync flush after every part but the last. */
const SPACE_UPLOAD = {
  deflateRaw: async (base64: string, last: boolean) =>
    deflateRawSync(Buffer.from(base64, "base64"), { level: 6, finishFlush: last ? constants.Z_FINISH : constants.Z_SYNC_FLUSH }).toString("base64"),
  inflateRaw: async (base64: string) => inflateRawSync(Buffer.from(base64, "base64")).toString("base64"),
};

const device = vi.hoisted(() => ({ isTV: false, modules: {} as Record<string, unknown>, root: "" }));
/** The account at the API: what the last publish stored. */
const server = vi.hoisted(() => ({ objects: new Map<string, Uint8Array>(), version: 0 }));

vi.mock("react-native", () => ({
  Image: { getSize: async () => ({ width: 0, height: 0 }) },
  NativeEventEmitter: class {},
  get NativeModules() {
    return device.modules;
  },
  Platform: {
    OS: "ios",
    get isTV() {
      return device.isTV;
    },
  },
}));
vi.mock("react-native-quick-crypto", async () => ({ default: await vi.importActual("node:crypto") }));
vi.mock("react-native-fs", () => ({
  default: {
    get DocumentDirectoryPath() {
      return join(device.root, "Documents");
    },
    get LibraryDirectoryPath() {
      return join(device.root, "Library");
    },
    get CachesDirectoryPath() {
      return join(device.root, "Library/Caches");
    },
    mkdir: async (path: string) => void mkdirSync(path, { recursive: true }),
    exists: async (path: string) => existsSync(path),
    readDir: async (path: string) => (await readdir(path)).map((name) => ({ name, path: join(path, name) })),
    readFile: async (path: string) => (await readFile(path)).toString("base64"),
    appendFile: async (path: string, text: string) => appendFile(path, Buffer.from(text, "base64")),
    moveFile: rename,
    copyFile,
    stat: async (path: string) => ({ size: (await stat(path)).size }),
    unlink: async (path: string) => rm(path, { recursive: true }),
  },
}));
vi.mock("react-native-sqlite-storage", () => ({
  default: {
    enablePromise: () => undefined,
    // Where the patched plugin keeps a database: Caches on the Apple TV, Library/LocalDatabase on the iPhone.
    openDatabase: async ({ name }: { name: string }) => {
      const path = join(device.root, device.isTV ? "Library/Caches" : "Library/LocalDatabase", name);
      mkdirSync(dirname(path), { recursive: true });
      const db = new DatabaseSync(path);
      return {
        sqlBatch: async (statements: Array<string | [string, unknown[]]>) => {
          for (const statement of statements) db.exec(typeof statement === "string" ? statement : statement[0]);
        },
        executeSql: async (sql: string, params: unknown[] = []) => {
          const rows = db.prepare(sql).all(...(params as never[]));
          return [{ rows: { length: rows.length, item: (i: number) => rows[i] }, rowsAffected: 0 }];
        },
        close: async () => db.close(),
      };
    },
  },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: async () => null, setItem: async () => undefined, removeItem: async () => undefined },
}));
vi.mock("@bam.tech/react-native-image-resizer", () => ({ default: {} }));
vi.mock("../src/config", () => ({ API_BASE_URL: "http://localhost:8000" }));
vi.mock("@space/shared/api", () => ({
  setApiBaseUrl: () => undefined,
  setApiClientType: () => undefined,
  setStorageTunnelOptions: () => undefined,
  uploadStorageObjectViaTunnel: async (_token: string, objectKey: string, bytes: Uint8Array) => {
    server.objects.set(objectKey, new Uint8Array(bytes));
    return objectKey;
  },
  putLibraryDb: async (_token: string, _baseVersion: number, manifestBase64: string) => {
    server.objects.set("manifest", new Uint8Array(Buffer.from(manifestBase64, "base64")));
    server.version += 1;
    return { version: server.version };
  },
  getLibraryDbForLaunch: async () => ({ exists: server.version > 0, manifestKey: "manifest", version: server.version }),
  downloadStorageObjectViaTunnel: async (_token: string, objectKey: string) => {
    const bytes = server.objects.get(objectKey);
    if (!bytes) throw new Error(`no object ${objectKey}`);
    return bytes;
  },
}));

const KEY = randomBytes(32).toString("base64");

/** Parrot started on a device: what is linked is read once, when the app's code loads. */
const startOn = async ({ isTV, modules }: { isTV: boolean; modules: Record<string, unknown> }) => {
  device.isTV = isTV;
  device.modules = modules;
  device.root = mkdtempSync(join(tmpdir(), "parrot-library-tv-"));
  vi.resetModules();
  return import("../src/lib/library");
};
const appleTv = () => startOn({ isTV: true, modules: {} });
const iphone = () => startOn({ isTV: false, modules: { SpaceUpload: SPACE_UPLOAD } });

beforeEach(() => {
  server.objects.clear();
  server.version = 0;
});
afterEach(() => rmSync(device.root, { recursive: true, force: true }));

describe("the library on an Apple TV, which links no @space/mobile-upload", () => {
  it("publishes a new account's library and opens it", async () => {
    const tv = await appleTv();
    await tv.claimAccountKey("token", KEY);
    const opened = await tv.openLibrary("token", KEY);
    const albums = await tv.listAlbums();
    console.info(SUITE, "made and opened on the Apple TV", JSON.stringify({ version: opened.snapshotVersion, albums: albums.length }));
    expect(opened.snapshotVersion).toBe(1);
    expect(albums).toEqual([]);
  });

  it("opens the library an iPhone wrote, and the iPhone opens the Apple TV's", async () => {
    await (await iphone()).claimAccountKey("token", KEY);
    const tv = await appleTv();
    expect((await tv.openLibrary("token", KEY)).snapshotVersion).toBe(1);
    expect(await tv.listAlbums()).toEqual([]);

    await tv.claimAccountKey("token", KEY);
    const phone = await iphone();
    expect((await phone.openLibrary("token", KEY)).snapshotVersion).toBe(2);
    expect(await phone.listAlbums()).toEqual([]);
  });

  it("a phone built without the native module says so, and never calls the library damaged", async () => {
    await (await iphone()).claimAccountKey("token", KEY);
    const broken = await startOn({ isTV: false, modules: {} });
    const error: unknown = await broken.openLibrary("token", KEY).catch((reason: unknown) => reason);
    console.info(SUITE, "module missing", String(error));
    expect(String(error)).toContain("upload_unavailable: @space/mobile-upload is not autolinked");
  });
});

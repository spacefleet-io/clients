/**
 * @test-id PARROT-MOBILE-CLAIM-DB-PATH-001
 * @level unit
 * @bugfix @regression-proof
 *
 * A new account's key is claimed by publishing an empty library made in a throwaway SQLite file
 * (`parrot.claim.sqlite`, `claimAccountKey`). That file's path was Android's only (`<files minus /files>/databases/`),
 * so on the iPhone, where react-native-sqlite-storage keeps a `location: "default"` database in
 * `Library/LocalDatabase`, the claim read `Documents/databases/parrot.claim.sqlite`, a file that never exists: the
 * read failed, the new key was never kept, and the setup stayed on the key step after "Yes, I understand" (seen in
 * the Parrot iPhone UI test testNewAccountMakesKeyAndShowsEmptyLibrary). The SQLite plugin, the files and the publish
 * are replaced; the path choice and the claim's steps are the real code.
 *
 * PAR-UP-17: `createMissingLibrary` publishes the same empty library for an account that already has a key. With the
 * wrong key it would lock the account's other devices out, so the key it checks and the check it sends are tested too.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const APP = "/var/mobile/Containers/Data/Application/ABC";
const state = vi.hoisted(() => ({
  os: "ios",
  tv: false,
  // Where the SQLite plugin really writes a file, per platform and `location` (the patched plugin keeps a tvOS
  // "Documents" database in Caches).
  pluginDir: (location: string) =>
    state.os === "android"
      ? "/data/user/0/io.spacefleet.parrot/databases"
      : location === "Documents"
        ? state.tv
          ? "/var/mobile/Containers/Data/Application/ABC/Library/Caches"
          : "/var/mobile/Containers/Data/Application/ABC/Documents"
        : "/var/mobile/Containers/Data/Application/ABC/Library/LocalDatabase",
  written: new Set<string>(),
  reads: [] as string[],
  published: [] as Array<{ bytes: number; baseVersion: number }>,
  /** What the PUT said about the account's key: the probe it was checked against, null for a new key. */
  checkedKeyProbes: [] as unknown[],
  /** The account as the API tells it before the PUT. */
  meta: {} as Record<string, unknown>,
  /** What the PUT answers instead of saving. */
  refusal: null as Error | null,
  /** Holds the publish while set (a slow upload). */
  publishGate: null as Promise<void> | null,
}));
const log = (step: string, detail: unknown) => console.info(`[PARROT-MOBILE-CLAIM-DB-PATH-001] ${step}`, JSON.stringify(detail));

vi.mock("@space/mobile-upload/deflate", async () => ({ nativeDeflateCodec: (await import("@space/mobile-shell/libraryOps")).fflateCodec }));
vi.mock("react-native-quick-crypto", async () => ({ default: await vi.importActual("node:crypto") }));
vi.mock("react-native", () => ({
  Image: { getSize: async () => ({ width: 0, height: 0 }) },
  Platform: {
    get OS() {
      return state.os;
    },
    get isTV() {
      return state.tv;
    },
  },
}));
vi.mock("react-native-fs", () => ({
  default: {
    get DocumentDirectoryPath() {
      return state.os === "ios" ? "/var/mobile/Containers/Data/Application/ABC/Documents" : "/data/user/0/io.spacefleet.parrot/files";
    },
    LibraryDirectoryPath: "/var/mobile/Containers/Data/Application/ABC/Library",
    CachesDirectoryPath: "/var/mobile/Containers/Data/Application/ABC/Library/Caches",
    mkdir: async () => undefined,
    writeFile: async () => undefined,
    unlink: async (path: string) => {
      state.written.delete(path);
    },
    exists: async (path: string) => state.written.has(path),
    // The file exists only where the plugin wrote it; anywhere else the read fails as on the phone.
    readFile: async (path: string) => {
      state.reads.push(path);
      if (!state.written.has(path)) throw new Error(`ENOENT: no such file or directory, open '${path}'`);
      return Buffer.from("SQLite format 3\0").toString("base64");
    },
  },
}));
vi.mock("react-native-sqlite-storage", () => ({
  default: {
    enablePromise: () => undefined,
    openDatabase: async ({ name, location }: { name: string; location: string }) => {
      state.written.add(`${state.pluginDir(location)}/${name}`);
      return { sqlBatch: async () => undefined, executeSql: async () => [{ rows: { length: 0, item: () => ({}) } }], close: async () => undefined };
    },
  },
}));
vi.mock("@bam.tech/react-native-image-resizer", () => ({ default: { createResizedImage: async () => ({ path: "" }) } }));
vi.mock("@space/shared/api", () => ({
  setApiBaseUrl: () => undefined,
  setApiClientType: () => undefined,
  setStorageTunnelOptions: () => undefined,
  getLibraryMeta: async () => state.meta,
  putLibraryDb: async (...args: unknown[]) => {
    if (state.refusal) throw state.refusal;
    state.checkedKeyProbes.push(args[13]);
    return { version: 1 };
  },
}));
vi.mock("@space/library-db-definition/snapshotPublish", () => ({
  publishLibrarySnapshotWith: async (bytes: Uint8Array, baseVersion: number, deps: LibrarySnapshotPublishDeps) => {
    await state.publishGate;
    const put = { baseVersion, manifestBase64: "", snapshotId: "snapshot-1", chunkSize: 1, keyProbeBase64: "", chunkRefs: [] };
    const { version } = await deps.putSnapshot(put);
    state.published.push({ bytes: bytes.length, baseVersion });
    return { version };
  },
}));

import { encryptBytesToBytes } from "@space/mobile-shell/libraryEnvelope";
import type { LibrarySnapshotPublishDeps } from "@space/library-db-definition/snapshotPublish";
import { claimAccountKey, createMissingLibrary } from "../src/lib/library";

describe("claiming a new account's key", () => {
  beforeEach(() => {
    state.written = new Set();
    state.reads = [];
    state.published = [];
    state.publishGate = null;
    state.checkedKeyProbes = [];
    state.meta = {};
    state.refusal = null;
  });

  it("publishes the empty library from Library/LocalDatabase on the iPhone", async () => {
    state.os = "ios";
    state.tv = false;
    const result = await claimAccountKey("token", "key").catch((err: Error) => ({ error: err.message }));
    log("ios claim", { result, reads: state.reads, written: [...state.written], published: state.published });
    expect(result).toEqual({ version: 1 });
    expect(state.reads).toEqual([`${APP}/Library/LocalDatabase/parrot.claim.sqlite`]);
    expect(state.published).toEqual([{ bytes: 16, baseVersion: 0 }]);
    // A new key: the API must refuse it if the account got one meanwhile.
    expect(state.checkedKeyProbes).toEqual([null]);
  });

  it("publishes the empty library from Library/Caches on the Apple TV", async () => {
    state.os = "ios";
    state.tv = true;
    const result = await claimAccountKey("token", "key").catch((err: Error) => ({ error: err.message }));
    log("tvos claim", { result, reads: state.reads, written: [...state.written], published: state.published });
    expect(result).toEqual({ version: 1 });
    expect(state.reads).toEqual([`${APP}/Library/Caches/parrot.claim.sqlite`]);
    expect(state.published).toEqual([{ bytes: 16, baseVersion: 0 }]);
  });

  it("still reads the app's databases folder on Android", async () => {
    state.os = "android";
    state.tv = false;
    const result = await claimAccountKey("token", "key").catch((err: Error) => ({ error: err.message }));
    log("android claim", { result, reads: state.reads, published: state.published });
    expect(result).toEqual({ version: 1 });
    expect(state.reads).toEqual(["/data/user/0/io.spacefleet.parrot/databases/parrot.claim.sqlite"]);
  });

  // @bugfix #3350 S15: a second tap on "Yes, I understand" started another claim, which deleted the first one's
  // claim file under it (Badger's twin was fixed in #1075).
  it("a second claim while one runs joins it instead of starting over on the same file", async () => {
    state.os = "android";
    state.tv = false;
    const gate = Promise.withResolvers<void>();
    state.publishGate = gate.promise;
    const first = claimAccountKey("token", "key");
    await vi.waitFor(() => expect(state.reads).toHaveLength(1));
    const second = claimAccountKey("token", "key");
    gate.resolve();
    const results = await Promise.all([first, second]);
    log("double claim", { results, reads: state.reads, published: state.published });
    expect(results).toEqual([{ version: 1 }, { version: 1 }]);
    expect(state.published).toHaveLength(1);
    expect(state.reads).toHaveLength(1);
    // Done: the next claim runs again.
    await expect(claimAccountKey("token", "key")).resolves.toEqual({ version: 1 });
    expect(state.published).toHaveLength(2);
  });

  it("makes the missing library of an account that has a key, only with that key", async () => {
    state.os = "android";
    state.tv = false;
    const key = Buffer.alloc(32, 7).toString("base64");
    const otherKey = Buffer.alloc(32, 8).toString("base64");
    const keyProbe = Buffer.from(await encryptBytesToBytes(key, new Uint8Array(16))).toString("base64");
    state.meta = { exists: false, keyProbe };
    await expect(createMissingLibrary("token", otherKey)).rejects.toThrow("KEY_MISMATCH");
    expect(state.published).toEqual([]);
    await createMissingLibrary("token", key);
    expect(state.published).toEqual([{ bytes: 16, baseVersion: 0 }]);
    expect(state.checkedKeyProbes).toEqual([keyProbe]);
  });

  it("takes the library another device made first, and reports any other refusal", async () => {
    state.os = "android";
    state.tv = false;
    const key = Buffer.alloc(32, 7).toString("base64");
    state.meta = { exists: false, keyProbe: Buffer.from(await encryptBytesToBytes(key, new Uint8Array(16))).toString("base64") };
    state.refusal = Object.assign(new Error("conflict"), { status: 409 });
    await createMissingLibrary("token", key);
    state.refusal = Object.assign(new Error("unavailable"), { status: 503 });
    await expect(createMissingLibrary("token", key)).rejects.toThrow("unavailable");
    expect(state.published).toEqual([]);
  });
});

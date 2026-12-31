/**
 * @test-id PARROT-MOBILE-LIBRARY-OFFLINE-COPY-001
 * @level unit
 * @bugfix @regression-proof
 * @req OFFL-NET-01[parrot]
 * @req OFFL-NET-01[parrot-tv]
 * @req PAR-OFFL-01[parrot]
 * @why Chris 2026-12-10 (chat, train/bad-signal report): on a very bad signal Parrot showed "Couldn't open your library"
 *   instead of the library copy already on the phone. The copy only opened while an AsyncStorage marker said "something
 *   is kept", and that marker was written only while songs were kept and erased whenever none were (or before the kept
 *   list loaded). The db file itself is on the phone after every open whatever is kept. Now the marker is the version of
 *   the copy on this phone, written on every open, and a copy whose marker is missing still opens (version 0, so the
 *   first server answer replaces it). The file is written next to its place and moved in, so a kill mid-write never
 *   leaves a half file that would open as the copy.
 * @covers apps/parrot/mobile/src/lib/library.ts packages/mobile-shell/src/phone-app/library-copy.ts
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const SUITE = "[PARROT-MOBILE-LIBRARY-OFFLINE-COPY-001]";
const log = (step: string, detail: unknown) => console.info(SUITE, step, JSON.stringify(detail));

const state = vi.hoisted(() => ({
  files: new Map<string, string>(),
  items: new Map<string, string>(),
  writes: [] as string[],
  moves: [] as Array<[string, string]>,
  opens: 0,
  snapshotVersion: 7,
}));

vi.mock("@space/mobile-upload/deflate", async () => ({ nativeDeflateCodec: (await import("@space/mobile-shell/libraryOps")).fflateCodec }));
vi.mock("react-native-quick-crypto", async () => ({ default: await vi.importActual("node:crypto") }));
vi.mock("react-native-fs", () => ({
  default: {
    DocumentDirectoryPath: "/data/app/files",
    CachesDirectoryPath: "/data/app/cache",
    LibraryDirectoryPath: "/data/app/library",
    mkdir: async () => undefined,
    appendFile: async (path: string, data: string) => {
      state.writes.push(path);
      state.files.set(path, (state.files.get(path) ?? "") + data);
    },
    moveFile: async (from: string, to: string) => {
      state.moves.push([from, to]);
      const data = state.files.get(from);
      if (data === undefined) throw new Error(`ENOENT ${from}`);
      state.files.delete(from);
      state.files.set(to, data);
    },
    unlink: async (path: string) => {
      for (const name of [...state.files.keys()]) if (name === path || name.startsWith(`${path}/`)) state.files.delete(name);
    },
    exists: async (path: string) => state.files.has(path),
    readDir: async () => [],
  },
}));
vi.mock("react-native-sqlite-storage", () => ({
  default: {
    enablePromise: () => undefined,
    openDatabase: async () => {
      state.opens += 1;
      return {
        executeSql: async () => [{ rows: { length: 1, item: () => ({ user_version: 10 }) }, rowsAffected: 0 }],
        sqlBatch: async () => undefined,
        close: async () => undefined,
      };
    },
  },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: async (key: string) => state.items.get(key) ?? null,
    setItem: async (key: string, value: string) => void state.items.set(key, value),
    removeItem: async (key: string) => void state.items.delete(key),
  },
}));
vi.mock("@space/shared/api", () => ({ getLibraryDbForLaunch: async () => ({}) }));
vi.mock("@space/mobile-shell/librarySnapshot", () => ({
  openRemoteLibrarySnapshot: async () => ({ dbBytes: new Uint8Array(100), snapshotVersion: state.snapshotVersion }),
}));
vi.mock("@space/mobile-shell/libraryEnvelope", () => ({ decryptBytesToBytes: async (_key: string, bytes: Uint8Array) => bytes }));
vi.mock("@space/library-db-definition/storageFormat", () => ({ STORAGE_FORMAT_VERSION: 1 }));
vi.mock("../src/lib/coverCopies", () => ({ phoneCoverCopies: async () => null }));
vi.mock("../src/config", () => ({ API_BASE_URL: "http://localhost:8000" }));
vi.mock("react-native", () => ({ Platform: { OS: "android" } }));

import { openLibrary, openLibraryCopy, removeLibrary } from "../src/lib/library";

const COPY_KEY = "parrot.library.offlineCopy";
const dbFiles = () => [...state.files.keys()].filter((path) => path.endsWith("parrot.library.sqlite"));

beforeEach(() => {
  state.files.clear();
  state.items.clear();
  state.writes = [];
  state.moves = [];
  state.opens = 0;
  state.snapshotVersion = 7;
});

describe("@req OFFL-NET-01[parrot] @req PAR-OFFL-01[parrot] the library copy on the phone opens with no connection", () => {
  it("opens after an online open even when nothing is kept on the phone", async () => {
    log("phase", "online open, nothing kept");
    await openLibrary("token", "library-key");
    log("after open", { files: [...state.files.keys()], items: Object.fromEntries(state.items) });
    expect(dbFiles()).toHaveLength(1);
    expect(state.items.get(COPY_KEY)).toBe("7");
    log("phase", "next start, no connection");
    const copy = await openLibraryCopy("token", "library-key");
    log("copy", copy);
    expect(copy).toEqual({ snapshotVersion: 7 });
  });

  it("opens a copy whose marker is gone, as version 0 so the first server answer replaces it", async () => {
    await openLibrary("token", "library-key");
    state.items.delete(COPY_KEY);
    log("marker removed", { files: [...state.files.keys()], items: Object.fromEntries(state.items) });
    const copy = await openLibraryCopy("token", "library-key");
    log("copy", copy);
    expect(copy).toEqual({ snapshotVersion: 0 });
  });

  it("writes the file next to its place and moves it in, so a kill mid-write leaves the old copy whole", async () => {
    await openLibrary("token", "library-key");
    log("writes", { writes: state.writes, moves: state.moves });
    const [target] = dbFiles();
    expect(state.writes).not.toContain(target);
    expect(state.moves).toEqual([[`${target}.download`, target]]);
  });

  it("has nothing to open once signed out, and nothing with no file at all", async () => {
    expect(await openLibraryCopy("token", "library-key")).toBeNull();
    await openLibrary("token", "library-key");
    await removeLibrary();
    log("after sign-out", { files: [...state.files.keys()], items: Object.fromEntries(state.items) });
    expect(await openLibraryCopy("token", "library-key")).toBeNull();
  });
});

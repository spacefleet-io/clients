/**
 * @test-id PARROT-MOBILE-LIBRARY-REOPEN-READS-001
 * @level unit
 * @bugfix @regression-proof
 * @req PAR-SYNC-01[parrot]
 * @why Bugsink PARROT-MOBILE-6/7 (2026-12-16, release 0.1.139): a song tapped on an album page failed with
 *   LIBRARY_NOT_OPEN ("Couldn't play") while the phone opened a newer snapshot in place (a change saved on another device,
 *   or the save queue's reload after a publish another device beat). Opening the newer snapshot closed the open library
 *   first and left none open while it wrote and opened the new file, so any read in that window failed. Reads now wait
 *   for the library being replaced and read the new one.
 * @covers apps/parrot/mobile/src/lib/library.ts packages/mobile-shell/src/phone-app/library-copy.ts
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const SUITE = "[PARROT-MOBILE-LIBRARY-REOPEN-READS-001]";
const log = (step: string, detail: unknown) => console.info(SUITE, step, JSON.stringify(detail));

const state = vi.hoisted(() => ({
  files: new Map<string, string>(),
  items: new Map<string, string>(),
  writes: [] as string[],
  moves: [] as Array<[string, string]>,
  opens: 0,
  snapshotVersion: 7,
  /** Holds the move of the downloaded file over the library until released: the open library is being replaced meanwhile. */
  hold: null as Promise<void> | null,
  /** The replacement reached the held move. */
  held: false,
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
      if (state.hold) {
        state.held = true;
        await state.hold;
      }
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

import { listArtists, openLibrary } from "../src/lib/library";

beforeEach(() => {
  state.files.clear();
  state.items.clear();
  state.writes = [];
  state.moves = [];
  state.opens = 0;
  state.snapshotVersion = 7;
  state.hold = null;
  state.held = false;
});

describe("@req PAR-SYNC-01[parrot] a newer snapshot replaces the open library in place", () => {
  it("a read while the newer snapshot is being opened waits for it instead of failing", async () => {
    await openLibrary("token", "library-key");
    let release = () => undefined as void;
    state.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    state.snapshotVersion = 8;
    const replacing = openLibrary("token", "library-key");
    // Let the replacement reach the held move: the old library is closed by then.
    for (let i = 0; i < 100 && !state.held; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    expect(state.held).toBe(true);
    const read = listArtists().then(
      (rows) => ({ ok: true as const, rows: rows.length }),
      (error: unknown) => ({ ok: false as const, error: error instanceof Error ? error.message : String(error) })
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    release();
    await replacing;
    const outcome = await read;
    log("read during replacement", { outcome, opens: state.opens });
    expect(outcome).toEqual({ ok: true, rows: 1 });
    expect(state.opens).toBe(2);
  });

  it("a read with no library open at all still fails as before", async () => {
    vi.resetModules();
    const fresh = await import("../src/lib/library");
    await expect(fresh.listArtists()).rejects.toThrow("LIBRARY_NOT_OPEN");
  });
});

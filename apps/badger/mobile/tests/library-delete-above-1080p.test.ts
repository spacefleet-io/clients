/**
 * @level unit
 * @req ACCT-PLAN-13[badger-mobile] @req ACCT-SCALE-01[badger-mobile]
 *
 * After a guarantee refund whose deadline passed with the library uncleared, the phone deletes the versions above 1080p.
 * It cannot be undone, so it must follow the server's word for each title and a copy proved current.
 *
 * Drives the real LibraryDb over in-memory SQLite dbs (node:sqlite), a fake account answer and a fake storage delete.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type * as SharedApi from "@space/shared/api";
import type { LibraryOp } from "@space/shared/libraryOps";
import { packChunkList } from "@space/library-db-definition/chunkLists";
import { decodeCompressedFrame } from "@space/library-db-definition/payloadCompression";
import { PACKED_PLAYBACK_DDL } from "@space/library-db-definition/packedPlayback";
import { fflateCodec } from "@space/mobile-shell/libraryOps";
import { LibraryDb } from "../src/lib/libraryDb";
import { fx, resetFixture, seedSplitCache, setServer, settle, sqliteFile, sqliteRows } from "./library-db-fixture";

const server = vi.hoisted(() => ({ me: (): object => ({}), deleted: [] as string[][], error: null as Error | null }));

vi.mock("react-native", async () => ({ ...(await import("./setup/reactNativeMock")).reactNativeBase(), Platform: { OS: "ios" } }));
vi.mock("react-native-fs", async () => ({ default: (await import("./library-db-fixture")).fakeRnfs }));
vi.mock("react-native-sqlite-storage", () => ({ default: { enablePromise: () => undefined } }));
vi.mock("react-native-quick-crypto", async () => (await import("./library-db-fixture")).quickCryptoMock());
vi.mock("../src/lib/library/opsPage", async (importOriginal) => (await import("./library-db-fixture")).opsPageMock(await importOriginal()));
vi.mock("@space/shared/api", async (importOriginal) => ({
  ...(await import("./library-db-fixture")).sharedApiMock(await importOriginal<typeof SharedApi>()),
  getMe: async () => server.me(),
  deleteStorageObjects: async (_token: string, keys: string[]) => {
    if (server.error) throw server.error;
    server.deleted.push(keys);
    return { deleted: keys.length };
  },
}));
vi.mock("../src/lib/library/transport", async () => {
  const fixture = await import("./library-db-fixture");
  return {
    ...fixture.transportMock(),
    fetchRemoteManifestWithRetry: async () => ({
      remote: {
        exists: true,
        version: fixture.fx.serverVersion,
        snapshotVersion: fixture.fx.serverSnapshotVersion,
        updatedAt: "2026-10-15T00:00:00.000Z",
        manifestKey: "library/manifest",
      },
      manifestBytes: new Uint8Array(),
    }),
  };
});
vi.mock("../src/lib/library/dbFiles", async () => (await import("./library-db-fixture")).sqliteDbFilesMock());
vi.mock("../src/lib/library/snapshot", async () => {
  const fixture = await import("./library-db-fixture");
  return {
    ...fixture.snapshotMock(),
    decodeStoredManifest: async () => new TextEncoder().encode("{}"),
    decryptFileToDb: async (_key: string, _source: string, target: string) => {
      fixture.fx.files.set(target, "db");
    },
  };
});
vi.mock("../src/lib/crypto", async () => (await import("./library-db-fixture")).cryptoMock());
vi.mock("../src/lib/librarySchema", () => ({}));
vi.mock("@space/mobile-media-proxy/downloads", () => ({
  nativeGetState: async () => ({ items: [], networkAllowed: true, wifiOnly: true }),
  nativeRemove: async () => true,
}));

const CORE = "library.core.sqlite";
const METADATA = "library.metadata.sqlite";
const PLAYBACK = "library.playback.sqlite";
const AT = "2026-10-01T00:00:00.000Z";
const HELD = { user: {}, playbackSpeedCap: "1080p" };

type LibraryDbSeam = Pick<LibraryDb, keyof LibraryDb> & { secondaryOpsInFlight: Promise<void> | null };
const opened: LibraryDbSeam[] = [];

const addList = (ownerId: string, kind: 1 | 2) => {
  const list = packChunkList([{ key: `${ownerId}-chunk`, sizeBytes: 10, startSeconds: 0 }]);
  sqliteFile(PLAYBACK)
    .prepare(
      "INSERT INTO media_chunk_lists (owner_id, owner_kind, placement_id, key_mode, key_data, count, sizes, starts, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);"
    )
    .run(ownerId, kind, list.placementId, list.keyMode, list.keyData, list.count, list.sizes, list.starts, AT);
};

/** Dune in 4K and 1080p, Heat in 4K only, Alien in 1080p, each with one sound track. */
const openLibrary = async () => {
  seedSplitCache({ version: 3 });
  const playback = sqliteFile(PLAYBACK);
  playback.exec("PRAGMA user_version = 6;");
  for (const statement of PACKED_PLAYBACK_DDL) playback.exec(statement);
  for (const [id, qualities] of [["dune", ["4K", "1080p"]], ["heat", ["2160p"]], ["alien", ["1080p"]]] as const) {
    sqliteFile(CORE)
      .prepare("INSERT INTO media_items (id, type, title, added_at, updated_at, has_files) VALUES (?, 'movie', ?, ?, ?, 1);")
      .run(id, id, AT, AT);
    sqliteFile(METADATA)
      .prepare("INSERT INTO media_files (id, media_id, filename, added_at) VALUES (?, ?, 'film.mkv', ?);")
      .run(`file-${id}`, id, AT);
    for (const quality of qualities) {
      const format = `${id}-${quality}`;
      playback
        .prepare("INSERT INTO media_formats (id, media_id, file_id, quality, codec, init_key, size_mb) VALUES (?, ?, ?, ?, 'hevc', ?, 100);")
        .run(format, id, `file-${id}`, quality, `${format}-init`);
      addList(format, 1);
    }
    playback
      .prepare(
        "INSERT INTO media_audio_tracks (id, media_id, file_id, language, label, source, init_key, created_at) VALUES (?, ?, ?, 'fr', 'French', 'upload', ?, ?);"
      )
      .run(`${id}-audio`, id, `file-${id}`, `${id}-audio-init`, AT);
    addList(`${id}-audio`, 2);
  }
  setServer({ version: 3, snapshotVersion: 3 });
  if (fx.meta) fx.meta.targetOpStreamVersion = 4;
  const db = (await LibraryDb.open("token", "key")) as unknown as LibraryDbSeam;
  opened.push(db);
  await db.syncFromRemoteIfNewer(fx.meta ?? undefined);
  await settle(db);
  return db;
};

const ids = (name: string, sql: string) => sqliteRows(name, sql).map((row) => String(row.id));
const state = () => {
  const seen = {
    titles: ids(CORE, "SELECT id FROM media_items ORDER BY id;"),
    playable: ids(CORE, "SELECT id FROM media_items WHERE has_files = 1 ORDER BY id;"),
    files: ids(METADATA, "SELECT id FROM media_files ORDER BY id;"),
    formats: ids(PLAYBACK, "SELECT id FROM media_formats ORDER BY id;"),
    audio: ids(PLAYBACK, "SELECT id FROM media_audio_tracks ORDER BY id;"),
    lists: ids(PLAYBACK, "SELECT owner_id AS id FROM media_chunk_lists ORDER BY owner_id;"),
  };
  console.info("[library-delete-above-1080p]", JSON.stringify({ seen, deleted: server.deleted }));
  return seen;
};
const UNTOUCHED = {
  titles: ["alien", "dune", "heat"],
  playable: ["alien", "dune", "heat"],
  files: ["file-alien", "file-dune", "file-heat"],
  formats: ["alien-1080p", "dune-1080p", "dune-4K", "heat-2160p"],
  audio: ["alien-audio", "dune-audio", "heat-audio"],
  lists: ["alien-1080p", "alien-audio", "dune-1080p", "dune-4K", "dune-audio", "heat-2160p", "heat-audio"],
};

/** What the other devices get: the ops this device uploaded or still queues. */
const changedTitles = () => {
  const posted = fx.postedOps.map((bytes) => JSON.parse(new TextDecoder().decode(decodeCompressedFrame(bytes, fflateCodec))) as LibraryOp);
  const pending: LibraryOp[] = JSON.parse(fx.files.get("/docs/library/pending_ops.json") ?? "[]");
  return JSON.stringify([...posted, ...pending]);
};

beforeEach(() => {
  resetFixture();
  server.me = () => HELD;
  server.deleted = [];
  server.error = null;
  fx.nextPutVersion = 4;
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(async () => {
  await Promise.all(opened.splice(0).map((db) => db.close()));
});

it("deletes the versions above 1080p of every title, in one run, and tells the other devices", async () => {
  const db = await openLibrary();
  // The server's head moves with each change this phone sends.
  const post = fx.postedOps.push.bind(fx.postedOps);
  fx.postedOps.push = (...ops) => {
    if (fx.meta) fx.meta = { ...fx.meta, version: fx.nextPutVersion };
    fx.serverVersion = fx.nextPutVersion;
    fx.nextPutVersion += 1;
    return post(...ops);
  };
  expect(await db.deleteVideosAbove1080p()).toBe(true);
  await settle(db);
  expect(state()).toEqual({
    titles: ["alien", "dune", "heat"],
    playable: ["alien", "dune"],
    files: ["file-alien", "file-dune"],
    formats: ["alien-1080p", "dune-1080p"],
    audio: ["alien-audio", "dune-audio"],
    lists: ["alien-1080p", "alien-audio", "dune-1080p", "dune-audio"],
  });
  expect(server.deleted.flat().sort()).toEqual(
    ["dune-4K-chunk", "dune-4K-init", "heat-2160p-chunk", "heat-2160p-init", "heat-audio-chunk", "heat-audio-init"].sort()
  );
  const sent = changedTitles();
  expect(sent).toContain("dune");
  expect(sent).toContain("heat");
  expect(sent).not.toContain("alien");
});

it("deletes nothing unless the server names the cap", async () => {
  const db = await openLibrary();
  for (const answer of [{ playbackSpeedCap: null }, {}, { playbackSpeedCap: "720p" }]) {
    server.me = () => ({ user: {}, ...answer });
    expect(await db.deleteVideosAbove1080p()).toBe(true);
  }
  server.me = () => {
    throw new Error("down");
  };
  await expect(db.deleteVideosAbove1080p()).rejects.toThrow("down");
  expect(server.deleted).toEqual([]);
  expect(state()).toEqual(UNTOUCHED);
});

it("stops when the user pays for a plan with 4K between two titles", async () => {
  const db = await openLibrary();
  let asked = 0;
  server.me = () => (++asked === 1 ? HELD : { user: {}, playbackSpeedCap: null });
  expect(await db.deleteVideosAbove1080p()).toBe(true);
  expect(asked).toBe(2);
  expect(server.deleted).toHaveLength(1);
});

it("deletes nothing from a copy that is not the server's current one, and says it did not finish", async () => {
  const db = await openLibrary();
  db.setSyncEnabled(false);
  expect(await db.deleteVideosAbove1080p()).toBe(false);
  expect(server.deleted).toEqual([]);
  expect(state()).toEqual(UNTOUCHED);
});

it("keeps every row when the storage refuses the delete", async () => {
  const db = await openLibrary();
  server.error = new Error("storage down");
  await expect(db.deleteVideosAbove1080p()).rejects.toThrow("storage down");
  expect(state()).toEqual(UNTOUCHED);
});

it("skips a title whose piece list cannot be read and still handles the next one", async () => {
  const db = await openLibrary();
  sqliteFile(PLAYBACK).exec("DELETE FROM media_chunk_lists WHERE owner_id = 'dune-4K';");
  await db.deleteVideosAbove1080p();
  const seen = state();
  expect(seen.formats).toEqual(["alien-1080p", "dune-1080p", "dune-4K"]);
  expect(server.deleted.flat().some((key) => key.startsWith("dune"))).toBe(false);
});

it("knows whether a video above 1080p is stored, before and after they are deleted", async () => {
  const db = await openLibrary();
  expect(await db.storesAbove1080p()).toBe(true);
  sqliteFile(PLAYBACK).exec("DELETE FROM media_formats WHERE quality IN ('4K', '2160p');");
  expect(await db.storesAbove1080p()).toBe(false);
});

it("does not judge a copy the server is ahead of", async () => {
  const db = await openLibrary();
  if (fx.meta) fx.meta = { ...fx.meta, version: 9, syncUnavailable: true };
  expect(await db.storesAbove1080p()).toBeNull();
});

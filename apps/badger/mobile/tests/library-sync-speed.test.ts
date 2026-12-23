/**
 * @test-id MOBILE-LIBRARY-SYNC-SPEED-001
 * @level unit
 * @bugfix
 * @regression-proof
 *
 * Why this exists (#6314): Badger on Chris's Pixel 10 Pro "struggles to sync its library". Logcat and the prod op
 * ledger showed the phone re-sending titles that had not changed, rewriting its whole pending-op file and its cursor
 * after every single upload, uploading its own changes before reading the other devices' (each upload then refused
 * as stale, then the read, then the upload again), and a sync that hung on a dead read left every later sync
 * queued behind it until the app was killed.
 *
 * Drives the real LibraryDb over real in-memory SQLite dbs (node:sqlite).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MockInstance } from "vitest";
import type * as SharedApi from "@space/shared/api";
import { LibraryDb } from "../src/lib/libraryDb";
import { CACHE_JSON, fakeRnfs, fx, resetFixture, seedSplitCache, setServer, settingOp, settle, sqliteFile, sqliteRows } from "./library-db-fixture";

const TAG = "[library-sync-speed]";
const log = (phase: string, data?: unknown) =>
  console.info(`${TAG} ${phase}${data === undefined ? "" : ` ${JSON.stringify(data)}`}`);

vi.mock("react-native", async () => ({ ...(await import("./setup/reactNativeMock")).reactNativeBase(), Platform: { OS: "ios" } }));
vi.mock("react-native-fs", async () => ({ default: (await import("./library-db-fixture")).fakeRnfs }));
vi.mock("react-native-sqlite-storage", () => ({ default: { enablePromise: () => undefined } }));
vi.mock("react-native-quick-crypto", async () => (await import("./library-db-fixture")).quickCryptoMock());
vi.mock("../src/lib/library/opsPage", async (importOriginal) => (await import("./library-db-fixture")).opsPageMock(await importOriginal()));
vi.mock("@space/shared/api", async (importOriginal) =>
  (await import("./library-db-fixture")).sharedApiMock(await importOriginal<typeof SharedApi>())
);
vi.mock("../src/lib/library/transport", async () => (await import("./library-db-fixture")).transportMock());
vi.mock("../src/lib/library/dbFiles", async () => (await import("./library-db-fixture")).sqliteDbFilesMock());
vi.mock("../src/lib/library/snapshot", async () => (await import("./library-db-fixture")).snapshotMock());
vi.mock("../src/lib/crypto", async () => (await import("./library-db-fixture")).cryptoMock());
vi.mock("../src/lib/librarySchema", () => ({}));

const CORE = "library.core.sqlite";
const PENDING_OPS = "/docs/library/pending_ops.json";

type PendingOp = { id: string; type: string; payload: Record<string, unknown> };
type LibraryDbSeam = Pick<LibraryDb, keyof LibraryDb> & {
  pendingOps: PendingOp[];
  syncInFlight: Promise<boolean> | null;
  syncStallMs: number;
  opsFlushInFlight: boolean;
  applyingRemoteOps: boolean;
  targetOpStreamVersion: number;
  queueOp(op: unknown): Promise<void>;
  queueMediaUpsert(mediaId: string): Promise<void>;
  flushOps(): Promise<void>;
};

const openPhone = async () => (await LibraryDb.open("token", "key")) as unknown as LibraryDbSeam;

const seedTitle = (mediaId: string, updatedAt: string) => {
  sqliteFile(CORE)
    .prepare("INSERT INTO media_items (id, type, title, added_at, updated_at) VALUES (?, 'movie', ?, '2026-10-01T00:00:00.000Z', ?);")
    .run(mediaId, `Movie ${mediaId}`, updatedAt);
};

const touchTitle = (mediaId: string, updatedAt: string) => {
  sqliteFile(CORE).prepare("UPDATE media_items SET updated_at = ? WHERE id = ?;").run(updatedAt, mediaId);
};

const METADATA = "library.metadata.sqlite";
const PLAYBACK = "library.playback.sqlite";

/** A show with `files` episode files, its playback already announced, on an account switched to op stream 4. */
const seedAnnouncedShow = (mediaId: string, files: number) => {
  seedTitle(mediaId, "2026-12-01T00:00:00.000Z");
  sqliteFile(PLAYBACK).exec("PRAGMA user_version = 6;");
  for (let i = 1; i <= files; i += 1) {
    sqliteFile(METADATA)
      .prepare("INSERT INTO media_files (id, media_id, filename, season, episode, added_at) VALUES (?, ?, ?, 1, ?, '2026-10-01T00:00:00.000Z');")
      .run(`${mediaId}-f${i}`, mediaId, `e${i}.mkv`, i);
    sqliteFile(PLAYBACK)
      .prepare("INSERT INTO media_file_playback (media_id, file_id, updated_at) VALUES (?, ?, '2026-12-01T00:00:00.000Z');")
      .run(mediaId, `${mediaId}-f${i}`);
  }
  sqliteFile(PLAYBACK)
    .prepare("INSERT INTO media_file_playback (media_id, file_id, updated_at) VALUES (?, '', '2026-12-01T00:00:00.000Z');")
    .run(mediaId);
};

/** A phone just restarted (nothing queued yet this session) on a switched account. */
const openSwitchedPhone = async () => {
  const db = await openPhone();
  db.setSyncEnabled(false);
  db.targetOpStreamVersion = 4;
  return db;
};

const opTypes = (db: LibraryDbSeam) => db.pendingOps.map((op) => `${op.type}${op.type.startsWith("media.file.") ? `:${String(op.payload.fileId ?? "")}` : ""}`);

let warnSpy: MockInstance<typeof console.warn>;
const warned = (event: string) => warnSpy.mock.calls.filter((call) => call[0] === event).map((call) => JSON.parse(String(call[1] ?? "{}")));

beforeEach(() => {
  resetFixture();
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("a change that changes nothing is not sent", () => {
  // @req LIB-SYNC-24[badger-mobile,badger-tv]
  it("@bugfix a title saved twice with the same details queues one upload, and keeps the clock it sent", async () => {
    seedSplitCache({ version: 3 });
    setServer({ version: 3, snapshotVersion: 3 });
    seedTitle("m1", "2026-12-01T00:00:00.000Z");
    const db = await openPhone();
    try {
      db.setSyncEnabled(false);
      await db.queueMediaUpsert("m1");
      touchTitle("m1", "2026-12-09T10:00:00.000Z");
      await db.queueMediaUpsert("m1");
      await settle(db);
      const upserts = db.pendingOps.filter((op) => op.type === "media.upsert");
      const clock = sqliteRows(CORE, "SELECT updated_at FROM media_items WHERE id = 'm1';")[0]?.updated_at;
      log("upserts", { count: upserts.length, clock });
      expect(upserts, "the second save changed nothing but the clock").toHaveLength(1);
      expect(clock, "the row keeps the clock of the upload that was queued (LIB-SYNC-08)").toBe("2026-12-01T00:00:00.000Z");
    } finally {
      await db.close();
    }
  });

  // @req LIB-SYNC-24[badger-mobile,badger-tv]
  it("@bugfix a save dropped while other devices' changes are applied does not stop the next save of the same title", async () => {
    seedSplitCache({ version: 3 });
    setServer({ version: 3, snapshotVersion: 3 });
    seedTitle("m1", "2026-12-01T00:00:00.000Z");
    const db = await openPhone();
    try {
      db.setSyncEnabled(false);
      db.applyingRemoteOps = true;
      await db.queueMediaUpsert("m1");
      await settle(db);
      db.applyingRemoteOps = false;
      touchTitle("m1", "2026-12-09T10:00:00.000Z");
      await db.queueMediaUpsert("m1");
      await settle(db);
      const upserts = db.pendingOps.filter((op) => op.type === "media.upsert");
      log("upserts after dropped save", { count: upserts.length });
      expect(upserts, "the first save was never queued, so the second one must be").toHaveLength(1);
    } finally {
      await db.close();
    }
  });

  // @req LIB-SYNC-24[badger-mobile,badger-tv]
  it("@bugfix a setting written again with the value it already sent queues nothing", async () => {
    seedSplitCache({ version: 3 });
    setServer({ version: 3, snapshotVersion: 3 });
    const db = await openPhone();
    try {
      fx.nextPutVersion = 4;
      await db.writeSetting("title_sets_v2:m1", '{"v":2}');
      await db.flushOps();
      await db.writeSetting("title_sets_v2:m1", '{"v":2}');
      const afterRepeat = db.pendingOps.length;
      await db.writeSetting("title_sets_v2:m1", '{"v":3}');
      const sets = db.pendingOps.filter((op) => op.type === "setting.set").map((op) => op.payload.value);
      log("setting ops", { puts: fx.putOpCalls, afterRepeat, sets });
      expect(fx.putOpCalls).toBe(1);
      expect(afterRepeat, "the repeat of the sent value is dropped").toBe(0);
      expect(sets, "a real change still goes").toEqual(['{"v":3}']);
    } finally {
      await db.close();
    }
  });
});

describe("a save that does not touch playback sends no file's playback (restart burst)", () => {
  // @req LIB-SYNC-24[badger-mobile,badger-tv]
  it("@bugfix @regression-proof after a restart, copying a show's artwork sends the title and no file's playback", async () => {
    seedSplitCache({ version: 3 });
    setServer({ version: 3, snapshotVersion: 3 });
    seedAnnouncedShow("s1", 3);
    sqliteFile(CORE).prepare("UPDATE media_items SET poster_path = '/catalog/p.jpg' WHERE id = 's1';").run();
    const db = await openSwitchedPhone();
    try {
      const outcome = await db.applyArtworkCopies("s1", [{ target: "mediaPoster", id: "s1", path: "/catalog/p.jpg", value: "asset:p" }]);
      await settle(db);
      log("ops after artwork copy", { applied: outcome.applied, ops: opTypes(db) });
      expect(outcome.applied).toBe(1);
      expect(opTypes(db), "the poster lives on the title row only").toEqual(["media.upsert"]);
    } finally {
      await db.close();
    }
  });

  // @req LIB-SYNC-24[badger-mobile,badger-tv]
  it("@bugfix @regression-proof after a restart, a metadata refresh of a show sends the title and no file's playback", async () => {
    seedSplitCache({ version: 3 });
    setServer({ version: 3, snapshotVersion: 3 });
    seedAnnouncedShow("s1", 3);
    const db = await openSwitchedPhone();
    try {
      await db.updateMediaMetadata({ mediaId: "s1", media: { title: "Renamed" } });
      await settle(db);
      log("ops after metadata refresh", { ops: opTypes(db) });
      expect(opTypes(db)).toEqual(["media.upsert"]);
    } finally {
      await db.close();
    }
  });

  // @req LIB-SYNC-24[badger-mobile,badger-tv]
  it("@bugfix @regression-proof after a restart, adding then removing a subtitle sends only the playback of the file it belongs to", async () => {
    seedSplitCache({ version: 3 });
    setServer({ version: 3, snapshotVersion: 3 });
    seedAnnouncedShow("s1", 3);
    sqliteFile(PLAYBACK)
      .prepare(
        "INSERT INTO media_subtitles (id, media_id, file_id, language, label, object_key, is_default, source, created_at) VALUES ('sub-f2', 's1', 's1-f2', 'fr', 'French', 'k', 0, 'upload', '2026-10-01T00:00:00.000Z');"
      )
      .run();
    const db = await openSwitchedPhone();
    try {
      await db.addSubtitleTrack({ mediaId: "s1", episodeId: null, language: "en", label: "English", objectKey: "k2", format: "srt", source: "upload", pieces: null });
      await settle(db);
      const afterAdd = opTypes(db);
      await db.removeSubtitleTrack("sub-f2");
      await settle(db);
      const afterRemove = opTypes(db).slice(afterAdd.length);
      log("ops after subtitle add / remove", { afterAdd, afterRemove });
      expect(afterAdd, "a phone's subtitle names no file").toEqual(["media.upsert", "media.file.playback.set:"]);
      expect(afterRemove, "the removed subtitle belonged to file 2").toEqual(["media.file.playback.set:s1-f2"]);
    } finally {
      await db.close();
    }
  });

  // @req LIB-SYNC-24[badger-mobile,badger-tv]
  it("a change to a file's playback still sends that file's playback after a restart", async () => {
    seedSplitCache({ version: 3 });
    setServer({ version: 3, snapshotVersion: 3 });
    seedAnnouncedShow("s1", 2);
    const db = await openSwitchedPhone();
    try {
      await db.queueMediaUpsert("s1");
      await settle(db);
      log("ops after a full save", { ops: opTypes(db) });
      expect(opTypes(db), "a save that names no scope still sends every file").toEqual([
        "media.upsert",
        "media.file.playback.set:s1-f1",
        "media.file.playback.set:s1-f2",
        "media.file.playback.set:",
      ]);
    } finally {
      await db.close();
    }
  });
});

describe("an upload burst writes its bookkeeping once per batch", () => {
  // @req LIB-SYNC-25[badger-mobile,badger-tv]
  it("@bugfix 30 queued changes are 30 uploads but only a couple of pending-file and cursor writes", async () => {
    seedSplitCache({ version: 3 });
    setServer({ version: 3, snapshotVersion: 3 });
    const db = await openPhone();
    try {
      db.setSyncEnabled(false);
      for (let i = 0; i < 30; i += 1) await db.queueOp(settingOp(`op-${i}`, `episode_resume_v1:e${i}`, "{}"));
      db.setSyncEnabled(true);
      fx.nextPutVersion = 4;
      const writes = vi.spyOn(fakeRnfs, "writeFile");
      await db.flushOps();
      const pendingWrites = writes.mock.calls.filter((call) => call[0] === PENDING_OPS).length;
      const cacheWrites = writes.mock.calls.filter((call) => call[0] === CACHE_JSON).length;
      log("flush", { puts: fx.putOpCalls, pendingWrites, cacheWrites, left: db.pendingOps.length });
      expect(fx.putOpCalls).toBe(30);
      expect(db.pendingOps).toEqual([]);
      expect(JSON.parse(fx.files.get(PENDING_OPS) ?? "null"), "nothing is left queued on disk").toEqual([]);
      expect(pendingWrites, "the pending file is rewritten per batch, not per upload").toBeLessThanOrEqual(3);
      expect(cacheWrites, "the cursor is saved per batch, not per upload").toBeLessThanOrEqual(3);
    } finally {
      await db.close();
    }
  });
});

describe("a sync reads the other devices' changes before sending its own", () => {
  // @req LIB-SYNC-26[badger-mobile,badger-tv]
  it("@bugfix with a change of its own waiting, the sync reads the server's new changes first, then uploads", async () => {
    seedSplitCache({ version: 3 });
    setServer({ version: 4, snapshotVersion: 3, ops: [{ opId: "remote-4", version: 4, op: settingOp("remote-4", "k:remote", "x") }] });
    const db = await openPhone();
    try {
      db.setSyncEnabled(false);
      await db.queueOp(settingOp("local-1", "k:local", "y"));
      db.setSyncEnabled(true);
      fx.calls = [];
      fx.nextPutVersion = 5;
      await db.syncFromRemoteIfNewer();
      await settle(db);
      log("calls", fx.calls);
      expect(fx.calls, "read first, then the upload on top of it").toEqual(["page:3", "put"]);
      expect(db.pendingOps).toEqual([]);
    } finally {
      await db.close();
    }
  });
});

describe("the library says when it has caught up with the server once since it opened", () => {
  // @req LIB-LANG-03[badger-mobile,badger-tv]
  it("@bugfix not on open, not after a sync that failed, only after a sync that read every change", async () => {
    // #6314 review: the title-set pass ran on the saved copy before the first sync and undid newer edits made elsewhere.
    seedSplitCache({ version: 3 });
    setServer({ version: 4, snapshotVersion: 3, ops: [{ opId: "remote-4", version: 4, op: settingOp("remote-4", "k:remote", "x") }] });
    const db = await openPhone();
    try {
      let caughtUp = false;
      void db.whenCaughtUp().then(() => {
        caughtUp = true;
      });
      await new Promise((resolve) => setImmediate(resolve));
      expect(caughtUp, "the saved copy is not caught up").toBe(false);

      db.syncStallMs = 50;
      fx.opsHang = true;
      await db.syncFromRemoteIfNewer().catch(() => undefined);
      await new Promise((resolve) => setImmediate(resolve));
      log("after failed sync", { caughtUp });
      expect(caughtUp, "a sync that never read the changes is not a catch-up").toBe(false);

      fx.opsHang = false;
      await db.syncFromRemoteIfNewer();
      await vi.waitFor(() => expect(caughtUp).toBe(true));
      expect(warned("library.sync.caught_up").length).toBe(1);
    } finally {
      await db.close();
    }
  });
});

describe("a stuck sync does not hold every later sync", () => {
  // @req LIB-SYNC-27[badger-mobile,badger-tv]
  it("@bugfix a read that never answers is given up after the stall limit, logged with its stage, and the next sync runs", async () => {
    seedSplitCache({ version: 3 });
    setServer({ version: 4, snapshotVersion: 3, ops: [{ opId: "remote-4", version: 4, op: settingOp("remote-4", "k:remote", "x") }] });
    const db = await openPhone();
    try {
      db.syncStallMs = 50;
      fx.opsHang = true;
      const first = await db.syncFromRemoteIfNewer().then(
        () => "resolved",
        (error: unknown) => String(error)
      );
      const stalled = warned("library.sync.stalled");
      log("first run", { first, stalled, inFlight: db.syncInFlight !== null });
      expect(first).toContain("LIBRARY_SYNC_STALLED");
      expect(stalled[0]?.stage, "the log names the step it stopped at").toBe("pull.page");
      expect(db.syncInFlight, "the stuck run no longer blocks").toBeNull();

      fx.opsHang = false;
      expect(await db.syncFromRemoteIfNewer(), "a new sync starts and applies the change").toBe(true);
      expect(warned("library.sync.stage").length, "every step is logged").toBeGreaterThan(0);
    } finally {
      await db.close();
    }
  });

  // @req LIB-SYNC-27[badger-mobile,badger-tv]
  it("@bugfix a long upload that keeps sending is not given up: each change sent counts as progress", async () => {
    seedSplitCache({ version: 3 });
    setServer({ version: 3, snapshotVersion: 3 });
    const db = await openPhone();
    try {
      db.setSyncEnabled(false);
      for (let i = 0; i < 8; i += 1) await db.queueOp(settingOp(`op-${i}`, `episode_resume_v1:e${i}`, "{}"));
      db.setSyncEnabled(true);
      db.syncStallMs = 60;
      fx.putDelayMs = 25;
      fx.nextPutVersion = 4;
      const startedAt = Date.now();
      const result = await db.syncFromRemoteIfNewer().then(
        () => "resolved",
        (error: unknown) => String(error)
      );
      log("long push", { result, ms: Date.now() - startedAt, puts: fx.putOpCalls, left: db.pendingOps.length });
      expect(Date.now() - startedAt, "the whole upload ran longer than the stall limit").toBeGreaterThan(60);
      expect(result).toBe("resolved");
      expect(warned("library.sync.stalled")).toEqual([]);
      expect(fx.putOpCalls).toBe(8);
      expect(db.pendingOps).toEqual([]);
    } finally {
      await db.close();
    }
  });

  // @req LIB-SYNC-27[badger-mobile,badger-tv]
  it("@bugfix an upload given up stops sending instead of running on beside the next sync", async () => {
    seedSplitCache({ version: 3 });
    setServer({ version: 3, snapshotVersion: 3 });
    const db = await openPhone();
    try {
      db.setSyncEnabled(false);
      for (let i = 0; i < 4; i += 1) await db.queueOp(settingOp(`op-${i}`, `episode_resume_v1:e${i}`, "{}"));
      db.setSyncEnabled(true);
      db.syncStallMs = 30;
      fx.putDelayMs = 80;
      fx.nextPutVersion = 4;
      const result = await db.syncFromRemoteIfNewer().then(
        () => "resolved",
        (error: unknown) => String(error)
      );
      // The stall timer itself is the code under test, so the uploads take real (short) time; wait for the
      // abandoned flush to end rather than guessing a duration.
      await vi.waitFor(() => expect(db.opsFlushInFlight).toBe(false), { timeout: 2000, interval: 10 });
      log("abandoned push", { result, puts: fx.putOpCalls, left: db.pendingOps.length });
      expect(result).toContain("LIBRARY_SYNC_STALLED");
      expect(fx.putOpCalls, "only the upload already in flight went out").toBe(1);
      expect(db.pendingOps.map((op) => op.id), "the rest stay queued for the next sync").toEqual(["op-1", "op-2", "op-3"]);
    } finally {
      await db.close();
    }
  });
});

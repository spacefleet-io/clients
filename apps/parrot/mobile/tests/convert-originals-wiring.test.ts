/**
 * @test-id PARROT-MOBILE-CONVERT-WIRING-001
 * @level unit (real SQLite library, real SFV1 seal, real fixture song; fake storage, save queue and device memory)
 * @req PAR-FMT-01[parrot]
 * @why Chris 2026-12-18: every library moves to the split format, and an updated Parrot converts the songs already
 *   stored whole in the background. The pass itself is covered in `packages/parrot-core/tests/convertOriginals.test.ts`;
 *   this pins the phone's wiring of it (`autoConvertOriginals`): it reads its own files (`export` purpose: a `library` session reads only library/ and assets/ keys), seals with
 *   the library key in SFV1 (what every other client opens), stores the pieces on the file's placement counted as
 *   source, publishes through the phone's one save queue (planned again on the library a 409 brought), remembers what it
 *   stored on the phone so a pass cut short carries on with the same pieces, tells which kept files changed, waits for
 *   the phone's own readers before removing the old chunks, and forgets its memory with the library at sign-out. The
 *   session starts it only for a split-format library once loaded, and stops it at sign-out and when the key goes.
 * @covers apps/parrot/mobile/src/lib/library.ts apps/parrot/mobile/src/state/session.tsx apps/parrot/mobile/src/lib/kept.ts
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ParrotCore from "@space/parrot-core";
import { createParrotOp, type ParrotLibraryOp } from "@space/parrot-library-db-definition";
import { PARROT_LIBRARY_MIGRATIONS, PARROT_LIBRARY_SCHEMA_VERSION } from "@space/parrot-library-db-definition/migrations";
import { buildMediaObjectKey } from "@space/shared/storagePlacement";
import { convertedNames, isRecognisableStoredKey } from "@space/shared/storedNames";
import { decryptMediaObject, encryptMediaObject } from "@space/media-crypto";

const T = "[PARROT-MOBILE-CONVERT-WIRING-001]";
const log = (step: string, detail: unknown = {}) => console.info(T, step, JSON.stringify(detail));

const state = vi.hoisted(() => ({
  db: null as null | DatabaseSync,
  version: 7,
  /** What the server's library meta says of the move (PRIV-SRV-07). */
  moveStoredNames: false,
  storage: new Map<string, string>(),
  store: new Map<string, Uint8Array>(),
  downloads: [] as Array<{ key: string; purpose: unknown }>,
  uploads: [] as Array<{ key: string; options: Record<string, unknown> }>,
  deleted: [] as string[],
  saves: [] as string[],
  /** The next publish meets a 409: another device published first, the plan runs again on its library. */
  conflictOnce: false,
  replays: 0,
  /** Called after each upload (a test stops the pass there). */
  uploaded: (_key: string) => undefined as void,
  /** Awaited as old objects are removed (a test signs out there). */
  deleting: async () => undefined as void,
}));

vi.mock("@space/mobile-upload/deflate", async () => ({ nativeDeflateCodec: (await import("@space/mobile-shell/libraryOps")).fflateCodec }));
vi.mock("react-native-quick-crypto", async () => ({ default: await vi.importActual("node:crypto") }));
vi.mock("react-native-fs", () => ({
  default: {
    DocumentDirectoryPath: "/data/app/files",
    CachesDirectoryPath: "/data/app/cache",
    mkdir: async () => undefined,
    appendFile: async () => undefined,
    unlink: async () => undefined,
    moveFile: async () => undefined,
    exists: async () => false,
  },
}));
vi.mock("react-native-sqlite-storage", () => ({
  default: {
    enablePromise: () => undefined,
    openDatabase: async () => ({
      executeSql: async (sql: string, params: unknown[] = []) => {
        const rows = state.db!.prepare(sql).all(...(params as never[])) as Record<string, unknown>[];
        return [{ rows: { length: rows.length, item: (i: number) => rows[i] }, rowsAffected: 0 }];
      },
      sqlBatch: async () => undefined,
      close: async () => undefined,
    }),
  },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: async (key: string) => state.storage.get(key) ?? null,
    setItem: async (key: string, value: string) => void state.storage.set(key, value),
    removeItem: async (key: string) => void state.storage.delete(key),
  },
}));
vi.mock("@space/shared/api", async () => {
  const { buildMediaObjectKey } = await vi.importActual<typeof import("@space/shared/storagePlacement")>("@space/shared/storagePlacement");
  return {
    getLibraryDb: async () => ({}),
    getLibraryMeta: async () => ({ snapshotVersion: state.version, splitOriginals: true, moveStoredNames: state.moveStoredNames }),
    getAccountStorage: async () => ({ limitBytes: null, usedBytes: 0, reservedBytes: 0 }),
    accountFreeBytes: () => null,
    downloadStorageObjectViaTunnel: async (_token: string, key: string, options: { purpose?: string }) => {
      state.downloads.push({ key, purpose: options?.purpose });
      const sealed = state.store.get(key);
      if (!sealed) throw new Error(`no object ${key}`);
      return sealed;
    },
    uploadStorageObjectViaTunnel: async (_token: string, rawKey: string, bytes: Uint8Array, options: Record<string, unknown>) => {
      const key = options.placementId ? buildMediaObjectKey(options.placementId as string, rawKey) : `library/${rawKey}`;
      state.store.set(key, new Uint8Array(bytes));
      state.uploads.push({ key, options });
      state.uploaded(key);
      return key;
    },
  };
});
vi.mock("@space/sdk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@space/sdk")>()),
  createSpaceClient: () => ({}),
  deleteStorageObjects: async ({ body }: { body: { keys: string[] } }) => {
    await state.deleting();
    for (const key of body.keys) {
      state.deleted.push(key);
      state.store.delete(key);
    }
    return { data: { deleted: body.keys.length } };
  },
  unwrap: async <R,>(call: Promise<{ data: R }>) => (await call).data,
}));
vi.mock("@space/mobile-shell/librarySnapshot", () => ({
  openRemoteLibrarySnapshot: async () => ({ dbBytes: new Uint8Array(100), snapshotVersion: 7 }),
}));
vi.mock("@space/mobile-shell/libraryEnvelope", () => ({
  decryptBytesToBytes: async (_key: string, bytes: Uint8Array) => bytes,
  encryptBytesToBytes: async (_key: string, bytes: Uint8Array) => bytes,
}));
vi.mock("@space/library-db-definition/storageFormat", () => ({ STORAGE_FORMAT_VERSION: 1 }));
// Cover copies use React Native's Image: a large copy of 3 bytes and a small one of 1.
vi.mock("../src/lib/coverCopies", () => ({ phoneCoverCopies: async () => ({ large: new Uint8Array(3), thumb: new Uint8Array(1) }) }));
vi.mock("../src/config", () => ({ API_BASE_URL: "http://localhost:8000" }));
const platform = vi.hoisted(() => ({ OS: "android", isTV: false }));
vi.mock("react-native", () => ({ Platform: platform }));
// The phone's save queue, as far as the pass uses it: one save at a time, the ops written with the statements the
// library's schema needs, and a 409 that runs the plan again on the library another device published.
vi.mock("../src/lib/saveEdits", async () => {
  const { parrotOpStatements, parrotLibraryStatementsForOps } = await vi.importActual<typeof ParrotCore>("@space/parrot-core");
  const apply = (ops: readonly ParrotLibraryOp[]) => {
    const db = state.db!;
    const schema = (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
    for (const sql of parrotLibraryStatementsForOps(schema, ops)) db.exec(sql);
    for (const { sql, params } of parrotOpStatements(ops)) db.prepare(sql).run(...(params as never[]));
  };
  let queue: Promise<unknown> = Promise.resolve();
  return {
    createPhoneOpsSaver: (deps: { published: (version: number) => void }) => ({
      serial: <R,>(task: () => Promise<R>) => {
        const next = queue.then(task, task);
        queue = next.catch(() => undefined);
        return next;
      },
      publish: async (label: string, ops: readonly ParrotLibraryOp[], build: (library: unknown) => Promise<readonly ParrotLibraryOp[]>) => {
        let published = ops;
        if (state.conflictOnce) {
          state.conflictOnce = false;
          state.replays += 1;
          published = await build({ baseVersion: state.version + 1 });
          state.version += 1;
        }
        apply(published);
        state.saves.push(`${label}: ${published.map((op) => op.type).join(",")}`);
        state.version += 1;
        deps.published(state.version);
        return state.version;
      },
      save: async () => state.version,
      savePlaylistEdits: async () => state.version,
    }),
  };
});

import { autoConvertOriginals, CONVERT_ORIGINALS_KEY, fileLayouts, openLibrary, removeLibrary } from "../src/lib/library";
import { phoneChunkReads } from "../src/lib/chunkReads";

const KEY_B64 = randomBytes(32).toString("base64");
const KEY = Buffer.from(KEY_B64, "base64");
let PLACEMENT = "plc-phone-01";
const SONG = new Uint8Array(readFileSync(path.resolve(import.meta.dirname, "../../../../packages/parrot-core/tests/fixtures/stream/tone.mp3")));
/** The same song with a picture in its ID3 tag. */
const PICTURED = (() => {
  const body = Buffer.concat([Buffer.from("\0image/png\0\x03\0", "latin1"), Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(64)]);
  const sized = (size: number) => [(size >> 21) & 127, (size >> 14) & 127, (size >> 7) & 127, size & 127];
  const frame = Buffer.concat([Buffer.from("APIC"), Buffer.from([0, 0, 0, body.length, 0, 0]), body]);
  const sound = SONG[0] === 0x49 ? SONG.subarray(10 + ((SONG[6]! << 21) | (SONG[7]! << 14) | (SONG[8]! << 7) | SONG[9]!)) : SONG;
  return new Uint8Array(Buffer.concat([Buffer.from("ID3\x03\0\0", "latin1"), Buffer.from(sized(frame.length)), frame, sound]));
})();
const CUT = 8000;
const oldKey = (idx: number) => buildMediaObjectKey(PLACEMENT, `tf-1/chunk-${String(idx).padStart(5, "0")}`);
const meta = { id: "seed", createdAt: "2026-12-18T00:00:00.000Z" };

/** A library holding one song stored whole in two SFV1 chunks sealed with the library key, as an older Parrot stored it. */
const seed = (song: Uint8Array, coverObjectKey: string | null) => {
  const db = new DatabaseSync(":memory:");
  for (const sql of PARROT_LIBRARY_MIGRATIONS.flat()) db.exec(sql);
  db.exec(`PRAGMA user_version = ${PARROT_LIBRARY_SCHEMA_VERSION}`);
  state.db = db;
  state.version = 7;
  state.moveStoredNames = false;
  state.storage.clear();
  state.store.clear();
  state.downloads = [];
  state.uploads = [];
  state.deleted = [];
  state.saves = [];
  state.conflictOnce = false;
  state.replays = 0;
  state.uploaded = () => undefined;
  state.deleting = async () => undefined;
  const parts = [song.subarray(0, CUT), song.subarray(CUT)];
  parts.forEach((part, idx) => state.store.set(oldKey(idx), new Uint8Array(encryptMediaObject(part, KEY, 64))));
  const ops: ParrotLibraryOp[] = [
    createParrotOp("artist.upsert", { id: "ar-1", musicId: null, name: "Linnet Park", sortName: "Linnet Park" }, meta),
    createParrotOp(
      "album.upsert",
      { id: "al-1", title: "Quiet Room", albumArtistId: "ar-1", year: 2020, kind: "studio", musicId: null, musicEditionId: null, coverObjectKey, coverThumbObjectKey: null, createdAt: 1 },
      meta
    ),
    createParrotOp("track.upsert", { id: "tr-1", albumId: "al-1", disc: 1, number: 1, title: "Calm Song", artistId: "ar-1", durationMs: 1000, musicId: null }, meta),
    createParrotOp(
      "track_file.upsert",
      {
        file: { id: "tf-1", trackId: "tr-1", codec: "mp3", container: "mp3", mime: "audio/mpeg", lossless: false, bitrateKbps: 64, sampleRate: 44100, sizeBytes: song.length, lightCopy: false, createdAt: 1 },
        chunks: parts.map((part, idx) => ({ idx, objectKey: oldKey(idx), plainOffset: idx * CUT, plainSize: part.length })),
      },
      meta
    ),
  ];
  return ops;
};

const chunkKeys = () =>
  (state.db!.prepare("SELECT object_key AS k FROM track_file_chunks WHERE track_file_id = 'tf-1' ORDER BY idx").all() as Array<{ k: string }>).map((row) => row.k);
type FileRow = { size_bytes: number; header_bytes: number | null; source_size_bytes: number | null; tags_object_key: string | null };
// node:sqlite types a row as a plain record; the SELECT names exactly these columns.
const fileRow = (): FileRow => {
  const row = state.db!.prepare("SELECT size_bytes, header_bytes, source_size_bytes, tags_object_key FROM track_files WHERE id = 'tf-1'").get() as FileRow;
  return row;
};
const memory = () => JSON.parse(state.storage.get(CONVERT_ORIGINALS_KEY) ?? "null") as ParrotCore.ParrotOriginalConversionMemory | null;
/** The song's bytes as a player reads them now: every chunk opened with the library key, in order. */
const playedBytes = () => Buffer.concat(chunkKeys().map((key) => decryptMediaObject(state.store.get(key)!, KEY_B64)));

const opened = async (song = SONG, coverObjectKey: string | null = "library/kept-cover") => {
  const ops = seed(song, coverObjectKey);
  await openLibrary("token", KEY_B64);
  const { parrotOpStatements } = await vi.importActual<typeof ParrotCore>("@space/parrot-core");
  for (const { sql, params } of parrotOpStatements(ops)) state.db!.prepare(sql).run(...(params as never[]));
  log("library seeded", { chunks: chunkKeys(), sizeBytes: SONG.length });
};

/** Runs a pass with Date and timers faked: the grace (and the wait for readers) goes by without waiting for it. */
const pass = async (signal: AbortSignal, { split = true, onWifi = async () => true }: { split?: boolean; onWifi?: () => Promise<boolean> } = {}) => {
  const converted: string[][] = [];
  const running = autoConvertOriginals({
    signal,
    split,
    onWifi,
    converted: (ids) => {
      converted.push(ids);
    },
  });
  let settled = false;
  void running.finally(() => (settled = true)).catch(() => undefined);
  while (!settled) await vi.advanceTimersByTimeAsync(60_000);
  return { report: await running, converted };
};

describe("the phone's split-originals conversion", () => {
  afterEach(() => {
    vi.useRealTimers();
    Object.assign(platform, { OS: "android", isTV: false });
  });

  it("converts a song stored whole: own reads (export), SFV1 pieces on its placement, one publish replayed on a 409, the same song, old chunks gone after the grace", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: Date.UTC(2026, 11, 18) });
    await opened();
    state.conflictOnce = true;
    const { report, converted } = await pass(new AbortController().signal);
    log("pass", { report, version: state.version, converted, saves: state.saves, replays: state.replays, uploads: state.uploads.map((u) => u.key), deleted: state.deleted, row: fileRow() });

    expect(report).toMatchObject({ candidates: 1, converted: 1, skipped: 0, failed: 0, removed: 2, stopped: false });
    console.info(T, "phase: reads are the account's own files");
    expect(state.downloads.map((d) => d.purpose)).toEqual(["export", "export"]);
    console.info(T, "phase: pieces stored on the file's placement, as media counted as source");
    const pieces = state.uploads.filter((u) => u.options.objectNamespace === "media");
    expect(pieces.length).toBeGreaterThan(0);
    for (const { key, options } of pieces) {
      expect(key.startsWith(`media/${PLACEMENT}/`)).toBe(true);
      expect(key).not.toContain("tf-1");
      expect(options).toMatchObject({ placementId: PLACEMENT, counting: { role: "source" } });
    }
    console.info(T, "phase: published once through the queue, the plan run again on the 409's library");
    expect(state.replays).toBe(1);
    expect(state.saves).toEqual(["1 op(s) converting a song stored whole: track_file.upsert"]);
    expect(state.version).toBe(9);
    console.info(T, "phase: the library names the new pieces and plays the same sound");
    expect(chunkKeys().every((key) => pieces.some((piece) => piece.key === key))).toBe(true);
    expect(fileRow()).toMatchObject({ source_size_bytes: SONG.length });
    const played = playedBytes();
    expect(played.length).toBeGreaterThan(0);
    expect(played.length).toBeLessThanOrEqual(SONG.length);
    console.info(T, "phase: the kept copy is told, the old chunks went after the grace, nothing is left in memory");
    expect(converted).toEqual([["tf-1"]]);
    expect(state.deleted.sort()).toEqual([oldKey(0), oldKey(1)]);
    expect([...state.store.keys()].filter((key) => key.includes("/chunk-"))).toEqual([]);
    expect(memory()).toEqual({ pending: {}, skipped: {} });
    console.info(T, "phase: a kept copy is checked against the file's new first piece, no longer stored whole");
    expect((await fileLayouts()).get("tf-1")).toEqual({
      firstObjectKey: chunkKeys()[0],
      whole: false,
      sizeBytes: fileRow().size_bytes,
      sourceSizeBytes: SONG.length,
      chunkCount: chunkKeys().length,
    });

    console.info(T, "phase: a second pass finds nothing stored whole");
    const again = await pass(new AbortController().signal);
    expect(again.report).toMatchObject({ candidates: 0, converted: 0, stopped: false });

    console.info(T, "phase: sign-out forgets the memory with the library");
    expect(state.storage.has(CONVERT_ORIGINALS_KEY)).toBe(true);
    await removeLibrary();
    expect(state.storage.has(CONVERT_ORIGINALS_KEY)).toBe(false);
  });

  // The Apple TV app links no image resizer: the cover would fail to save, and the cut song no longer holds the picture.
  it.each([
    { os: "android", isTV: false, converted: 1 },
    { os: "ios", isTV: false, converted: 1 },
    { os: "ios", isTV: true, converted: 0 },
  ])("a song holding its album's only cover, on $os (TV: $isTV): $converted converted", async ({ os, isTV, converted }) => {
    Object.assign(platform, { OS: os, isTV });
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: Date.UTC(2026, 11, 18) });
    await opened(PICTURED, null);
    const { report } = await pass(new AbortController().signal);
    const { cover } = state.db!.prepare("SELECT cover_object_key AS cover FROM albums WHERE id = 'al-1'").get() as { cover: string | null };
    log("pictured song", { os, isTV, report, cover, deleted: state.deleted });
    expect(report).toMatchObject({ candidates: 1, converted, failed: 0 });
    expect(cover !== null).toBe(converted === 1);
    expect(state.deleted.length > 0).toBe(converted === 1);
  });

  it("a pass stopped while storing (sign-out, app killed) publishes nothing, and the next one carries on with the same pieces", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: Date.UTC(2026, 11, 18) });
    await opened();
    const stop = new AbortController();
    state.uploaded = () => stop.abort();
    const first = await pass(stop.signal);
    const remembered = memory();
    log("stopped pass", { report: first.report, uploads: state.uploads.map((u) => u.key), remembered });
    expect(first.report.stopped).toBe(true);
    expect(first.report.converted).toBe(0);
    expect(state.saves).toEqual([]);
    expect(chunkKeys()).toEqual([oldKey(0), oldKey(1)]);
    const pending = remembered?.pending["tf-1"];
    expect(pending?.publishedAt ?? null, "remembered on the phone, not published").toBeNull();
    expect(pending?.newKeys).toHaveLength(1);

    console.info(T, "phase: the next pass (the app opened again) uses the same attempt");
    state.uploaded = () => undefined;
    const firstKey = state.uploads[0]!.key;
    const second = await pass(new AbortController().signal);
    log("resumed pass", { report: second.report, uploads: state.uploads.map((u) => u.key), chunks: chunkKeys() });
    expect(second.report).toMatchObject({ converted: 1, failed: 0, stopped: false });
    expect(chunkKeys()[0], "the piece stored before the stop is the one published").toBe(firstKey);
    const names = convertedNames(pending!.attempt);
    expect(chunkKeys()).toEqual(chunkKeys().map((_, idx) => buildMediaObjectKey(PLACEMENT, names.piece(idx))));
    const tagsKey = fileRow().tags_object_key;
    const pieces = [...state.store.keys()].filter((key) => key.startsWith(`media/${PLACEMENT}/`));
    expect(pieces.sort()).toEqual([...chunkKeys(), ...(tagsKey ? [tagsKey] : [])].sort());
    expect(playedBytes().length).toBeGreaterThan(0);
  });

  it("a pass stopped at sign-out writes no memory back after the library (and its memory) was removed", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: Date.UTC(2026, 11, 18) });
    await opened();
    const stop = new AbortController();
    // Sign-out (state/session.tsx clearLocal) while the old chunks are being removed: the pass is stopped and the
    // library goes with the memory; the removal then ends and the pass would write down that the file is finished.
    state.deleting = async () => {
      if (stop.signal.aborted) return;
      stop.abort();
      await removeLibrary();
      expect(state.storage.has(CONVERT_ORIGINALS_KEY)).toBe(false);
    };
    const { report } = await pass(stop.signal);
    log("signed-out pass", { report, deleted: state.deleted, storage: [...state.storage.keys()] });
    expect(report).toMatchObject({ converted: 1, stopped: true });
    expect(state.deleted.sort()).toEqual([oldKey(0), oldKey(1)]);
    expect(state.storage.has(CONVERT_ORIGINALS_KEY), "the next account on the phone starts with no memory").toBe(false);
  });

  it("keeps the old chunks while the phone's player holds them, and removes them in a later pass once let go", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: Date.UTC(2026, 11, 18) });
    await opened();
    // A queued song holds the chunks it was registered with (lib/playback.ts) until it leaves the queue.
    const release = phoneChunkReads.hold([oldKey(0), oldKey(1)]);
    const first = await pass(new AbortController().signal);
    log("held pass", { report: first.report, deleted: state.deleted, remembered: memory() });
    expect(first.report).toMatchObject({ converted: 1, removed: 0, stopped: false });
    expect(state.deleted).toEqual([]);
    expect(state.store.has(oldKey(0)) && state.store.has(oldKey(1))).toBe(true);
    expect(memory()?.pending["tf-1"]?.publishedAt).not.toBeNull();

    release();
    const second = await pass(new AbortController().signal);
    log("released pass", { report: second.report, deleted: state.deleted });
    expect(second.report.removed).toBe(2);
    expect(state.deleted.sort()).toEqual([oldKey(0), oldKey(1)]);
    expect(memory()).toEqual({ pending: {}, skipped: {} });
  });
});

// @req PRIV-SRV-07[parrot]
describe("the phone's move off recognisable names", () => {
  beforeEach(() => {
    PLACEMENT = "parrot-0123456789abcdef0123456789abcdef";
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: Date.UTC(2026, 11, 31) });
  });
  afterEach(() => {
    PLACEMENT = "plc-phone-01";
    vi.useRealTimers();
  });

  it("on Wi-Fi with the switch on, the song is stored under neutral names, the same bytes, and the old pieces go", async () => {
    await opened();
    state.moveStoredNames = true;
    const old = chunkKeys();
    const { report } = await pass(new AbortController().signal, { split: false });
    log("moved", { report, chunks: chunkKeys(), deleted: state.deleted });
    expect(report).toMatchObject({ converted: 1, removed: 2, failed: 0 });
    expect(chunkKeys()).toHaveLength(2);
    for (const key of chunkKeys()) expect(isRecognisableStoredKey(key)).toBe(false);
    expect(playedBytes().equals(Buffer.from(SONG))).toBe(true);
    expect(state.deleted.sort()).toEqual(old);
    expect((await fileLayouts()).get("tf-1")).toMatchObject({ whole: true, sizeBytes: SONG.length, chunkCount: 2 });
  });

  it.each([
    ["on mobile data", true, async () => false],
    ["with the switch off", false, async () => true],
  ])("moves nothing %s", async (_why, on, onWifi) => {
    await opened();
    state.moveStoredNames = on;
    const old = chunkKeys();
    await pass(new AbortController().signal, { split: false, onWifi });
    expect([state.downloads, state.uploads, state.deleted]).toEqual([[], [], []]);
    expect(chunkKeys()).toEqual(old);
  });
});

describe("the phone session runs it", () => {
  const source = (rel: string) => readFileSync(path.resolve(import.meta.dirname, "../src", rel), "utf8");
  const session = source("state/session.tsx");

  it("once the library is loaded, only for a split-format library or a move, and stops it at sign-out and when the key goes", () => {
    console.info(T, "phase: session wiring");
    expect(session).toMatch(/startCopyChanges\(\);[\s\S]{0,400}if \(meta\.splitOriginals === true \|\| meta\.moveStoredNames === true\) startConvertOriginals\(meta\.splitOriginals === true\);/);
    expect(session).toMatch(/onWifi: phoneOnWifiOrCable/);
    expect(session).toMatch(/stopCopyChanges\(\);\n\s+stopConvertOriginals\(\);/);
    // The shared session stops the app's work, then removes the library, at sign-out and when the key goes.
    expect(session).toMatch(/stopWork: async \(why\) => \{[\s\S]*?\n\s+stopConvertOriginals\(\);[\s\S]*?\n\s+removeLibrary,/);
    const shared = source("../../../../packages/mobile-shell/src/phone-app/account-session.ts");
    expect(shared).toMatch(/const clearLocal = [\s\S]*?stopWork\(reason\);[\s\S]*?removeLibrary\(\)/);
    expect(shared).toMatch(/const forgetLibraryKey = [\s\S]*?stopWork\("keyForgotten"\);[\s\S]*?removeLibrary\(\)/);
    expect(session).toMatch(/autoConvertOriginals\(\{[\s\S]*?signal: stop\.signal[\s\S]*?keptFilesConverted\(fileIds\)/);
  });
});

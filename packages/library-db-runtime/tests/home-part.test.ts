/**
 * @test-id LIB-DB-HOME-PART-002
 * @level integration (real LibraryDb + bun:sqlite + real AES-GCM against a fake API)
 * @req LIB-FMT-15[badger-desktop,runtime] LIB-SYNC-29[badger-desktop,runtime]
 * @why A computer that has no library yet shows Home from a small part stored with every full save. The part lacks
 *   every title's playback, so these pin on the real LibraryDb that a save carries it, that the save never depends on
 *   it, that its lists are the library's own, and that nothing opens or saves it as the library.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { parseHomePartManifest, type HomePartUpload } from "@space/library-db-definition/homePart";
import * as realApi from "../src/api";
import type { LibraryMeta } from "../src/api";
import { decryptBytesToBytes } from "../src/crypto";
import { openDatabaseImage } from "../src/db";
import { buildHomePartBytes } from "../src/homePart";
import type { LibraryHomeLists } from "../src/homePartReader";
import { accountLibraryDir, libraryOwnerFor } from "../src/libraryAccount";
import { decryptLibraryPayload, encryptSnapshotBytes } from "../src/payloadCodec";

const log = (phase: string, data?: unknown) =>
  console.info(`[LIB-DB-HOME-PART-002] ${phase}${data === undefined ? "" : ` ${JSON.stringify(data)}`}`);

type FakeOp = { version: number; opId: string; payloadCiphertext: string; createdAt: string; declared: number };

/** The account's server, as the API answers it: a saved version carries the Home part it was saved with, or none. */
const fake = {
  exists: false,
  version: 0,
  snapshotVersion: 0,
  stateHash: null as string | null,
  lastOpId: null as string | null,
  manifestKey: null as string | null,
  snapshotId: null as string | null,
  ops: [] as FakeOp[],
  objects: new Map<string, Uint8Array>(),
  /** The knob: `LIBRARY_OP_STREAM_V4` covers this account when 4. */
  target: 4,
  /** The op stream the stored library is in (highest declared write). */
  stored: 4,
  /** The Home part of the stored version, null when it was saved without one. */
  homePart: null as HomePartUpload | null,
  /** Uploads of the library's chunks are refused after this many (a storage outage between the whole and its part). */
  chunkUploadsLeft: Number.POSITIVE_INFINITY,
  /** The server no longer has the changes a reader asks for. */
  opsGone: false,
  reset() {
    this.exists = false;
    this.version = 0;
    this.snapshotVersion = 0;
    this.stateHash = null;
    this.lastOpId = null;
    this.manifestKey = null;
    this.snapshotId = null;
    this.ops = [];
    this.objects = new Map();
    this.target = 4;
    this.stored = 4;
    this.homePart = null;
    this.chunkUploadsLeft = Number.POSITIVE_INFINITY;
    this.opsGone = false;
  },
  /** The server's write gate: a switched account takes only declared ≥ 4; an unswitched one refuses 4. */
  gate(declared: number) {
    if (this.target >= 4 && declared < 4) {
      throw new realApi.ApiError(426, { error: "app_update_required", reason: "library_op_stream", opStreamVersion: 4 });
    }
    if (this.target < 4 && declared >= 4) throw new realApi.ApiError(409, { error: "op_stream_not_switched" });
    this.stored = Math.max(this.stored, declared);
  },
  meta(): LibraryMeta {
    const meta = {
      exists: this.exists,
      bootstrapRequired: !this.exists,
      syncUnavailable: false,
      version: this.version,
      snapshotVersion: this.snapshotVersion,
      hash: null,
      stateHash: this.stateHash,
      lastOpId: this.lastOpId,
      consistency: this.exists ? "ok" : "missing_snapshot",
      updatedAt: new Date().toISOString(),
      keyProbe: null,
      keyProbeUpdatedAt: null,
      blobEncoding: "binary",
      snapshotId: this.snapshotId,
      manifestKey: this.manifestKey,
      chunkSize: null,
      snapshotHistory: [],
      opsHistory: [],
      storageFormatVersion: 2,
      opStreamVersion: this.stored,
      targetOpStreamVersion: this.target,
    } satisfies LibraryMeta & { targetOpStreamVersion: number };
    return meta;
  },
};

const originalApi = { ...realApi };
afterAll(() => {
  mock.module("../src/api", () => originalApi);
});

mock.module("../src/api", () => ({
  ...originalApi,
  getLibraryMeta: async () => fake.meta(),
  getLibraryHomePart: async () => ({
    exists: fake.exists,
    version: fake.version,
    snapshotVersion: fake.snapshotVersion,
    snapshotId: fake.homePart ? fake.snapshotId : null,
    manifest: fake.homePart?.manifest ?? null,
    storageFormatVersion: 2,
    opStreamVersion: fake.stored,
  }),
  getLibraryDb: async () => {
    return {
      exists: fake.exists,
      version: fake.version,
      snapshotVersion: fake.snapshotVersion,
      hash: null,
      manifestKey: fake.manifestKey,
      updatedAt: new Date().toISOString(),
      blobEncoding: "binary" as const,
      snapshotId: fake.snapshotId,
      chunkSize: null,
    };
  },
  getLibraryOps: async (_token: string, since: number) => {
    const history = fake.ops.filter((op) => op.version > fake.snapshotVersion);
    const minVersion = history.length ? Math.min(...history.map((op) => op.version)) : fake.snapshotVersion;
    const tooOld = fake.opsGone || since < Math.max(fake.snapshotVersion, minVersion - 1);
    const ops = tooOld ? [] : history.filter((op) => op.version > since);
    return {
      version: fake.version,
      snapshotVersion: fake.snapshotVersion,
      tooOld,
      ops: ops.map(({ declared: _declared, ...op }) => ({ ...op, objectKey: `library/ops/${op.opId}`, size: 0 })),
      storageFormatVersion: 2,
      opStreamVersion: fake.stored,
    };
  },
  putLibraryOp: async (
    _token: string,
    baseVersion: number,
    opId: string,
    payload: Uint8Array,
    lineage: { prevStateHash?: string | null; nextStateHash?: string | null } | undefined,
    opStreamVersion: number
  ) => {
    fake.gate(opStreamVersion);
    if (baseVersion !== fake.version) throw new realApi.ApiError(409, { error: "version_conflict", version: fake.version });
    fake.version += 1;
    fake.stateHash = lineage?.nextStateHash ?? fake.stateHash;
    fake.lastOpId = opId;
    fake.ops.push({
      version: fake.version,
      opId,
      payloadCiphertext: Buffer.from(payload).toString("base64"),
      createdAt: new Date().toISOString(),
      declared: opStreamVersion,
    });
    return { version: fake.version, snapshotVersion: fake.snapshotVersion, stateHash: fake.stateHash, lastOpId: opId };
  },
  putLibraryDb: async (...args: unknown[]) => {
    const [, expectedVersion, manifestBase64, snapshotId, , , , stateHash, lastOpId] = args as [
      string,
      number,
      string,
      string,
      number,
      string | null,
      boolean,
      string | null,
      string | null,
    ];
    const opStreamVersion = Number(args[12] ?? 3);
    fake.gate(opStreamVersion);
    if (expectedVersion !== fake.version) throw new realApi.ApiError(409, { error: "version_conflict", version: fake.version });
    fake.version += 1;
    fake.snapshotVersion = fake.version;
    fake.exists = true;
    fake.snapshotId = snapshotId;
    fake.homePart = (args[14] as HomePartUpload | undefined) ?? null;
    fake.manifestKey = `library/manifests/${snapshotId}`;
    fake.objects.set(fake.manifestKey, new TextEncoder().encode(manifestBase64));
    fake.stateHash = stateHash ?? fake.stateHash ?? `snap-${snapshotId}`;
    fake.lastOpId = lastOpId ?? fake.lastOpId;
    return { version: fake.version, stateHash: fake.stateHash, lastOpId: fake.lastOpId, snapshotVersion: fake.version };
  },
  uploadStorageObjectViaTunnel: async (_token: string, objectKey: string, payload: Uint8Array) => {
    if (fake.chunkUploadsLeft <= 0) throw new realApi.ApiError(503, { error: "storage_unavailable" });
    fake.chunkUploadsLeft -= 1;
    fake.objects.set(objectKey, Uint8Array.from(payload));
    return { ok: true };
  },
  downloadStorageObjectViaTunnel: async (_token: string, objectKey: string) => {
    const bytes = fake.objects.get(objectKey);
    if (!bytes) throw new realApi.ApiError(404, { error: "not_found" });
    return bytes;
  },
  listStorageObjects: async () => ({ keys: [...fake.objects.keys()] }),
  deleteStorageObjects: async (_token: string, keys: string[]) => {
    for (const key of keys) fake.objects.delete(key);
    return { deleted: keys.length };
  },
}));

// Imported after mock.module so LibraryDb binds the fake API (same as the other LibraryDb integration tests).
const { LibraryDb } = await import("../src/libraryDb");
const { openSqliteDb } = await import("../src/libraryDb");
const { readFirstLibraryHomeLists, readLibraryHomeLists } = await import("../src/homePartReader");
type Db = typeof LibraryDb.prototype;
const defaultProgressOpsFlushDelayMs = LibraryDb.progressOpsFlushDelayMs;

const TOKEN = "token-home-part";
const KEY = randomBytes(32).toString("base64");
const roots: string[] = [];
const useFreshRoot = () => {
  const root = mkdtempSync(join(tmpdir(), "sf-home-part-"));
  roots.push(root);
  process.env.SF_USER_DATA_PATH = root;
  return root;
};

beforeEach(() => {
  fake.reset();
  useFreshRoot();
  LibraryDb.progressOpsFlushDelayMs = 0;
});

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  delete process.env.SF_USER_DATA_PATH;
  LibraryDb.progressOpsFlushDelayMs = defaultProgressOpsFlushDelayMs;
});

const catalogTitle = (id: number, type: "movie" | "tv", title: string, episodes = 0) => ({
  id,
  type,
  title,
  originalTitle: null,
  originalLanguage: "en",
  overview: `Synopsis of ${title}`,
  year: "2026",
  rating: null,
  posterPath: null,
  backdropPath: null,
  genres: [],
  cast: [],
  trailers: [],
  totalEpisodes: episodes || null,
  seasons: episodes ? [{ seasonNumber: 1, name: "Season 1", overview: null, posterPath: null, airDate: null, episodeCount: episodes }] : [],
  episodes: Array.from({ length: episodes }, (_, index) => ({
    seasonNumber: 1,
    episodeNumber: index + 1,
    name: `Episode ${index + 1}`,
    overview: null,
    stillPath: null,
    airDate: null,
  })),
});

// Real LibraryDb flushes ops on real debounce timers; each poll waits on an explicit condition (same as remote-sync-prepare-apply.test.ts).
const waitFor = async (label: string, predicate: () => boolean, timeoutMs = 10_000) => {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error(`waitFor timeout: ${label}`);
    await Bun.sleep(10);
  }
};


type Internals = {
  pendingOps: unknown[];
  opsFlushInFlight: boolean;
  uploadSnapshot(meta: LibraryMeta): Promise<void>;
  listPlaylistItemsMap(): LibraryHomeLists["playlistItems"];
  listSettingsMap(): LibraryHomeLists["settings"];
};
const internals = (db: Db) => db as unknown as Internals;
const sent = (db: Db) =>
  waitFor("changes sent", () => internals(db).pendingOps.length === 0 && !internals(db).opsFlushInFlight);

/** A library with two titles, one of them playable, saved whole once everything reached the server. */
const savedLibrary = async () => {
  const db = await LibraryDb.open(TOKEN, KEY);
  db.setSyncEnabled(true);
  const movieId = await db.addMediaFromCatalog(catalogTitle(71_001, "movie", "Home Part Movie"));
  const showId = await db.addMediaFromCatalog(catalogTitle(71_002, "tv", "Home Part Show", 2));
  const file = await db.linkFileToMedia(movieId, "/videos/movie.mkv");
  await db.addMediaFormat(
    movieId,
    file,
    "1080p",
    "h264",
    10,
    Array.from({ length: 2000 }, (_, index) => ({ key: `media/${randomUUID()}`, sizeBytes: 1000 + index, startSeconds: index * 4 })),
    4000,
    { initKey: `media/${randomUUID()}`, initSize: 100, durationSeconds: 8000, totalSize: 6200, isSource: true }
  );
  await sent(db);
  await internals(db).uploadSnapshot(fake.meta());
  log("saved", { version: fake.version, snapshotVersion: fake.snapshotVersion, part: fake.homePart?.chunkRefs.length ?? null });
  return { db, movieId, showId };
};

const chunkBytes = (refs: ReadonlyArray<string>) =>
  new Uint8Array(Buffer.concat(refs.map((ref) => fake.objects.get(ref.startsWith("library/") ? ref : `library/chunks/${ref}`)!)));

/** The stored part, opened the way a reader does: its rows per table. */
const storedPart = async () => {
  if (!fake.homePart || !fake.snapshotId) throw new Error("no part stored");
  const manifest = parseHomePartManifest(
    await decryptBytesToBytes(KEY, new Uint8Array(Buffer.from(fake.homePart.manifest, "base64"))),
    fake.snapshotId
  );
  return decryptLibraryPayload(KEY, chunkBytes(manifest.chunks.map((chunk) => chunk.hash)));
};
const countRows = (bytes: Uint8Array, tables: string[]) => {
  const db = openDatabaseImage(bytes);
  try {
    return Object.fromEntries(
      tables.map((table) => [table, (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n])
    );
  } finally {
    db.close();
  }
};

/** What Home reads from the open library; a part has no synopses (LIB-FMT-15), so neither side is compared on them. */
const listsOf = (db: Db) => ({
  media: withoutSynopsis(db.listMedia()),
  playlists: db.listPlaylists(),
  playlistItems: internals(db).listPlaylistItemsMap(),
  settings: internals(db).listSettingsMap(),
});
const withoutSynopsis = <T extends { overview: string | null }>(rows: T[]) => rows.map((row) => ({ ...row, overview: null }));

describe("the Home part on the desktop runtime", () => {
  it("a full save carries a part with the Home rows and none of the playback rows", async () => {
    const { db } = await savedLibrary();
    const part = await storedPart();
    const kept = countRows(part, ["media_items", "media_files", "media_episodes", "playlists"]);
    const heavy = countRows(part, ["media_formats", "media_chunk_lists", "media_file_playback", "people", "ingest_jobs"]);
    log("rows", { kept, heavy, partBytes: part.length });
    expect(kept).toMatchObject({ media_items: 2, media_files: 1, media_episodes: 2 });
    expect(Object.values(heavy)).toEqual([0, 0, 0, 0, 0]);
    db.close();
  }, 60_000);

  it("a part that cannot be uploaded leaves the save whole and the version without a part", async () => {
    const { db } = await savedLibrary();
    const before = fake.snapshotVersion;
    const wholeId = fake.snapshotId;
    db.setSetting("theme", "dark");
    await sent(db);
    // The whole of this small library is one chunk; the part's chunk is the next upload.
    fake.chunkUploadsLeft = 1;
    await internals(db).uploadSnapshot(fake.meta());
    log("saved without a part", { before, snapshotVersion: fake.snapshotVersion, part: fake.homePart });
    expect(fake.snapshotVersion).toBeGreaterThan(before);
    expect(fake.snapshotId).not.toBe(wholeId);
    expect(fake.homePart).toBeNull();
    expect(await readLibraryHomeLists(TOKEN, KEY)).toBeNull();
    db.close();
  }, 60_000);

  it("a new computer reads the library's own lists from the part, later changes included, and keeps no file", async () => {
    const { db, showId } = await savedLibrary();
    const atSave = await readLibraryHomeLists(TOKEN, KEY);
    expect(atSave && { ...atSave, media: withoutSynopsis(atSave.media) }).toEqual({ ...listsOf(db), version: fake.version });

    await db.createPlaylist("Later playlist");
    await db.setProgress(showId, 40);
    await db.addMediaFromCatalog(catalogTitle(71_003, "movie", "Added Later"));
    await sent(db);
    expect(fake.version).toBeGreaterThan(fake.snapshotVersion);
    const root = useFreshRoot();
    const lists = await readLibraryHomeLists(TOKEN, KEY);
    log("read", { titles: lists?.media.map((row) => row.title), version: lists?.version, files: readdirSync(root) });
    expect(lists?.media.map((row) => row.title)).toContain("Added Later");
    expect(lists && { ...lists, media: withoutSynopsis(lists.media) }).toEqual({ ...listsOf(db), version: fake.version });
    expect(readdirSync(root)).toEqual([]);
    db.close();
  }, 60_000);

  it("reads each profile's own Home, and nothing once this computer has the library", async () => {
    const { db, movieId } = await savedLibrary();
    await db.setProgress(movieId, 40);
    await sent(db);
    useFreshRoot();
    const account = { userId: "user-home-part" };
    const read = (profile: { id: string; isMain: boolean }) =>
      readFirstLibraryHomeLists({ token: TOKEN, keyBase64: KEY, account, profile });
    const progressIn = (lists: LibraryHomeLists | null) => lists?.media.find((row) => row.id === movieId)?.progressPct ?? 0;
    const main = await read({ id: "main", isMain: true });
    const kid = await read({ id: "kid", isMain: false });
    log("profiles", { main: progressIn(main), kid: progressIn(kid), titles: [main?.media.length, kid?.media.length] });
    expect([main?.media.length, kid?.media.length]).toEqual([2, 2]);
    expect([progressIn(main), progressIn(kid)]).toEqual([40, 0]);

    const dir = accountLibraryDir(libraryOwnerFor(account));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "library.core.sqlite"), "");
    expect(await read({ id: "main", isMain: true })).toBeNull();
    db.close();
  }, 60_000);

  it("answers nothing when the changes after the part are gone", async () => {
    const { db } = await savedLibrary();
    fake.opsGone = true;
    expect(await readLibraryHomeLists(TOKEN, KEY)).toBeNull();
    db.close();
  }, 60_000);

  it("refuses a part of another saved version", async () => {
    const { db } = await savedLibrary();
    fake.snapshotId = randomUUID();
    await expect(readLibraryHomeLists(TOKEN, KEY)).rejects.toThrow("HOME_PART_OTHER_VERSION");
    db.close();
  }, 60_000);

  it("never seals or opens a part as the library", async () => {
    const { db } = await savedLibrary();
    const part = await storedPart();
    await expect(encryptSnapshotBytes(KEY, part)).rejects.toThrow("LIBRARY_HOME_PART");
    await expect((async () => openSqliteDb(part))()).rejects.toThrow("LIBRARY_HOME_PART");
    // Built again from itself it stays a part: the marker survives every rewrite.
    await expect(encryptSnapshotBytes(KEY, buildHomePartBytes(part))).rejects.toThrow("LIBRARY_HOME_PART");
    db.close();
  }, 60_000);
});

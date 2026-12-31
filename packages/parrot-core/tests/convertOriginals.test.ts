/**
 * @test-id PARROT-CORE-CONVERT-ORIGINALS-001
 * @level unit (real SQLite library, real fixture song, fake storage, seal, publish and device memory)
 * @why PAR-FMT-01: a library stored whole before split originals were on is converted on the device that opens it. The
 *   converted file must play the very same frames, the original's chunks must stay until the new row is published and
 *   nothing reads them, a pass stopped anywhere must carry on without leaving objects behind, and a library another
 *   device changed meanwhile must never lose what that device stored.
 * @req PAR-FMT-01[parrot]
 */
import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  buildParrotOpStatements,
  createParrotOp,
  parrotLibraryMigrationStatements,
  type ParrotLibraryOp,
} from "@space/parrot-library-db-definition";
import { UPLOAD_RECHECK_AFTER_MS } from "@space/shared/storageLeftovers";
import { buildMediaObjectKey } from "@space/shared/storagePlacement";
import { createParrotChunkReads } from "../src/chunkReads";
import {
  PARROT_MOVE_SPARE_BYTES,
  parrotMoveSwitch,
  parrotSplitPlaysTheSame,
  runParrotOriginalConversion,
  type ParrotOriginalConversionArgs,
  type ParrotOriginalConversionMemory,
} from "../src/convertOriginals";
import { parrotLibraryStatementsForOps } from "../src/librarySchema";
import type { ParrotOriginalTags } from "../src/splitOriginal";
import type { ParrotLibraryQuery } from "../src/manage";

const T = "[PARROT-CORE-CONVERT-ORIGINALS]";
const phase = (name: string) => console.info(`${T} phase: ${name}`);
const meta = { id: "seed", createdAt: "2026-12-18T00:00:00.000Z" };
const PLACEMENT = "plc-test-01";
const NOW = 1_766_016_000_000;
const PNG = new Uint8Array([
  0x89,
  0x50,
  0x4e,
  0x47,
  0x0d,
  0x0a,
  0x1a,
  0x0a,
  ...Array.from({ length: 300 }, (_, i) => i & 0xff),
]);

const latin1 = (text: string) => new Uint8Array([...text].map((c) => c.charCodeAt(0)));
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};
const frame = (id: string, body: Uint8Array) => {
  const head = concat(latin1(id), new Uint8Array(6));
  new DataView(head.buffer).setUint32(4, body.length);
  return concat(head, body);
};
/** An ID3v2.3 tag with a title and a PNG front cover, put before the fixture's own ID3v2.4 tag. */
const id3 = () => {
  const body = concat(
    frame("TIT2", concat(new Uint8Array([0]), latin1("Calm Song"))),
    frame("APIC", concat(new Uint8Array([0]), latin1("image/png\0"), new Uint8Array([3]), latin1("\0"), PNG))
  );
  const size = body.length;
  return concat(
    latin1("ID3"),
    new Uint8Array([3, 0, 0, (size >> 21) & 0x7f, (size >> 14) & 0x7f, (size >> 7) & 0x7f, size & 0x7f]),
    body
  );
};
const SONG = concat(id3(), new Uint8Array(readFileSync(path.join(import.meta.dir, "fixtures/stream/tone.mp3"))));

const apply = (db: Database, ops: readonly ParrotLibraryOp[]) =>
  db.transaction(() => {
    for (const op of ops)
      for (const statements of Object.values(buildParrotOpStatements(op)))
        for (const { sql, params } of statements ?? []) db.prepare(sql).run(...(params as never[]));
  })();

const queryOf =
  (db: Database): ParrotLibraryQuery =>
  <Row>(sql: string, params: readonly (string | number | null)[] = []) =>
    db.prepare(sql).all(...(params as never[])) as Row[];

const version = (db: Database) =>
  db.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version ?? 0;
const keysOf = (db: Database, sql: string) =>
  db
    .query<{ k: string }, []>(sql)
    .all()
    .map((row) => row.k);

const oldKey = (fileId: string, idx: number, placement = PLACEMENT) =>
  buildMediaObjectKey(placement, `${fileId}/chunk-${String(idx).padStart(5, "0")}`);

const seal = (plain: Uint8Array) => concat(new Uint8Array([0xee]), plain);
const open = (sealed: Uint8Array) => {
  if (sealed[0] !== 0xee) throw new Error("not sealed");
  return sealed.slice(1);
};

/** A schema 10 library holding one song stored whole in two chunks, its storage, and the pass's arguments. */
const world = (
  song: Uint8Array = SONG,
  album: { cover?: string } = {},
  format = { codec: "mp3", container: "mp3", mime: "audio/mpeg" },
  placement = PLACEMENT
) => {
  const db = new Database(":memory:");
  db.transaction(() => {
    for (const sql of parrotLibraryMigrationStatements(0)) db.run(sql);
  })();
  const store = new Map<string, Uint8Array>();
  const cut = 8000;
  const parts = [song.subarray(0, cut), song.subarray(cut)];
  parts.forEach((part, idx) => store.set(oldKey("tf-1", idx, placement), seal(part)));
  if (album.cover) store.set(album.cover, new Uint8Array([1]));
  apply(db, [
    createParrotOp(
      "artist.upsert",
      {
        id: "ar-1",
        musicId: null,
        name: "Linnet Park",
        sortName: "Linnet Park",
      },
      meta
    ),
    createParrotOp(
      "album.upsert",
      {
        id: "al-1",
        title: "Quiet Room",
        albumArtistId: "ar-1",
        year: 2020,
        kind: "studio",
        musicId: null,
        musicEditionId: null,
        coverObjectKey: album.cover ?? null,
        coverThumbObjectKey: null,
        createdAt: 1,
      },
      meta
    ),
    createParrotOp(
      "track.upsert",
      {
        id: "tr-1",
        albumId: "al-1",
        disc: 1,
        number: 1,
        title: "Calm Song",
        artistId: "ar-1",
        durationMs: 1000,
        musicId: null,
      },
      meta
    ),
    createParrotOp(
      "track_file.upsert",
      {
        file: {
          id: "tf-1",
          trackId: "tr-1",
          ...format,
          lossless: false,
          bitrateKbps: 64,
          sampleRate: 44100,
          sizeBytes: song.length,
          lightCopy: false,
          createdAt: 1,
        },
        chunks: parts.map((part, idx) => ({
          idx,
          objectKey: oldKey("tf-1", idx, placement),
          plainOffset: idx * cut,
          plainSize: part.length,
        })),
      },
      meta
    ),
  ]);
  let clock = NOW;
  let ids = 0;
  let memory: ParrotOriginalConversionMemory | null = null;
  const downloads: string[] = [];
  const covers: Uint8Array[] = [];
  const reads = createParrotChunkReads();
  const lines: string[] = [];
  const args = (over: Partial<ParrotOriginalConversionArgs> = {}): ParrotOriginalConversionArgs => ({
    query: () => queryOf(db),
    download: async (key) => {
      downloads.push(key);
      const sealed = store.get(key);
      if (!sealed) throw new Error(`no object ${key}`);
      return sealed;
    },
    open,
    seal,
    upload: async (raw, sealed, { placementId }) => {
      const key = buildMediaObjectKey(placementId, raw);
      store.set(key, sealed);
      return key;
    },
    deleteObjects: async (keys) => {
      for (const key of keys) store.delete(key);
    },
    reads,
    whenFree: async () => {},
    publish: async (rebase) => {
      const ops = await rebase(queryOf(db));
      db.transaction(() => {
        for (const sql of parrotLibraryStatementsForOps(version(db), ops)) db.run(sql);
      })();
      apply(db, ops);
    },
    storeCover: async (picture) => {
      covers.push(picture.bytes);
      const coverObjectKey = buildMediaObjectKey(PLACEMENT, `covers/c-${covers.length}`);
      store.set(coverObjectKey, picture.bytes);
      return { coverObjectKey, coverThumbObjectKey: null };
    },
    memory: {
      read: () => memory,
      write: (next) => void (memory = structuredClone(next)),
    },
    newId: () => `id${++ids}`,
    now: () => clock,
    sleep: async (ms) => void (clock += ms),
    log: (line) => {
      lines.push(line);
      console.info(T, line);
    },
    ...over,
  });
  const chunks = () =>
    db
      .query<{ objectKey: string }, []>(
        "SELECT object_key AS objectKey FROM track_file_chunks WHERE track_file_id = 'tf-1' ORDER BY idx"
      )
      .all();
  const row = () =>
    db
      .query<
        {
          size_bytes: number;
          header_bytes: number | null;
          source_size_bytes: number | null;
          tags_object_key: string | null;
        },
        []
      >("SELECT * FROM track_files WHERE id = 'tf-1'")
      .get();
  /** Every stored object the library names, and none it does not (besides `allowed`). */
  const orphans = (allowed: string[] = []) => {
    const named = new Set([
      ...keysOf(db, "SELECT object_key AS k FROM track_file_chunks"),
      ...keysOf(db, "SELECT cover_object_key AS k FROM albums WHERE cover_object_key IS NOT NULL"),
      ...(version(db) >= 11
        ? keysOf(db, "SELECT tags_object_key AS k FROM track_files WHERE tags_object_key IS NOT NULL")
        : []),
    ]);
    return [...store.keys()].filter((key) => !named.has(key) && !allowed.includes(key));
  };
  return {
    db,
    store,
    downloads,
    covers,
    reads,
    lines,
    args,
    chunks,
    row,
    orphans,
    memory: () => memory,
    tick: (ms: number) => void (clock += ms),
  };
};

describe("runParrotOriginalConversion", () => {
  it("@req PAR-FMT-01 converts a song stored whole: same frames, tags aside, the picture as the album's cover, old chunks gone after the grace", async () => {
    const w = world();
    phase("pass");
    const report = await runParrotOriginalConversion(w.args());
    console.info(T, "report", report, "schema", version(w.db), "row", w.row(), "chunks", w.chunks());
    expect(report).toEqual({
      candidates: 1,
      converted: 1,
      skipped: 0,
      failed: 0,
      removed: 2,
      stopped: false,
    });
    expect(version(w.db)).toBe(11);
    const row = w.row()!;
    expect(row.source_size_bytes).toBe(SONG.length);
    expect(row.size_bytes).toBeLessThan(SONG.length);
    expect(row.tags_object_key).toBeString();

    phase("the published pieces play as the original did");
    const pieces = w.chunks().map(({ objectKey }) => open(w.store.get(objectKey)!));
    expect(pieces.reduce((sum, piece) => sum + piece.length, 0)).toBe(row.size_bytes);
    // MP3 frames need no header: the file's sound starts the first piece.
    expect(row.header_bytes).toBe(0);
    expect(await parrotSplitPlaysTheSame([SONG], pieces, "mp3", "mp3")).toBeNull();
    const tags = JSON.parse(new TextDecoder().decode(open(w.store.get(row.tags_object_key!)!))) as ParrotOriginalTags;
    const frames = tags.groups
      .flatMap((group) => ("frames" in group ? group.frames : []))
      .map((frame) => Buffer.from(frame, "base64").toString("latin1"));
    expect(frames.join("\n")).toContain("Calm Song");
    expect(Buffer.from(concat(...pieces)).indexOf(PNG)).toBe(-1);

    phase("cover and cleanup");
    expect(w.covers).toEqual([PNG]);
    const [album] = keysOf(w.db, "SELECT cover_object_key AS k FROM albums WHERE id = 'al-1'");
    expect(w.store.get(album!)).toEqual(PNG);
    expect(w.store.has(oldKey("tf-1", 0)) || w.store.has(oldKey("tf-1", 1))).toBe(false);
    expect(w.orphans()).toEqual([]);
    expect(w.memory()).toEqual({ pending: {}, skipped: {} });

    phase("a second pass has nothing to do");
    w.downloads.length = 0;
    expect(await runParrotOriginalConversion(w.args())).toMatchObject({
      candidates: 0,
      converted: 0,
    });
    expect(w.downloads).toEqual([]);
  });

  for (const [name, format] of [
    ["tone.m4a", { codec: "aac", container: "mp4", mime: "audio/mp4" }],
    ["tone.flac", { codec: "flac", container: "flac", mime: "audio/flac" }],
    ["tone.ogg", { codec: "vorbis", container: "ogg", mime: "audio/ogg" }],
  ] as const) {
    it(`@req PAR-FMT-01 ${name}: the header piece and the sound pieces play as the file did`, async () => {
      const song = new Uint8Array(readFileSync(path.join(import.meta.dir, "fixtures/stream", name)));
      const w = world(song, {}, format);
      const report = await runParrotOriginalConversion(w.args());
      const row = w.row()!;
      console.info(T, name, report, row);
      expect(report).toMatchObject({ converted: 1, removed: 2 });
      const pieces = w.chunks().map(({ objectKey }) => open(w.store.get(objectKey)!));
      expect(row.header_bytes).toBe(pieces[0]!.length);
      expect(await parrotSplitPlaysTheSame([song], pieces, format.container, format.codec)).toBeNull();
      expect(w.orphans()).toEqual([]);
    });
  }

  it("@req PAR-FMT-01 keeps the old chunks while this device still reads them, and removes them in a later pass", async () => {
    const w = world();
    const release = w.reads.hold([oldKey("tf-1", 0)]);
    const report = await runParrotOriginalConversion(w.args({ readsTimeoutMs: 1 }));
    console.info(T, "held", report, w.memory());
    expect(report).toMatchObject({ converted: 1, removed: 0, stopped: false });
    expect(w.store.has(oldKey("tf-1", 0))).toBe(true);
    expect(w.memory()!.pending["tf-1"]!.publishedAt).toBe(NOW);
    release();
    const later = await runParrotOriginalConversion(w.args());
    console.info(T, "released", later);
    expect(later).toMatchObject({ candidates: 0, converted: 0, removed: 2 });
    expect(w.orphans()).toEqual([]);
    expect(w.memory()!.pending).toEqual({});
  });

  it("@req PAR-FMT-01 a pass stopped mid-upload carries on with the same keys and leaves nothing behind", async () => {
    const w = world();
    const stop = new AbortController();
    let uploads = 0;
    const first = w.args({ signal: stop.signal });
    const upload = first.upload;
    phase("stopped after the first piece");
    const report = await runParrotOriginalConversion({
      ...first,
      upload: async (raw, sealed, options) => {
        if (++uploads === 2) stop.abort();
        return upload(raw, sealed, options);
      },
    });
    const pending = w.memory()!.pending["tf-1"]!;
    console.info(T, "stopped", report, pending);
    expect(report.stopped).toBe(true);
    expect(version(w.db)).toBe(10);
    expect(pending.publishedAt).toBeNull();
    const firstKeys = [...pending.newKeys];
    expect(firstKeys.length).toBeGreaterThanOrEqual(1);

    phase("the next pass reuses the attempt");
    const again = await runParrotOriginalConversion(w.args());
    console.info(T, "again", again, w.chunks());
    expect(again).toMatchObject({ converted: 1, removed: 2, stopped: false });
    const published = w.chunks().map((c) => c.objectKey);
    for (const key of firstKeys) expect([...published, w.row()!.tags_object_key]).toContain(key);
    expect(w.orphans()).toEqual([]);
  });

  it("@req PRIV-SRV-06 a pass an earlier version left half done starts afresh, and its old-named pieces go", async () => {
    const w = world();
    const oldNamed = [0, 1].map((idx) => buildMediaObjectKey(PLACEMENT, `tf-1/split-before-0000${idx}`));
    for (const key of oldNamed) w.store.set(key, seal(new Uint8Array([1])));
    let memory: ParrotOriginalConversionMemory | null = {
      pending: {
        "tf-1": {
          attempt: "before",
          oldKeys: [oldKey("tf-1", 0), oldKey("tf-1", 1)],
          newKeys: oldNamed,
          albumId: null,
          publishedAt: null,
        },
      },
      skipped: {},
    };
    const report = await runParrotOriginalConversion(
      w.args({ memory: { read: () => memory, write: (next) => void (memory = structuredClone(next)) } })
    );
    console.info(T, "after", { report, stored: [...w.store.keys()] });
    expect(report).toMatchObject({ converted: 1, failed: 0 });
    expect(oldNamed.filter((key) => w.store.has(key))).toEqual([]);
    expect(w.orphans()).toEqual([]);
    expect(memory?.pending).toEqual({});
  });

  it("@req PAR-FMT-01 a song another device stored again meanwhile keeps that device's chunks; only this device's pieces go", async () => {
    const w = world();
    const other = buildMediaObjectKey(PLACEMENT, "tf-1/chunk-other");
    const args = w.args();
    const report = await runParrotOriginalConversion({
      ...args,
      publish: async (rebase) => {
        // The other device's save lands first: the file now names a chunk of its own.
        w.store.set(other, seal(SONG));
        apply(w.db, [
          createParrotOp(
            "track_file.upsert",
            {
              file: {
                id: "tf-1",
                trackId: "tr-1",
                codec: "mp3",
                container: "mp3",
                mime: "audio/mpeg",
                lossless: false,
                bitrateKbps: 64,
                sampleRate: 44100,
                sizeBytes: SONG.length,
                lightCopy: false,
                createdAt: 1,
              },
              chunks: [
                {
                  idx: 0,
                  objectKey: other,
                  plainOffset: 0,
                  plainSize: SONG.length,
                },
              ],
            },
            meta
          ),
        ]);
        return args.publish(rebase);
      },
    });
    console.info(T, "lost race", report, w.chunks(), [...w.store.keys()]);
    expect(report).toMatchObject({ converted: 0, removed: 0 });
    expect(version(w.db)).toBe(10);
    expect(w.chunks()).toEqual([{ objectKey: other }]);
    expect(w.store.has(other)).toBe(true);
    // The pass's own pieces are gone; the first device's old chunks are not this pass's to remove.
    expect(w.orphans([oldKey("tf-1", 0), oldKey("tf-1", 1)])).toEqual([]);
    expect(w.memory()!.pending).toEqual({});
  });

  it("@req PAR-FMT-01 a file that cannot be cut stays whole, remembered, and is not downloaded again", async () => {
    const junk = new Uint8Array(20_000).fill(7);
    const w = world(junk);
    const report = await runParrotOriginalConversion(w.args());
    console.info(T, "junk", report, w.memory());
    expect(report).toMatchObject({ candidates: 1, converted: 0, skipped: 1 });
    expect(w.memory()!.skipped["tf-1"]).toBeString();
    expect(w.store.has(oldKey("tf-1", 0)) && w.store.has(oldKey("tf-1", 1))).toBe(true);
    expect(w.orphans()).toEqual([]);
    w.downloads.length = 0;
    expect(await runParrotOriginalConversion(w.args())).toMatchObject({
      candidates: 0,
    });
    expect(w.downloads).toEqual([]);
  });

  it("@req PAR-FMT-01 a publish that fails keeps everything; the next pass publishes with the same pieces", async () => {
    const w = world();
    const report = await runParrotOriginalConversion(
      w.args({
        publish: async () => {
          throw new Error("offline");
        },
      })
    );
    const pending = w.memory()!.pending["tf-1"]!;
    console.info(T, "offline", report, pending);
    expect(report).toMatchObject({ converted: 0, failed: 1, removed: 0 });
    expect(w.store.has(oldKey("tf-1", 0))).toBe(true);
    for (const key of pending.newKeys) expect(w.store.has(key)).toBe(true);
    const again = await runParrotOriginalConversion(w.args());
    console.info(T, "online", again);
    expect(again).toMatchObject({ converted: 1, removed: 2 });
    for (const key of pending.newKeys) expect(w.store.has(key)).toBe(true);
    expect(w.covers).toHaveLength(1);
    expect(w.orphans()).toEqual([]);
  });

  // @req STOR-PLACE-06[parrot]
  it("a cover stored days ago by a pass cut short is stored again, since another device may have cleaned it away", async () => {
    const w = world();
    const day = 24 * 60 * 60 * 1000;
    const failing = w.args({
      publish: async () => {
        throw new Error("offline");
      },
    });
    await runParrotOriginalConversion(failing);
    const [staleCover] = w.memory()!.pending["tf-1"]!.coverKeys!;
    console.info(T, "cut short", w.memory());
    expect(w.covers).toHaveLength(1);

    phase("another device cleans the unused cover, then this one resumes 8 days later");
    w.store.delete(staleCover!);
    let later = NOW + 8 * day;
    const report = await runParrotOriginalConversion(
      w.args({ now: () => later, sleep: async (ms) => void (later += ms) })
    );
    const [cover] = keysOf(w.db, "SELECT cover_object_key AS k FROM albums WHERE id = 'al-1'");
    console.info(T, "resumed", { report, staleCover, cover });
    expect(report.converted).toBe(1);
    expect(w.covers).toHaveLength(2);
    expect(cover).not.toBe(staleCover);
    expect(w.store.has(cover!)).toBe(true);
  });

  it("@req PAR-FMT-01 a picture that would be its album's only cover is never dropped: no cover copies, or a failed one, keep the file whole", async () => {
    phase("a device that stores no covers leaves the file whole for one that does");
    const web = world();
    const report = await runParrotOriginalConversion(web.args({ storeCover: undefined }));
    console.info(T, "no storeCover", report, web.memory());
    expect(report).toMatchObject({ candidates: 1, converted: 0, skipped: 1 });
    expect(web.chunks().map((chunk) => chunk.objectKey)).toEqual([oldKey("tf-1", 0), oldKey("tf-1", 1)]);
    expect(web.store.has(oldKey("tf-1", 0)) && web.store.has(oldKey("tf-1", 1))).toBe(true);
    expect(web.orphans()).toEqual([]);
    // Skipped is this device's own memory: a desktop, with its own, converts the file and stores the cover.
    let desktop: ParrotOriginalConversionMemory | null = null;
    const memory = { read: () => desktop, write: (next: ParrotOriginalConversionMemory) => void (desktop = next) };
    expect(await runParrotOriginalConversion(web.args({ memory }))).toMatchObject({ converted: 1 });
    expect(web.covers).toEqual([PNG]);

    phase("a cover copy that fails to store fails the file; the next pass publishes it with its cover");
    const w = world();
    const failed = await runParrotOriginalConversion(
      w.args({
        storeCover: async () => {
          throw new Error("offline");
        },
      })
    );
    console.info(T, "storeCover failed", failed);
    expect(failed).toMatchObject({ converted: 0, failed: 1 });
    expect(w.chunks().map((chunk) => chunk.objectKey)).toEqual([oldKey("tf-1", 0), oldKey("tf-1", 1)]);
    expect(w.store.has(oldKey("tf-1", 0))).toBe(true);
    expect(await runParrotOriginalConversion(w.args())).toMatchObject({ converted: 1 });
    expect(keysOf(w.db, "SELECT cover_object_key AS k FROM albums WHERE id = 'al-1'")).toHaveLength(1);
    expect(w.orphans()).toEqual([]);
  });

  it("@req PAR-FMT-01 an album with a cover keeps it; a file larger than the device converts stays untouched", async () => {
    const cover = buildMediaObjectKey(PLACEMENT, "covers/mine");
    const w = world(SONG, { cover });
    expect(await runParrotOriginalConversion(w.args())).toMatchObject({
      converted: 1,
    });
    expect(w.covers).toEqual([]);
    expect(keysOf(w.db, "SELECT cover_object_key AS k FROM albums")).toEqual([cover]);
    expect(w.orphans()).toEqual([]);

    const small = world();
    const report = await runParrotOriginalConversion(small.args({ maxBytes: 1000 }));
    console.info(T, "too large", report);
    expect(report).toMatchObject({ candidates: 1, converted: 0, skipped: 0 });
    expect(small.downloads).toEqual([]);
    expect(small.memory()).toBeNull();
  });
});

const OLD_PLACEMENT = `parrot-${"a1".repeat(16)}`;
const OLD_SPLIT_PLACEMENT = `parrot-${"b2".repeat(16)}`;
const OLD_LIGHT_PLACEMENT = `parrot-${"c3".repeat(16)}`;
const bytes = (length: number, seed: number) => Uint8Array.from({ length }, (_, i) => (i * 31 + seed) & 0xff);

/**
 * A library stored before PRIV-SRV-06: tf-1 whole, its light copy tf-1l, and tf-2 already split with its tags apart,
 * all on placements made from the file's hash. `split: false` below: this library is moved, not cut.
 */
const oldNames = () => {
  const w = world(SONG, { cover: "media/3f0c9f5e-0000-4000-8000-000000000001/cover" }, undefined, OLD_PLACEMENT);
  const put = (id: string, placement: string, lightCopy: boolean, pieces: Uint8Array[], tags: Uint8Array | null) => {
    const tagsObjectKey = tags ? buildMediaObjectKey(placement, `${id}/tags`) : null;
    if (tags) w.store.set(tagsObjectKey!, seal(tags));
    let offset = 0;
    const chunks = pieces.map((piece, idx) => {
      w.store.set(oldKey(id, idx, placement), seal(piece));
      const chunk = { idx, objectKey: oldKey(id, idx, placement), plainOffset: offset, plainSize: piece.length };
      offset += piece.length;
      return chunk;
    });
    const ops = [
      createParrotOp(
        "track_file.upsert",
        {
          file: {
            id,
            trackId: "tr-1",
            codec: "opus",
            container: "ogg",
            mime: "audio/ogg",
            lossless: false,
            bitrateKbps: 64,
            sampleRate: 48000,
            sizeBytes: offset,
            lightCopy,
            createdAt: 2,
            ...(tags ? { headerBytes: pieces[0]!.length, sourceSizeBytes: offset + 500, tagsObjectKey } : {}),
          },
          chunks,
        },
        meta
      ),
    ];
    for (const sql of parrotLibraryStatementsForOps(version(w.db), ops)) w.db.run(sql);
    apply(w.db, ops);
  };
  put("tf-1l", OLD_LIGHT_PLACEMENT, true, [bytes(900, 1), bytes(400, 2)], null);
  put("tf-2", OLD_SPLIT_PLACEMENT, false, [bytes(60, 3), bytes(5000, 4), bytes(3000, 5)], bytes(200, 6));

  /** What each song plays, its cut and its tags, read through the library's own names: what must never change. */
  const songs = () =>
    Object.fromEntries(
      w.db
        .query<{ id: string; tags_object_key: string | null }, []>("SELECT * FROM track_files ORDER BY id")
        .all()
        .map(({ id, tags_object_key, ...rest }) => {
          const chunks = w.db
            .query<{ k: string; o: number; s: number }, [string]>(
              "SELECT object_key AS k, plain_offset AS o, plain_size AS s FROM track_file_chunks WHERE track_file_id = ? ORDER BY idx"
            )
            .all(id);
          const read = (key: string) => {
            const sealed = w.store.get(key);
            if (!sealed) throw new Error(`${id} does not play: ${key} is gone`);
            return Buffer.from(open(sealed)).toString("base64");
          };
          return [
            id,
            { rest, cut: chunks.map(({ o, s }) => [o, s]), plays: chunks.map(({ k }) => read(k)), tags: tags_object_key && read(tags_object_key) },
          ];
        })
    );
  const args = (over: Partial<ParrotOriginalConversionArgs> = {}) =>
    w.args({ split: false, moveNames: async () => true, current: async () => true, ...over });
  const recognisable = () => [...w.store.keys()].filter((key) => key.startsWith("media/parrot-"));
  return { ...w, args, songs, recognisable };
};

describe("moving songs stored under recognisable names (#8974)", () => {
  it("asks the server at most once a minute whether the move is on; a failed read is off", async () => {
    let at = 0;
    const answers = [async () => true, async () => Promise.reject(new Error("offline")), async () => true];
    let reads = 0;
    const on = parrotMoveSwitch(() => answers[reads++]!(), () => at);
    expect([await on(), await on()]).toEqual([true, true]);
    at = 59_999;
    expect(await on()).toBe(true);
    expect(reads).toBe(1);
    at = 60_000;
    expect(await on()).toBe(false);
    at = 120_000;
    expect(await on()).toBe(true);
  });
  it("@req PRIV-SRV-07 moves whole, split and light files with their tags: the same bytes, cut the same, no old name left", async () => {
    const w = oldNames();
    const before = w.songs();
    const report = await runParrotOriginalConversion(w.args());
    expect(report).toMatchObject({ candidates: 3, converted: 3, failed: 0, removed: 8 });
    expect(w.songs()).toEqual(before);
    expect(w.recognisable()).toEqual([]);
    expect(w.orphans()).toEqual([]);
    expect(w.memory()).toEqual({ pending: {}, skipped: {} });
    // Each file has a folder of its own, and nothing in a name tells the file or the piece.
    const folders = new Set([...w.store.keys()].map((key) => key.split("/")[1]));
    expect(folders.size).toBe(4);
    for (const key of w.store.keys()) expect(key).not.toMatch(/tf-|chunk|tags/);
    expect(await runParrotOriginalConversion(w.args())).toMatchObject({ candidates: 0, converted: 0 });
  });

  it("@req PRIV-SRV-07 moves nothing unless the switch is given and on", async () => {
    for (const moveNames of [undefined, async () => false]) {
      const w = oldNames();
      const stored = [...w.store.keys()];
      expect(await runParrotOriginalConversion(w.args({ moveNames }))).toMatchObject({ candidates: 0, converted: 0 });
      expect([...w.store.keys()]).toEqual(stored);
      expect(w.downloads).toEqual([]);
    }
  });

  it("@req PRIV-SRV-07 cuts a whole song and moves it in one go, and still moves one that cannot be cut", async () => {
    const w = oldNames();
    await runParrotOriginalConversion(w.args({ split: true }));
    expect(w.row()!.source_size_bytes).toBe(SONG.length);
    expect(w.recognisable()).toEqual([]);
    expect(w.downloads.filter((key) => key.startsWith(`media/${OLD_PLACEMENT}/`))).toHaveLength(2);

    const odd = world(bytes(9000, 9), {}, { codec: "xyz", container: "xyz", mime: "audio/xyz" }, OLD_PLACEMENT);
    const report = await runParrotOriginalConversion(odd.args({ moveNames: async () => true, current: async () => true }));
    expect(report).toMatchObject({ converted: 1, skipped: 1 });
    expect(concat(...odd.chunks().map(({ objectKey }) => open(odd.store.get(objectKey)!)))).toEqual(bytes(9000, 9));
    expect([...odd.store.keys()].filter((key) => key.includes("parrot-"))).toEqual([]);
  });

  it("@req PRIV-SRV-07 publishes nothing and deletes nothing when a new piece does not read back as it was", async () => {
    const w = oldNames();
    const before = w.songs();
    const args = w.args();
    const report = await runParrotOriginalConversion({
      ...args,
      upload: async (raw, sealed, options) => {
        const key = await args.upload(raw, sealed, options);
        const broken = sealed.slice();
        broken[broken.length - 1]! ^= 1;
        w.store.set(key, broken);
        return key;
      },
    });
    expect(report).toMatchObject({ converted: 0, failed: 3, removed: 0 });
    expect(w.songs()).toEqual(before);
    expect(w.recognisable()).toHaveLength(8);
    // The next pass uses the same names again and finishes.
    await runParrotOriginalConversion(w.args());
    expect(w.songs()).toEqual(before);
    expect(w.orphans()).toEqual([]);
    expect(w.recognisable()).toEqual([]);
  });

  it("@req PRIV-SRV-07 killed or cut off at any step, every song plays, and the next pass finishes without redoing finished songs", async () => {
    // Every call that leaves the device, or touches its memory, is a place to be killed at, before or after it lands.
    const steps = async (at: number, landed: boolean) => {
      const w = oldNames();
      const before = w.songs();
      let n = 0;
      let dead = false;
      const kill = <A extends unknown[], R>(run: (...a: A) => R | Promise<R>) =>
        async (...a: A): Promise<R> => {
          if (dead) throw new Error("killed");
          const here = n++ === at;
          if (here && !landed) dead = true;
          if (dead) throw new Error("killed");
          const result = await run(...a);
          if (here) {
            dead = true;
            throw new Error("killed");
          }
          return result;
        };
      const args = w.args();
      await runParrotOriginalConversion({
        ...args,
        download: kill(args.download),
        upload: kill(args.upload),
        publish: kill(args.publish),
        deleteObjects: kill(args.deleteObjects),
        memory: { read: args.memory.read, write: kill(args.memory.write) },
        log: undefined,
      }).catch(() => undefined);
      expect(w.songs()).toEqual(before);
      const moved = new Set(
        keysOf(w.db, "SELECT DISTINCT track_file_id AS k FROM track_file_chunks WHERE object_key NOT LIKE 'media/parrot-%'")
      );
      w.downloads.length = 0;
      const named = keysOf(w.db, "SELECT object_key AS k FROM track_file_chunks");
      await runParrotOriginalConversion(w.args({ log: undefined }));
      expect(w.songs()).toEqual(before);
      expect(w.recognisable()).toEqual([]);
      const finished = named.filter((key) => !key.startsWith("media/parrot-"));
      expect(w.downloads.filter((key) => finished.includes(key))).toEqual([]);
      expect(w.orphans()).toEqual([]);
      return { reached: n > at, moved: moved.size };
    };
    let at = 0;
    const seen = new Set<number>();
    for (; at < 500; at += 1) {
      const [a, b] = [await steps(at, false), await steps(at, true)];
      seen.add(a.moved).add(b.moved);
      if (!a.reached) break;
    }
    console.info(T, "kill points tried", at, "songs moved when killed", [...seen]);
    expect(at).toBeGreaterThan(30);
    expect([...seen].sort()).toEqual([0, 1, 2, 3]);
  });

  it("@req PRIV-SRV-07 two devices of one account at once: one result each, every song plays, nothing left behind", async () => {
    let lost = 0;
    for (let round = 0; round < 20; round += 1) {
      const w = oldNames();
      const before = w.songs();
      let ids = 0;
      let turn = 0;
      const device = (name: string) => {
        let memory: ParrotOriginalConversionMemory | null = null;
        const args = w.args({ log: (line) => void (lost += line.includes("changed meanwhile") ? 1 : 0) });
        const yields = async () => {
          for (let i = 0; i < (turn++ * 7 + round) % 5; i += 1) await Promise.resolve();
        };
        return {
          ...args,
          reads: createParrotChunkReads(),
          newId: () => `${name}${++ids}`,
          download: async (key: string) => (await yields(), args.download(key)),
          upload: async (...a: Parameters<typeof args.upload>) => (await yields(), args.upload(...a)),
          memory: { read: () => memory, write: (next: ParrotOriginalConversionMemory) => void (memory = structuredClone(next)) },
        };
      };
      const [a, b] = [device("a"), device("b")];
      await Promise.all([runParrotOriginalConversion(a), runParrotOriginalConversion(b)]);
      expect(w.songs()).toEqual(before);
      await runParrotOriginalConversion(a);
      await runParrotOriginalConversion(b);
      expect(w.songs()).toEqual(before);
      expect(w.recognisable()).toEqual([]);
      expect(w.orphans()).toEqual([]);
    }
    // The devices did meet on the same song, and the later one gave its copy up.
    expect(lost).toBeGreaterThan(0);
  });

  it("@req PRIV-SRV-07 stops within a step when switched off, keeps the old pieces, and carries on when switched on", async () => {
    for (let at = 1; at < 40; at += 3) {
      const w = oldNames();
      const before = w.songs();
      let asked = 0;
      const stored = w.store.size;
      await runParrotOriginalConversion(w.args({ moveNames: async () => ++asked < at, log: undefined }));
      expect(w.songs()).toEqual(before);
      const transfers = w.downloads.length + w.store.size - stored;
      expect(transfers).toBeLessThanOrEqual(at);
      await runParrotOriginalConversion(w.args({ log: undefined }));
      expect(w.songs()).toEqual(before);
      expect(w.recognisable()).toEqual([]);
      expect(w.orphans()).toEqual([]);
    }
  });

  it("@req PRIV-SRV-07 deletes nothing while the library is not proven to be the account's latest", async () => {
    const w = oldNames();
    const before = w.songs();
    let latest = true;
    const args = w.args({ current: async () => latest });
    await runParrotOriginalConversion({ ...args, sleep: async (ms) => ((latest = false), args.sleep!(ms)) });
    expect(w.recognisable()).toHaveLength(8);
    expect(await runParrotOriginalConversion(w.args({ current: async () => false }))).toMatchObject({ removed: 0 });
    expect(w.recognisable()).toHaveLength(8);
    expect(await runParrotOriginalConversion(w.args())).toMatchObject({ converted: 0, removed: 8 });
    expect(w.songs()).toEqual(before);
  });

  it("@req PRIV-SRV-07 an almost full account finishes a song at a time and never goes past its room", async () => {
    const w = oldNames();
    const before = w.songs();
    const used = () => [...w.store.values()].reduce((sum, sealed) => sum + sealed.length, 0);
    const start = used();
    const biggest = Math.ceil(SONG.length * 1.1) + 100;
    let most = 0;
    const args = w.args({ freeBytes: async () => PARROT_MOVE_SPARE_BYTES + (used() > start ? 0 : biggest) });
    const upload: typeof args.upload = async (...a) => {
      const key = await args.upload(...a);
      most = Math.max(most, used() - start);
      return key;
    };
    // Stopped in the middle of a song: what it stored fills the room, and must not block the next pass.
    let left = 2;
    await runParrotOriginalConversion({
      ...args,
      upload: async (...a) => {
        if (left-- <= 0) throw new Error("network is gone");
        return upload(...a);
      },
    });
    expect(w.songs()).toEqual(before);
    for (let pass = 0; pass < 2; pass += 1) await runParrotOriginalConversion({ ...args, upload });
    expect(most).toBeLessThanOrEqual(biggest);
    expect(w.songs()).toEqual(before);
    expect(w.recognisable()).toEqual([]);
    expect(w.orphans()).toEqual([]);

    const full = oldNames();
    expect(await runParrotOriginalConversion(full.args({ freeBytes: async () => 100 }))).toMatchObject({ converted: 0, failed: 0 });
    expect(full.downloads).toEqual([]);
    expect(full.recognisable()).toHaveLength(8);
  });

  it("@req PRIV-SRV-07 a song another device deletes or edits meanwhile keeps that change", async () => {
    const w = oldNames();
    const args = w.args();
    await runParrotOriginalConversion({
      ...args,
      publish: async (rebase) => {
        w.db.run("UPDATE track_files SET bitrate_kbps = 99 WHERE id = 'tf-1'");
        w.db.run("DELETE FROM track_file_chunks WHERE track_file_id = 'tf-2'");
        w.db.run("DELETE FROM track_files WHERE id = 'tf-2'");
        return args.publish(rebase);
      },
    });
    expect(w.db.query("SELECT bitrate_kbps AS k FROM track_files WHERE id = 'tf-1'").get()).toEqual({ k: 99 });
    expect(Object.keys(w.songs())).toEqual(["tf-1", "tf-1l"]);
    expect(w.orphans(w.recognisable())).toEqual([]);
  });

  it("@req PRIV-SRV-07 does not publish pieces stored so long ago that a clean-up may have removed them", async () => {
    const w = oldNames();
    const args = w.args();
    const report = await runParrotOriginalConversion({
      ...args,
      publish: async (rebase) => {
        w.tick(UPLOAD_RECHECK_AFTER_MS + 1);
        return args.publish(rebase);
      },
    });
    expect(report).toMatchObject({ converted: 0, failed: 3 });
    expect(w.recognisable()).toHaveLength(8);
  });
});

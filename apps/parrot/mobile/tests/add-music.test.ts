/**
 * @test-id PARROT-MOBILE-ADD-MUSIC-001
 * @level unit (real songs, real library statements, real seal; fake storage, light-copy encoder and save queue)
 * @req PAR-UP-17[parrot]
 * @why A song added on the phone must be the song the desktop would have stored: the same pieces, the same ids and the
 *   same library entries, whatever is interrupted on the way. A mistake here is a song that plays nowhere, a song
 *   listed twice, or one sealed with a key the account no longer has.
 * @covers apps/parrot/mobile/src/lib/addMusic.ts
 */
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import { decryptMediaObject, encryptMediaObject } from "@space/media-crypto";
import { UploadRestartError, type UploadItem } from "@space/mobile-upload/queue";
import { parrotLibraryStatementsForOps, parrotOpStatements, splitParrotOriginal, type ParrotLibraryQuery } from "@space/parrot-core";
import type { ParrotLibraryOp } from "@space/parrot-library-db-definition";
import { PARROT_LIBRARY_MIGRATIONS, PARROT_LIBRARY_SCHEMA_VERSION } from "@space/parrot-library-db-definition/migrations";
import { storedFileNames } from "@space/shared/storedNames";
import { createAddMusicHandlers, type AddMusicDeps, type AddMusicMeta, type AddMusicSent } from "../src/lib/addMusic";

const REPO = path.resolve(import.meta.dirname, "../../../..");
const TONES = "packages/parrot-core/tests/fixtures/stream";
const WITH_COVER = "packages/parrot-ingest/tests/fixtures/media/14a5b45b8849c4df4dfeac55.mp3";
const bytesOf = (file: string) => new Uint8Array(readFileSync(path.join(REPO, file)));
/** The picture built into a fixture song. */
const jpegOf = (file: string) => {
  const bytes = bytesOf(file);
  return bytes.slice(Buffer.from(bytes).indexOf(Buffer.from([0xff, 0xd8, 0xff])));
};
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const newKey = () => randomBytes(32).toString("base64");

type Item = UploadItem<AddMusicMeta, AddMusicSent>;
type SentItem = Item & { sent: AddMusicSent };

let db: DatabaseSync;
let store: Map<string, { bytes: Uint8Array; declaredBytes: number; placementId: string }>;
let files: Map<string, Uint8Array>;
let key: string;
let split: boolean;
/** Runs before the ops of the next publish are written, as another device's change would. */
let conflict: ((mine: readonly ParrotLibraryOp[]) => void) | null;
let encodes: number;
let covers: Uint8Array[];
let puts: string[];
let deps: AddMusicDeps;

const COPY = new Uint8Array(randomBytes(1024 * 1024 + 500));
const query: ParrotLibraryQuery = <Row,>(sql: string, params: readonly (string | number | null)[] = []) => db.prepare(sql).all(...params) as Row[];
const apply = (ops: readonly ParrotLibraryOp[]) => {
  for (const sql of parrotLibraryStatementsForOps(PARROT_LIBRARY_SCHEMA_VERSION, ops)) db.exec(sql);
  for (const { sql, params } of parrotOpStatements(ops)) db.prepare(sql).run(...(params as never[]));
};
const count = (sql: string) => (db.prepare(`SELECT count(*) AS n FROM ${sql}`).get() as { n: number }).n;
const openPieces: AddMusicDeps["openPieces"] = (placementId) => {
  const storeBytes: ReturnType<AddMusicDeps["openPieces"]>["storeBytes"] = async (bytes, libraryKey, { rawKey, declaredBytes }) => {
    const objectKey = `media/${placementId}/${rawKey}`;
    puts.push(rawKey);
    store.set(objectKey, { bytes: new Uint8Array(encryptMediaObject(bytes, Buffer.from(libraryKey, "base64"), 64)), declaredBytes, placementId });
    return objectKey;
  };
  return {
    storeBytes,
    storeRange: ({ uri, offset, length }, libraryKey, object) => storeBytes(files.get(uri)!.slice(offset, offset + length), libraryKey, object),
    close: async () => {},
  };
};

beforeEach(() => {
  db = new DatabaseSync(":memory:");
  for (const sql of PARROT_LIBRARY_MIGRATIONS.flat()) db.exec(sql);
  db.exec(`PRAGMA user_version = ${PARROT_LIBRARY_SCHEMA_VERSION}`);
  store = new Map();
  files = new Map([["copy", COPY]]);
  key = newKey();
  split = true;
  conflict = null;
  encodes = 0;
  covers = [];
  puts = [];
  deps = {
    libraryKey: () => key,
    query,
    splitOriginals: async () => split,
    hashFile: async (uri) => sha(files.get(uri)!),
    readRange: async (uri, offset, length) => files.get(uri)!.slice(offset, offset + length),
    openPieces,
    lightCopy: async (_request, _signal, use) => {
      encodes += 1;
      return use({ uri: "copy", sizeBytes: COPY.length, samples: 48_000 });
    },
    picture: async () => null,
    cover: async () => null,
    coverCopies: async (bytes) => ({ large: bytes.slice(0, 10), thumb: bytes.slice(0, 5) }),
    storeCover: async (bytes) => {
      covers.push(bytes);
      return `library/cover-${covers.length}`;
    },
    publish: async (_what, _signal, rebase) => {
      let ops = await rebase(query);
      if (conflict) {
        conflict(ops);
        conflict = null;
        ops = await rebase(query);
      }
      apply(ops);
    },
    genreIndex: () => null,
    now: () => 1_800_000_000_000,
    vendor: "Parrot 1.0.0 (Android Opus)",
    log: () => {},
  };
});

const song = (file: string, over: Partial<AddMusicMeta["edit"]> = {}, bytes = bytesOf(file)): Item => {
  const name = path.basename(file);
  files.set(name, bytes);
  return {
    id: name,
    batchId: "batch",
    file: { uri: name, name, size: bytes.length },
    bytes: bytes.length,
    meta: { edit: { artist: "Linnet Park", album: "Quiet Room", title: name, ...over }, relativePath: `Picked/Quiet Room/${name}` },
    state: "waiting",
    parts: {},
    partsAt: null,
    sentBytes: 0,
    sent: null,
    tries: 0,
    error: null,
  };
};

/** Sends as the queue does: finished parts are kept on the item, whatever happens next. */
const send = async (item: Item, options: { signal?: AbortSignal; failAt?: number; progress?: (bytes: number) => void } = {}): Promise<SentItem> => {
  let made = 0;
  const sent = await createAddMusicHandlers(deps).send(item, {
    signal: options.signal ?? new AbortController().signal,
    progress: options.progress ?? (() => {}),
    part: async (name, make) => {
      if (item.parts[name]) return item.parts[name];
      if (made === options.failAt) throw new Error("Network request failed");
      made += 1;
      item.parts[name] = await make();
      return item.parts[name];
    },
  });
  // Through JSON, as the queue keeps it on disk.
  return { ...item, sent: JSON.parse(JSON.stringify(sent)) as AddMusicSent };
};
const publish = (items: SentItem[], handlers = createAddMusicHandlers(deps)) => handlers.publish(items, new AbortController().signal);

/** One stored file as a player reads it: every chunk opened with the library key, in order. */
const played = (light: 0 | 1) => {
  const rows = db
    .prepare("SELECT c.object_key AS k FROM track_file_chunks c JOIN track_files f ON f.id = c.track_file_id WHERE f.light_copy = ? ORDER BY c.idx")
    .all(light) as { k: string }[];
  return new Uint8Array(Buffer.concat(rows.map(({ k }) => decryptMediaObject(store.get(k)!.bytes, key))));
};
const originalRow = () =>
  db.prepare("SELECT size_bytes AS size, header_bytes AS header, source_size_bytes AS source, tags_object_key AS tags FROM track_files WHERE light_copy = 0").get() as {
    size: number;
    header: number | null;
    source: number | null;
    tags: string | null;
  };

describe("a song sent from the phone", () => {
  it.each(["tone.mp3", "tone.flac", "tone.m4a", "tone.aac", "tone.ogg", "tone.opus", "tone.wav"])("%s is stored split, and plays back as the desktop's split would", async (name) => {
    const file = `${TONES}/${name}`;
    const container = { "tone.m4a": "mp4", "tone.aac": "adts", "tone.opus": "ogg" }[name] ?? path.extname(name).slice(1);
    const expected = splitParrotOriginal(bytesOf(file), container);
    if (expected.kind !== "split") throw new Error(`${name} is not split`);
    await publish([await send(song(file))]);

    expect(played(0)).toEqual(new Uint8Array(Buffer.concat([expected.header, expected.payload])));
    const row = originalRow();
    expect(row).toMatchObject({ size: expected.header.length + expected.payload.length, header: expected.header.length, source: bytesOf(file).length });
    if (expected.tags.groups.length > 0) {
      expect(JSON.parse(Buffer.from(decryptMediaObject(store.get(row.tags!)!.bytes, key)).toString("utf8"))).toEqual(expected.tags);
    } else expect(row.tags).toBeNull();
    // STOR-USE-02: the pieces of the original count together for the size of the file the user added.
    const placementId = store.get((db.prepare("SELECT object_key AS k FROM track_file_chunks c JOIN track_files f ON f.id = c.track_file_id WHERE f.light_copy = 0").get() as { k: string }).k)!.placementId;
    expect([...store.values()].filter((o) => o.placementId === placementId).reduce((sum, o) => sum + o.declaredBytes, 0)).toBe(bytesOf(file).length);
  });

  it("is stored whole when the account's library does not split songs", async () => {
    split = false;
    const bytes = bytesOf(`${TONES}/tone.wav`);
    await publish([await send(song(`${TONES}/tone.wav`))]);
    expect(played(0)).toEqual(bytes);
    expect(originalRow()).toEqual({ size: bytes.length, header: null, source: null, tags: null });
  });

  it("brings its light copy, published with it", async () => {
    await publish([await send(song(`${TONES}/tone.flac`))]);
    expect(played(1)).toEqual(COPY);
    expect(count("tracks")).toBe(1);
  });

  it("goes out alone when the phone cannot make the light copy", async () => {
    deps.lightCopy = async () => {
      throw new Error("no encoder");
    };
    await publish([await send(song(`${TONES}/tone.flac`))]);
    expect(count("track_files")).toBe(1);
  });

  it("fails when the light copy cannot be stored, so the queue tries again", async () => {
    deps.openPieces = (placementId) => {
      const pieces = openPieces(placementId);
      return {
        ...pieces,
        storeRange: (range, ...rest) => (range.uri === "copy" ? Promise.reject(new Error("Network request failed")) : pieces.storeRange(range, ...rest)),
      };
    };
    await expect(send(song(`${TONES}/tone.flac`))).rejects.toThrow("Network request failed");
  });

  it("stops the encoder and gives the original's own error when the original cannot be stored", async () => {
    let stopped = false;
    deps.lightCopy = (_request, signal) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => {
          stopped = true;
          reject(new Error("aborted"));
        });
      });
    await expect(send(song(`${TONES}/tone.flac`), { failAt: 1 })).rejects.toThrow("Network request failed");
    expect(stopped).toBe(true);
  });

  it("carries on after an interruption without storing a finished piece again", async () => {
    const item = song(`${TONES}/tone.wav`);
    await expect(send(item, { failAt: 1 })).rejects.toThrow();
    const progress: number[] = [];
    await publish([await send(item, { progress: (bytes) => progress.push(bytes) })]);
    expect(new Set(puts).size).toBe(puts.length);
    const expected = splitParrotOriginal(bytesOf(`${TONES}/tone.wav`), "wav");
    if (expected.kind !== "split") throw new Error("not split");
    expect(played(0)).toEqual(new Uint8Array(Buffer.concat([expected.header, expected.payload])));
    expect(progress).toEqual([...progress].sort((a, b) => a - b));
  });

  it("sends a song half sent by an earlier version again, whole, under this version's names", async () => {
    const item = song(`${TONES}/tone.wav`);
    await expect(send(item, { failAt: 1 })).rejects.toThrow();
    const [part] = Object.keys(item.parts);
    const oldKey = "media/22222222-2222-4222-8222-222222222222/tf-0123/chunk-00000";
    item.parts = { [part!.replace("/named/", "/")]: oldKey };
    await publish([await send(item)]);
    const expected = splitParrotOriginal(bytesOf(`${TONES}/tone.wav`), "wav");
    if (expected.kind !== "split") throw new Error("not split");
    expect(played(0)).toEqual(new Uint8Array(Buffer.concat([expected.header, expected.payload])));
    const names = storedFileNames({ libraryKey: Buffer.from(key, "base64"), appId: "parrot", fileHash: sha(bytesOf(`${TONES}/tone.wav`)) });
    const keys = db.prepare("SELECT c.object_key AS k FROM track_file_chunks c JOIN track_files f ON f.id = c.track_file_id WHERE f.light_copy = 0 ORDER BY c.idx").all() as { k: string }[];
    expect(keys.map(({ k }) => k)).toEqual(keys.map((_, idx) => `media/${names.placementId}/${names.piece("split", idx)}`));
  });

  it("stores nothing for a file the library already has", async () => {
    await publish([await send(song(`${TONES}/tone.mp3`))]);
    puts = [];
    encodes = 0;
    const again = await send(song(`${TONES}/tone.mp3`));
    expect(await publish([again])).toEqual({ alreadyThere: [again.id] });
    expect(puts).toEqual([]);
    expect(encodes).toBe(0);
    expect(count("track_files WHERE light_copy = 0")).toBe(1);
  });

  it("is sent again whole when the library key changed on the way", async () => {
    const item = song(`${TONES}/tone.wav`);
    await expect(send(item, { failAt: 1 })).rejects.toThrow();
    key = newKey();
    await publish([await send(item)]);
    // Every piece opens with the new key, or `played` throws.
    expect(played(0).length).toBe(originalRow().size);
  });
});

describe("adding sent songs to the library", () => {
  it("asks for a new send when the key changed after the song was sent", async () => {
    const sent = await send(song(`${TONES}/tone.mp3`));
    key = newKey();
    await expect(publish([sent])).rejects.toBeInstanceOf(UploadRestartError);
    expect(count("tracks")).toBe(0);
  });

  it("asks for a new send when the song it found in the library is gone since", async () => {
    await publish([await send(song(`${TONES}/tone.mp3`))]);
    const again = await send(song(`${TONES}/tone.mp3`));
    for (const table of ["track_file_chunks", "track_files", "tracks"]) db.exec(`DELETE FROM ${table}`);
    await expect(publish([again])).rejects.toBeInstanceOf(UploadRestartError);
  });

  it("adds a song once when it is published twice, picked twice, or published over another device's change", async () => {
    const first = await send(song(`${TONES}/tone.mp3`));
    const twin: SentItem = { ...first, id: "twin" };
    const handlers = createAddMusicHandlers(deps);
    // The other device added the same song while this one was publishing.
    conflict = apply;
    expect(await publish([first, twin], handlers)).toEqual({ alreadyThere: ["twin"] });
    await publish([first], handlers);
    expect(count("tracks")).toBe(1);
    expect(count("track_files")).toBe(2);
    expect(played(1)).toEqual(COPY);
  });

  it("plans again on the library another device published meanwhile", async () => {
    const mine = await send(song(`${TONES}/tone.mp3`));
    conflict = () => db.exec("INSERT INTO artists (id, name, sort_name) SELECT 'ar-other', 'Other', 'Other'");
    await publish([mine]);
    expect(count("tracks")).toBe(1);
    expect(count("artists")).toBe(2);
  });

  it("gives the album one cover, from the first song that has a picture, stored once even when the publish is retried", async () => {
    const items = [await send(song(`${TONES}/tone.mp3`)), await send(song(WITH_COVER, { number: 2 }))];
    const handlers = createAddMusicHandlers(deps);
    const works = deps.publish;
    deps.publish = async () => {
      throw new Error("Network request failed");
    };
    await expect(publish(items, handlers)).rejects.toThrow();
    deps.publish = works;
    await publish(items, handlers);
    expect(covers.length).toBe(2);
    expect(db.prepare("SELECT cover_object_key AS large, cover_thumb_object_key AS thumb FROM albums").all()).toEqual([{ large: "library/cover-1", thumb: "library/cover-2" }]);
  });

  it("prefers the matched album's cover, and keeps the cover an album already has", async () => {
    const jpeg = jpegOf(WITH_COVER);
    let asked = 0;
    deps.cover = async () => {
      asked += 1;
      return jpeg;
    };
    await publish([await send(song(`${TONES}/tone.mp3`, { coverId: "cover-id" }))]);
    await publish([await send(song(WITH_COVER, { number: 2, coverId: "cover-id" }))]);
    expect(asked).toBe(1);
    expect(covers.length).toBe(2);
  });

  it("uses the picture chosen in the review before the matched album's and the file's own", async () => {
    const chosen = jpegOf(WITH_COVER);
    chosen[chosen.length - 1]! ^= 1;
    const used: Uint8Array[] = [];
    deps.picture = async (id) => (id === "chosen" ? chosen : null);
    deps.cover = async () => jpegOf(WITH_COVER);
    deps.coverCopies = async (bytes) => {
      used.push(bytes);
      return { large: bytes.slice(0, 10), thumb: bytes.slice(0, 5) };
    };
    await publish([await send(song(WITH_COVER, { coverPicture: "chosen", coverId: "cover-id" }))]);
    expect(used).toEqual([chosen]);
  });

  it("falls back to the file's own picture when the matched cover cannot be fetched", async () => {
    deps.cover = async () => {
      throw new Error("Network request failed");
    };
    await publish([await send(song(WITH_COVER, { coverId: "cover-id" }))]);
    expect(count("tracks")).toBe(1);
    expect(covers.length).toBe(2);
  });

  it("adds the song without a cover when the picture cannot be used", async () => {
    deps.coverCopies = async () => {
      throw new Error("cannot decode");
    };
    await publish([await send(song(WITH_COVER))]);
    expect(count("tracks")).toBe(1);
    expect(covers).toEqual([]);
  });

  it("keeps the names confirmed in the review", async () => {
    await publish([await send(song(`${TONES}/tone.mp3`, { title: "Calm Song", number: 3, disc: 2 }))]);
    expect(db.prepare("SELECT t.title, t.disc, t.number, al.title AS album, ar.name AS artist FROM tracks t JOIN albums al ON al.id = t.album_id JOIN artists ar ON ar.id = t.artist_id").all()).toEqual([
      { title: "Calm Song", disc: 2, number: 3, album: "Quiet Room", artist: "Linnet Park" },
    ]);
  });
});

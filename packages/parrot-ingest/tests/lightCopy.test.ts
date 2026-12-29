// @req PAR-FMT-02: every song is stored as its original plus a light copy, made at import and backfilled.
import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { decryptMediaObject, sealMediaObjectWithPadding } from "@space/media-crypto";
import { PARROT_LIGHT_COPY } from "@space/parrot-core";
import type { ParrotImportTransport } from "../src/importer";
import { importParrotFiles } from "../src/importJobs";
import { createParrotOp } from "@space/parrot-library-db-definition";
import { applyParrotOps, getParrotFile, openParrotLibrary, serializeParrotLibrary } from "../src/library";
import { addParrotLightCopy, backfillParrotLightCopies, parrotLightCopyWait, parrotOriginalInMemory, type ParrotLightCopyMaker } from "../src/lightCopy";
import { parrotLightFileId } from "../src/trackOps";
import { readParrotTrackInfo } from "../src/readTrack";
import { splitParrotOriginal } from "@space/parrot-core";
import { makeAudioFixture, makeTempDir, testLog } from "./helpers";

const log = testLog("PARROT-INGEST-LIGHT-COPY-001");
/** The bytes a split original keeps of `file` (PAR-FMT-01): its header and its sound. */
const storedSize = async (file: string, container: string): Promise<number> => {
  const split = splitParrotOriginal(new Uint8Array(await fs.readFile(file)), container);
  if (split.kind !== "split") throw new Error(split.reason);
  return split.header.length + split.payload.length;
};
const TOKEN = "token-abc";
const USER_ID = "user-chris";

type FakeServer = {
  objects: Map<string, Uint8Array>;
  state: { version: number; dbBytes: Uint8Array | null };
  transport: ParrotImportTransport;
  files: () => Array<Record<string, unknown>>;
};

const createFakeServer = (): FakeServer => {
  const objects = new Map<string, Uint8Array>();
  const state = { version: 0, dbBytes: null as Uint8Array | null };
  const upload = async (_token: string, objectKey: string, payload: Uint8Array, options: Record<string, unknown> = {}) => {
    const placed = options.placementId ? `media/${String(options.placementId)}/${objectKey}` : objectKey;
    objects.set(placed, payload);
    return placed;
  };
  const transport = {
    upload,
    fetchSnapshot: async () => (state.dbBytes ? { snapshotVersion: state.version, dbBytes: state.dbBytes } : null),
    publishSnapshot: async (input: { dbBytes: Uint8Array; baseVersion: number }) => {
      if (input.baseVersion !== state.version) throw Object.assign(new Error("library_db_conflict"), { status: 409 });
      state.version += 1;
      state.dbBytes = new Uint8Array(input.dbBytes);
      return { version: state.version };
    },
  } as unknown as ParrotImportTransport;
  const files = () => {
    const db = openParrotLibrary(state.dbBytes);
    const rows = db
      .prepare("SELECT id, track_id AS trackId, codec, container, mime, lossless, bitrate_kbps AS bitrateKbps, light_copy AS lightCopy FROM track_files ORDER BY light_copy, id")
      .all() as Array<Record<string, unknown>>;
    db.close();
    return rows;
  };
  return { objects, state, transport, files };
};

/** A stand-in encoder: "OggS" then the original's first bytes, so the test can tell which original it was given. */
const fakeMaker = (calls: Array<{ size: number; title?: string | null; codec: string }>): ParrotLightCopyMaker => async ({ size, read, tags, codec }) => {
  calls.push({ size, title: tags.title, codec });
  const out = new Uint8Array(4 + 16);
  out.set(new TextEncoder().encode("OggS"), 0);
  out.set(await read(0, Math.min(size, 16) - 1), 4);
  return out;
};

describe("light copies", () => {
  let root: string;
  let flac: string;
  let mp3: string;
  const keyBase64 = randomBytes(32).toString("base64");

  beforeAll(async () => {
    root = await makeTempDir("light-copy");
    flac = makeAudioFixture(path.join(root, "01 - Tone.flac"), { title: "Tone", artist: "Parrot", album: "Tests", track: "1" }, 1, log);
    mp3 = makeAudioFixture(path.join(root, "02 - Other.mp3"), { title: "Other", artist: "Parrot", album: "Tests", track: "2" }, 1, log);
  });
  afterAll(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  const base = (server: FakeServer) => ({
    token: TOKEN,
    userId: USER_ID,
    libraryKeyBase64: keyBase64,
    clientType: "parrot-desktop",
    splitOriginals: true,
    transport: server.transport,
    log: (message: string) => log(message),
  });

  it("import stores each song's light copy next to its original, sealed and chunked like it", async () => {
    const server = createFakeServer();
    const calls: Array<{ size: number; title?: string | null; codec: string }> = [];
    const result = await importParrotFiles([flac, mp3], { ...base(server), makeLightCopy: fakeMaker(calls) });
    expect(result.imported).toEqual([flac, mp3]);
    // PAR-UP-13: two songs import side by side, so the light copies are made in whichever order the songs get there.
    log("light copies made", calls.map((call) => [call.title, call.codec]));
    expect(calls.map((call) => [call.title, call.codec]).sort()).toEqual([
      ["Other", "mp3"],
      ["Tone", "flac"],
    ]);
    const files = server.files();
    log("files", files);
    const originals = files.filter((file) => file.lightCopy === 0);
    const lights = files.filter((file) => file.lightCopy === 1);
    expect(lights).toHaveLength(2);
    for (const light of lights) {
      const original = originals.find((file) => file.trackId === light.trackId)!;
      expect(light).toMatchObject({ id: parrotLightFileId(original.id as string), codec: "opus", container: "ogg", mime: PARROT_LIGHT_COPY.mime, bitrateKbps: 64, lossless: 0 });
      const db = openParrotLibrary(server.state.dbBytes);
      const stored = getParrotFile(db, light.id as string)!;
      db.close();
      const sealed = server.objects.get(stored.chunks[0]!.objectKey)!;
      expect(new TextDecoder().decode(new Uint8Array(decryptMediaObject(sealed, keyBase64)).subarray(0, 4))).toBe("OggS");
    }
  });

  it("a failed light copy does not fail the import; importing again adds it", async () => {
    const server = createFakeServer();
    const failing: ParrotLightCopyMaker = async () => {
      throw new Error("cannot decode");
    };
    const first = await importParrotFiles([flac], { ...base(server), makeLightCopy: failing });
    expect(first.imported).toEqual([flac]);
    expect(server.files().filter((file) => file.lightCopy === 1)).toHaveLength(0);
    const calls: Array<{ size: number; codec: string }> = [];
    const again = await importParrotFiles([flac], { ...base(server), makeLightCopy: fakeMaker(calls) });
    expect(again.skipped).toEqual([flac]);
    expect(calls).toHaveLength(1);
    expect(server.files().filter((file) => file.lightCopy === 1)).toHaveLength(1);
    // Nothing left to make: a third import adds nothing.
    await importParrotFiles([flac], { ...base(server), makeLightCopy: fakeMaker(calls) });
    expect(calls).toHaveLength(1);
  });

  const markLong = (server: FakeServer, title: string, durationMs: number) => {
    const db = openParrotLibrary(server.state.dbBytes);
    const trackId = String(db.prepare("SELECT t.id AS id FROM tracks t WHERE t.title = ?").get(title)?.id);
    expect(trackId).not.toBe("undefined");
    db.prepare("UPDATE tracks SET duration_ms = ? WHERE id = ?").run(durationMs, trackId);
    server.state.dbBytes = serializeParrotLibrary(db);
    db.close();
  };
  type BackfillOptions = Parameters<typeof backfillParrotLightCopies>[0];
  /** The app's save: in its queue, on the library it has open, so on the server's latest version. */
  const saveInQueue = (server: FakeServer): BackfillOptions["publish"] => async (rebase) => {
    const db = openParrotLibrary(server.state.dbBytes);
    applyParrotOps(db, rebase(db));
    server.state.dbBytes = serializeParrotLibrary(db);
    server.state.version += 1;
    db.close();
    return true;
  };
  const backfill = (
    server: FakeServer,
    longSongs: boolean,
    loaded: string[],
    calls: Array<{ size: number; title?: string | null; codec: string }>,
    options: Partial<BackfillOptions> = {}
  ) =>
    backfillParrotLightCopies({
      token: TOKEN,
      libraryKeyBase64: keyBase64,
      transport: server.transport,
      load: async (chunk) => {
        loaded.push(chunk.objectKey);
        return new Uint8Array(decryptMediaObject(server.objects.get(chunk.objectKey)!, keyBase64));
      },
      make: fakeMaker(calls),
      longSongs,
      upload: async ({ fileId, bytes }) => {
        const key = `media/test/${fileId}/chunk-00000`;
        server.objects.set(key, new Uint8Array(sealMediaObjectWithPadding(bytes, Buffer.from(keyBase64, "base64"))));
        return [{ idx: 0, objectKey: key, plainOffset: 0, plainSize: bytes.length }];
      },
      publish: saveInQueue(server),
      log: (message) => log(message),
      ...options,
    });

  // @bugfix @regression-proof: PARROT-DESKTOP-13 (2026-12-28). The window saved every few seconds (measured loudness and
  // tempo) while the backfill published beside the save queue: each of its publishes met a newer version twice, the
  // backfill stopped with version_conflict and the copies it had uploaded were never recorded.
  it("keeps every light copy while the window saves the library all the time", async () => {
    const server = createFakeServer();
    await importParrotFiles([flac, mp3], base(server));
    const read = server.transport.fetchSnapshot;
    // A window save lands right after every read the backfill makes.
    const transport = {
      ...server.transport,
      fetchSnapshot: async (input: Parameters<typeof read>[0]) => {
        const snapshot = await read(input);
        server.state.version += 1;
        return snapshot;
      },
    } as ParrotImportTransport;
    const result = await backfill(server, false, [], [], { transport, publishEvery: 1 });
    log("backfill beside a busy window", { result, version: server.state.version });
    expect(result).toMatchObject({ made: 2, failed: 0, left: 0, unpublished: 0 });
    expect(server.files().filter((file) => file.lightCopy === 1)).toHaveLength(2);
  });

  it("a save that fails keeps its copies for the next one, and says when they were never saved", async () => {
    const server = createFakeServer();
    await importParrotFiles([flac, mp3], base(server));
    const save = saveInQueue(server);
    let saves = 0;
    const result = await backfill(server, false, [], [], { publishEvery: 1, publish: async (rebase) => (++saves === 1 ? false : save(rebase)) });
    log("first save failed", { result, saves });
    expect(result).toMatchObject({ made: 2, failed: 0, unpublished: 0 });
    expect(server.files().filter((file) => file.lightCopy === 1)).toHaveLength(2);

    const offline = createFakeServer();
    await importParrotFiles([flac, mp3], base(offline));
    const never = await backfill(offline, false, [], [], { publish: async () => false });
    log("no save went through", never);
    expect(never).toMatchObject({ made: 2, unpublished: 2 });
    expect(offline.files().filter((file) => file.lightCopy === 1)).toHaveLength(0);
  });

  it("records no light copy of a song deleted while it was made", async () => {
    const server = createFakeServer();
    await importParrotFiles([flac, mp3], base(server));
    const save = saveInQueue(server);
    const result = await backfill(server, false, [], [], {
      publish: async (rebase) => {
        const db = openParrotLibrary(server.state.dbBytes);
        const { id } = db.prepare("SELECT id FROM tracks WHERE title = 'Tone'").get() as { id: string };
        applyParrotOps(db, [createParrotOp("track.delete", { id }, { id: crypto.randomUUID(), createdAt: new Date().toISOString() })]);
        server.state.dbBytes = serializeParrotLibrary(db);
        db.close();
        return save(rebase);
      },
    });
    log("a song deleted meanwhile", { result, files: server.files() });
    expect(server.files().filter((file) => file.lightCopy === 1)).toHaveLength(1);
  });

  it("the backfill gives songs imported without one their light copy, from the stored original", async () => {
    const server = createFakeServer();
    await importParrotFiles([flac, mp3], base(server));
    expect(server.files().filter((file) => file.lightCopy === 1)).toHaveLength(0);
    const calls: Array<{ size: number; title?: string | null; codec: string }> = [];
    const result = await backfill(server, false, [], calls);
    log("backfill", result);
    expect(result).toMatchObject({ made: 2, failed: 0, left: 0 });
    // The backfill reads the stored original, its header and sound (PAR-FMT-01), and names it from the library.
    expect(calls.map((call) => [call.title, call.codec, call.size]).sort()).toEqual(
      [
        ["Other", "mp3", await storedSize(mp3, "mp3")],
        ["Tone", "flac", await storedSize(flac, "flac")],
      ].sort()
    );
    expect(server.files().filter((file) => file.lightCopy === 1)).toHaveLength(2);
    const again = await backfillParrotLightCopies({
      token: TOKEN,
      libraryKeyBase64: keyBase64,
      transport: server.transport,
      load: async () => {
        throw new Error("nothing to load");
      },
      make: fakeMaker(calls),
      longSongs: false,
      upload: async () => [],
      publish: async () => {
        throw new Error("nothing to publish");
      },
    });
    expect(again).toMatchObject({ made: 0, left: 0 });
  });

  // @bugfix @regression-proof: a user's Parrot desktop crashed (2026-11-11) while the backfill handed an 8.4-hour, 870 MB
  // original to the encoder window. Chris 2026-11-11: songs over 90 minutes get their light copy automatically only
  // where the hardware allows it (the rule Badger uses); the copy itself is streamed, never decoded whole.
  it("on a weak computer a song over 90 minutes waits: its original is never downloaded nor handed to the encoder", async () => {
    const server = createFakeServer();
    await importParrotFiles([flac, mp3], base(server));
    // The library says the FLAC lasts 8.4 hours, like the 870 MB playlist recording in a real user library.
    markLong(server, "Tone", 30_293_000);
    const loaded: string[] = [];
    const calls: Array<{ size: number; title?: string | null; codec: string }> = [];
    const result = await backfill(server, false, loaded, calls);
    log("backfill on a weak computer", { result, loaded });
    expect(result).toMatchObject({ made: 1, failed: 0, skipped: 1, left: 0 });
    expect(calls.map((call) => call.title)).toEqual(["Other"]);
    expect(loaded).toHaveLength(1);

    // A strong computer makes it later, from the same library.
    const strongCalls: Array<{ size: number; title?: string | null; codec: string }> = [];
    const strong = await backfill(server, true, [], strongCalls);
    log("backfill on a strong computer", strong);
    expect(strong).toMatchObject({ made: 1, failed: 0, skipped: 0, left: 0 });
    expect(strongCalls).toEqual([{ size: await storedSize(flac, "flac"), title: "Tone", codec: "flac" }]);
  });

  it("at import, songs up to 90 minutes (or of unknown length) always get their light copy, longer ones only on a strong computer", async () => {
    const info = await readParrotTrackInfo(flac);
    const original = new Uint8Array(await fs.readFile(flac));
    const tryOne = async (durationMs: number | null, longSongs: boolean) => {
      let made = 0;
      const op = await addParrotLightCopy({
        db: openParrotLibrary(null),
        trackId: "tr-long",
        originalFileId: "tf-long",
        original: parrotOriginalInMemory(original),
        info: { ...info, durationMs },
        longSongs,
        make: async ({ size, read, container, durationMs: length }) => {
          made += 1;
          expect([size, container, length]).toEqual([original.length, "flac", durationMs]);
          expect(await read(0, 3)).toEqual(original.subarray(0, 4));
          return new Uint8Array(4);
        },
        upload: async () => [],
        log: (message) => log(message),
      });
      expect(op === null).toBe(made === 0);
      return made;
    };
    expect(await tryOne(90 * 60_000, false)).toBe(1);
    expect(await tryOne(null, false)).toBe(1);
    expect(await tryOne(91 * 60_000, false)).toBe(0);
    expect(await tryOne(30_293_000, false)).toBe(0);
    expect(await tryOne(3 * 3_600_000, true)).toBe(1);
    expect(parrotLightCopyWait({ durationMs: 91 * 60_000, longSongs: false })).toContain("91 minutes");
  });

  // @bugfix @regression-proof: the backfill wrote Ogg and WAV originals to a `.audio` temp file, which the tag reader
  // refuses ("not an audio file Parrot imports"), so those songs never got their light copy.
  it("the backfill reads an Ogg original's tags from a temp file with an audio extension Parrot imports", async () => {
    const ogg = makeAudioFixture(path.join(root, "03 - Third.ogg"), { title: "Third", artist: "Parrot", album: "Tests", track: "3" }, 1, log);
    const server = createFakeServer();
    await importParrotFiles([ogg], base(server));
    const calls: Array<{ size: number; title?: string | null; codec: string }> = [];
    const result = await backfill(server, false, [], calls);
    log("backfill of an Ogg original", result);
    expect(result).toMatchObject({ made: 1, failed: 0 });
    expect(calls.map((call) => [call.title, call.codec])).toEqual([["Third", "vorbis"]]);
  });
});

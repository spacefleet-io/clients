/**
 * @test-id PARROT-INGEST-IMPORTER-001
 * @level unit
 * @why PAR-FMT-01 / INGS-RESUME-01: an import uploads each new audio file split (header, sound in 256 KiB then 1 MiB
 *      SFV1 pieces, its own tags) on the song's own placement, adds the song to the library and publishes the snapshot; the same import run again uploads
 *      nothing; one bad file does not stop the others; a publish conflict replays the batch on the newer
 *      snapshot. Everything runs against an in-memory transport, and global fetch is replaced so any real
 *      network call fails the test.
 * @covers packages/parrot-ingest/src/importer.ts
 */
import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { Database } from "bun:sqlite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { decryptMediaObject } from "@space/media-crypto";
import { buildParrotOpStatements, parrotLibraryMigrationStatements, TRACK_FILE_CHUNK_SIZE_BYTES } from "@space/parrot-library-db-definition";
import { buildParrotGenreIndex, parrotLyricsQuery, type ParrotLibraryQuery } from "@space/parrot-core";
import { pictureMime } from "@space/shared/coverPicture";
import jpeg from "jpeg-js";
import { openCover } from "@space/library-import/covers";
import { parrotAudioFormatFor } from "../src/audioFormats";
import { parrotTrackIds } from "../src/ids";
import { storedFileNames } from "@space/shared/storedNames";
import { sha256Hex } from "../src/hash";
import { buildParrotTrackOps } from "../src/trackOps";
import { PARROT_APP_ID, type ParrotImportProgress, type ParrotImportTransport } from "../src/importer";
import { importParrotFiles } from "../src/importJobs";
import { getParrotFile, listParrotAlbums, listParrotTracks, openParrotLibrary, serializeParrotLibrary } from "../src/library";
import { readParrotTrackInfo } from "../src/readTrack";
import type { ParrotTrackInfo } from "../src/trackInfo";
import { applyParrotImportEdit, type ParrotImportEdit } from "../src/importEdit";
import { deleteParrotLeftovers, PARROT_FIRST_PAYLOAD_PIECE_BYTES, splitParrotOriginal } from "@space/parrot-core";
import { makeAudioFixture, makeCoverPicture, makeTempDir, testLog } from "./helpers";

const log = testLog("PARROT-INGEST-IMPORTER-001");
const CHUNK = TRACK_FILE_CHUNK_SIZE_BYTES;
const FIRST = PARROT_FIRST_PAYLOAD_PIECE_BYTES;
const USER_ID = "user-chris";
const TOKEN = "token-abc";
const CLIENT_TYPE = "parrot-desktop";

type UploadCall = { token: string; objectKey: string; payload: Uint8Array; options: Record<string, unknown>; appId: string };
type PublishCall = { token: string; keyBase64: string; dbBytes: Uint8Array; baseVersion: number; appId: string };

/** An in-memory server: uploaded objects, the published snapshot and every call made to it. */
const createFakeServer = () => {
  const objects = new Map<string, Uint8Array>();
  const uploads: UploadCall[] = [];
  const publishes: PublishCall[] = [];
  const fetches: Array<{ token: string; keyBase64: string; appId: string }> = [];
  const state = {
    version: 0,
    dbBytes: null as Uint8Array | null,
    failUpload: null as ((objectKey: string) => boolean) | null,
    conflictOnce: null as (() => void) | null,
    /** This many next publishes each meet a save another writer made first (the same library, one version on). */
    conflicts: 0,
  };

  const upload = async (token: string, objectKey: string, payload: Uint8Array, options: Record<string, unknown> = {}, appId = "") => {
    uploads.push({ token, objectKey, payload, options, appId });
    if (state.failUpload?.(objectKey)) throw new Error(`upload refused: ${objectKey}`);
    // Library objects (covers) have no placement: they keep the key the client gave.
    const placed = options.placementId ? `media/${String(options.placementId)}/${objectKey}` : objectKey;
    objects.set(placed, payload);
    return placed;
  };
  const fetchSnapshot = async (input: { token: string; keyBase64: string; appId: string }) => {
    fetches.push(input);
    return state.dbBytes ? { snapshotVersion: state.version, dbBytes: state.dbBytes } : null;
  };
  const publishSnapshot = async (input: PublishCall) => {
    publishes.push({ ...input, dbBytes: new Uint8Array(input.dbBytes) });
    if (state.conflictOnce) {
      const makeConflict = state.conflictOnce;
      state.conflictOnce = null;
      makeConflict();
    }
    if (state.conflicts > 0) {
      state.conflicts -= 1;
      state.version += 1;
      state.dbBytes ??= serializeParrotLibrary(openParrotLibrary(null));
    }
    if (input.baseVersion !== state.version) throw Object.assign(new Error(`library_db_conflict: base ${input.baseVersion}, server ${state.version}`), { status: 409 });
    state.version += 1;
    state.dbBytes = new Uint8Array(input.dbBytes);
    return { version: state.version, snapshotId: `snap-${state.version}`, manifest: {}, stateHash: null, lastOpId: null };
  };
  // One reused session per upload lane (STOR-REUSE-01): its objects carry the session's placement and client.
  const sessions: Array<{ placementId: string; clientType?: string; appId: string; objects: number; closed: boolean }> = [];
  let inFlight = 0;
  const peak = { inFlight: 0 };
  const openUploadSession = (token: string, opened: { placementId: string; clientType?: string }, appId = "") => {
    const session = { ...opened, appId, objects: 0, closed: false };
    sessions.push(session);
    return {
      async upload(objectKey: string, payload: Uint8Array, options: Record<string, unknown> = {}) {
        if (session.closed) throw new Error("upload on a closed session");
        session.objects += 1;
        inFlight += 1;
        peak.inFlight = Math.max(peak.inFlight, inFlight);
        try {
          // Yields once so the other lanes start before this object is stored.
          await Promise.resolve();
          return await upload(token, objectKey, payload, { ...options, placementId: opened.placementId, clientType: opened.clientType }, appId);
        } finally {
          inFlight -= 1;
        }
      },
      async close() {
        session.closed = true;
      },
    };
  };
  // The fake implements only what the importer reads from each call's input and result.
  const transport = { upload, openUploadSession, fetchSnapshot, publishSnapshot } as unknown as ParrotImportTransport;
  const dump = () => ({
    version: state.version,
    objects: [...objects.keys()],
    uploads: uploads.map(({ payload, ...rest }) => ({ ...rest, payloadBytes: payload.length })),
    publishes: publishes.map(({ dbBytes, keyBase64: _key, ...rest }) => ({ ...rest, dbBytes: dbBytes.length })),
    fetches: fetches.length,
    tracks: state.dbBytes ? listParrotTracks(openParrotLibrary(state.dbBytes)).map((track) => `${track.artistName} / ${track.albumTitle} / ${track.number} ${track.title}`) : [],
  });
  return { objects, uploads, publishes, fetches, sessions, peak, state, transport, dump };
};

const info = (file: string, patch: Partial<ParrotTrackInfo> = {}): ParrotTrackInfo => ({
  file,
  artist: "Linnet Park",
  albumArtist: "Linnet Park",
  album: "Meltway",
  title: path.basename(file, path.extname(file)),
  disc: 1,
  number: 1,
  year: 2003,
  durationMs: 1000,
  bitrateKbps: 128,
  sampleRate: 44100,
  format: parrotAudioFormatFor(file)!,
  ...patch,
});

describe("importParrotFiles", () => {
  let root: string;
  let nookMp3: string;
  let nookFlac: string;
  let bigFile: string;
  let bigBytes: Uint8Array;
  const keyBase64 = randomBytes(32).toString("base64");
  const namesOf = (fileHash: string) => storedFileNames({ libraryKey: Buffer.from(keyBase64, "base64"), appId: PARROT_APP_ID, fileHash });
  const realFetch = globalThis.fetch;
  const networkCalls: string[] = [];

  beforeAll(async () => {
    root = await makeTempDir("import");
    const meltway = path.join(root, "Linnet Park", "Meltway");
    await fs.mkdir(meltway, { recursive: true });
    nookMp3 = makeAudioFixture(path.join(meltway, "13 - Nook.mp3"), { title: "Nook", artist: "Linnet Park", album: "Meltway", track: "13", date: "2003" }, 1, log);
    nookFlac = makeAudioFixture(path.join(meltway, "13 - Nook (lossless).flac"), { title: "Nook (Lossless)", artist: "Linnet Park", album: "Meltway", track: "13", date: "2003" }, 1, log);
    bigFile = path.join(root, "big.mp3");
    // No 0xFF byte, so no MPEG/ADTS frame sync: random bytes sometimes read as an
    // ADTS frame and readParrotTrackInfo threw "Invalid ADTS frame length" (ci run 34854).
    bigBytes = new Uint8Array(randomBytes(2 * CHUNK + 4321)).map((byte) => (byte === 0xff ? 0xfe : byte));
    await fs.writeFile(bigFile, bigBytes);
    log("fixtures", { root, nookMp3: (await fs.stat(nookMp3)).size, nookFlac: (await fs.stat(nookFlac)).size, big: bigBytes.length });
  });

  afterAll(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  beforeEach(() => {
    networkCalls.length = 0;
    const refuseNetwork = async (input: string | URL | Request): Promise<Response> => {
      const url = input instanceof Request ? input.url : String(input);
      networkCalls.push(url);
      throw new Error(`network call in a unit test: ${url}`);
    };
    globalThis.fetch = Object.assign(refuseNetwork, { preconnect: realFetch.preconnect });
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    log("network calls", networkCalls);
    expect(networkCalls).toEqual([]);
  });

  // @req PAR-UP-03 @req PAR-UP-04
  it("uploads tagged files as sealed chunks on their own placement and publishes the library", async () => {
    const server = createFakeServer();
    const progress: ParrotImportProgress[] = [];
    const messages: string[] = [];
    const result = await importParrotFiles([nookMp3, nookFlac], {
      token: TOKEN,
      userId: USER_ID,
      libraryKeyBase64: keyBase64,
      clientType: CLIENT_TYPE,
      splitOriginals: true,
      transport: server.transport,
      onProgress: (event) => progress.push(event),
      log: (message) => messages.push(message),
    });
    log("result", result);
    log("server", server.dump());
    log("importer log", messages);
    log("progress", progress);

    // PAR-UP-14: both songs, stored side by side, go out in one publish.
    expect(result).toEqual({ imported: [nookMp3, nookFlac], skipped: [], failed: [], snapshotVersion: 1 });
    expect(server.fetches).toEqual([{ token: TOKEN, keyBase64, appId: PARROT_APP_ID }]);
    // PAR-FMT-01: each file goes up split: its header (none for an MP3), its sound, and its own tags in an object.
    expect(server.uploads).toHaveLength(5);

    for (const [index, file] of [nookMp3, nookFlac].entries()) {
      const bytes = new Uint8Array(await fs.readFile(file));
      const fileHash = sha256Hex(bytes);
      const names = namesOf(fileHash);
      const calls = server.uploads.filter((call) => call.options.placementId === names.placementId);
      const split = splitParrotOriginal(bytes, index === 0 ? "mp3" : "flac");
      if (split.kind !== "split") throw new Error(split.reason);
      log(`uploads of ${path.basename(file)}`, { keys: calls.map((call) => call.objectKey), options: calls.map((call) => call.options), plain: bytes.length });
      const pieces = index === 0 ? [split.payload] : [split.header, split.payload];
      expect(calls.map((call) => call.objectKey)).toEqual([...pieces.map((_, idx) => names.piece("split", idx)), names.tags]);
      for (const call of calls) {
        expect(call.token).toBe(TOKEN);
        expect(call.appId).toBe(PARROT_APP_ID);
        expect(new TextDecoder().decode(call.payload.subarray(0, 4))).toBe("SFV1");
        expect(call.options).toMatchObject({ objectNamespace: "media", contentType: "application/octet-stream", clientType: CLIENT_TYPE });
      }
      // STOR-USE-02: the song still counts at the size of the file the user picked, spread over what is stored.
      const declared = calls.map(({ options: { counting } }) => {
        expect(counting).toMatchObject({ role: "source" });
        return counting && typeof counting === "object" && "declaredBytes" in counting ? Number(counting.declaredBytes) : Number.NaN;
      });
      expect(declared.reduce((sum, value) => sum + value, 0)).toBe(bytes.length);
      // Each piece decrypts to its part; the tags object holds the file's own tags.
      pieces.forEach((piece, idx) => expect(Buffer.from(decryptMediaObject(calls[idx]!.payload, keyBase64)).equals(Buffer.from(piece))).toBe(true));
      const tags = JSON.parse(new TextDecoder().decode(decryptMediaObject(calls.at(-1)!.payload, keyBase64)));
      log(`tags of ${path.basename(file)}`, tags);
      expect(tags).toEqual(split.tags);
    }

    // PAR-UP-03 / PAR-UP-14: one publish for the batch, with both songs.
    expect(server.publishes.map((call) => call.baseVersion)).toEqual([0]);
    expect(listParrotTracks(openParrotLibrary(server.publishes[0]!.dbBytes)).map((track) => track.title).sort()).toEqual(["Nook", "Nook (Lossless)"]);
    const publish = server.publishes[0]!;
    expect({ token: publish.token, keyBase64: publish.keyBase64, baseVersion: publish.baseVersion, appId: publish.appId }).toEqual({
      token: TOKEN,
      keyBase64,
      baseVersion: 0,
      appId: PARROT_APP_ID,
    });

    const db = openParrotLibrary(publish.dbBytes);
    const tracks = listParrotTracks(db);
    log("published tracks", tracks);
    expect(tracks.map((track) => [track.artistName, track.albumTitle, track.number, track.title, track.mime])).toEqual([
      ["Linnet Park", "Meltway", 13, "Nook", "audio/mpeg"],
      ["Linnet Park", "Meltway", 13, "Nook (Lossless)", "audio/flac"],
    ]);
    const file = getParrotFile(db, tracks[0]!.fileId!);
    log("nook file row", file);
    // The players read header then sound: the stored size is theirs, the user's file size is kept beside it.
    const nookBytes = new Uint8Array(await fs.readFile(nookMp3));
    const nookSplit = splitParrotOriginal(nookBytes, "mp3");
    if (nookSplit.kind !== "split") throw new Error(nookSplit.reason);
    const nookNames = namesOf(sha256Hex(nookBytes));
    expect(file!).toMatchObject({ sizeBytes: nookSplit.payload.length, headerBytes: 0, sourceSizeBytes: nookBytes.length, tagsObjectKey: `media/${nookNames.placementId}/${nookNames.tags}` });
    expect(file!.chunks).toEqual([{ idx: 0, objectKey: `media/${nookNames.placementId}/${nookNames.piece("split", 0)}`, plainOffset: 0, plainSize: file!.sizeBytes }]);
    db.close();

    // PAR-UP-04: the bytes go up as each file is through; `published` counts the library versions (one batch here, PAR-UP-14).
    const sizes = [(await fs.stat(nookMp3)).size, (await fs.stat(nookFlac)).size];
    const bytesTotal = sizes[0]! + sizes[1]!;
    expect(progress.every((event) => event.bytesTotal === bytesTotal)).toBe(true);
    const afterFirst = progress.find((event) => event.done === 1)!;
    expect(afterFirst).toMatchObject({ imported: 1, published: 1 });
    expect(afterFirst.bytesDone).toBeGreaterThanOrEqual(Math.min(...sizes));
    const bytesSeen = progress.map((event) => event.bytesDone);
    expect(bytesSeen).toEqual([...bytesSeen].sort((a, b) => a - b));
    expect(progress.at(-1)).toEqual({
      phase: "done",
      total: 2,
      done: 2,
      imported: 2,
      skipped: 0,
      failed: 0,
      currentFile: null,
      bytesDone: bytesTotal,
      bytesTotal,
      published: 1,
      waiting: false,
    });
    expect(messages.some((message) => message.includes("no library snapshot yet"))).toBe(true);
    expect(messages.some((message) => message.includes("published library snapshot v1"))).toBe(true);
  });

  // @req PAR-FMT-01: until the API turns songs in parts on (`PARROT_SPLIT_ORIGINALS`), each file is stored whole, so
  // builds that predate the format still play every song.
  it("stores each file whole, its bytes untouched and no tags object, while songs in parts are off", async () => {
    const server = createFakeServer();
    const result = await importParrotFiles([nookMp3, nookFlac], {
      token: TOKEN,
      userId: USER_ID,
      libraryKeyBase64: keyBase64,
      clientType: CLIENT_TYPE,
      transport: server.transport,
      log: (message) => log(message),
    });
    log("result", result);
    log("server", server.dump());
    expect(result.imported).toEqual([nookMp3, nookFlac]);
    expect(server.uploads).toHaveLength(2);
    const db = openParrotLibrary(server.state.dbBytes!);
    for (const track of listParrotTracks(db)) {
      const file = getParrotFile(db, track.fileId!)!;
      log("whole file row", file);
      expect(file).toMatchObject({ headerBytes: null, sourceSizeBytes: null, tagsObjectKey: null });
      const source = new Uint8Array(await fs.readFile(track.mime === "audio/flac" ? nookFlac : nookMp3));
      expect(file.sizeBytes).toBe(source.length);
      const stored = Buffer.concat(
        file.chunks.map((chunk) => decryptMediaObject(server.uploads.find((call) => chunk.objectKey.endsWith(`/${call.objectKey}`))!.payload, keyBase64))
      );
      expect(stored.equals(Buffer.from(source))).toBe(true);
    }
    db.close();
  });

  // @req PAR-FMT-01 @req PAR-UP-02: a small first piece of sound, so a player starts after 256 KiB, then 1 MiB pieces.
  it("cuts a large file's sound into a 256 KiB piece then 1 MiB pieces in order, each decrypting to its slice", async () => {
    const server = createFakeServer();
    const result = await importParrotFiles([bigFile], {
      token: TOKEN,
      userId: USER_ID,
      libraryKeyBase64: keyBase64,
      clientType: CLIENT_TYPE,
      splitOriginals: true,
      transport: server.transport,
      readInfo: async (file) => info(file, { title: "Big One" }),
      log: (message) => log(message),
    });
    log("result", result);
    log("server", server.dump());
    expect(result.imported).toEqual([bigFile]);
    const { fileId } = parrotTrackIds({ ...info(bigFile, { title: "Big One" }), fileHash: sha256Hex(bigBytes) });
    const names = namesOf(sha256Hex(bigBytes));
    expect(server.uploads.map((call) => call.objectKey)).toEqual([0, 1, 2].map((idx) => names.piece("split", idx)));
    expect(new Set(server.uploads.map((call) => call.options.placementId))).toEqual(new Set([names.placementId]));
    const plain = server.uploads.map((call) => decryptMediaObject(call.payload, keyBase64));
    const last = bigBytes.length - FIRST - CHUNK;
    expect(plain.map((part) => part.length)).toEqual([FIRST, CHUNK, last]);
    expect(Buffer.concat(plain).equals(Buffer.from(bigBytes))).toBe(true);

    const db = openParrotLibrary(server.state.dbBytes);
    const file = getParrotFile(db, fileId)!;
    log("chunk map", file.chunks);
    expect(file.chunks.map(({ idx, plainOffset, plainSize }) => ({ idx, plainOffset, plainSize }))).toEqual([
      { idx: 0, plainOffset: 0, plainSize: FIRST },
      { idx: 1, plainOffset: FIRST, plainSize: CHUNK },
      { idx: 2, plainOffset: FIRST + CHUNK, plainSize: last },
    ]);
    expect(file.chunks.every((chunk) => server.objects.has(chunk.objectKey))).toBe(true);
    db.close();
  });

  // @bugfix: an import paid a new upload session, start, websocket and end for every 1 MiB chunk, one chunk at a
  // time (PAR-UP-02).
  // @req PAR-UP-02 @req STOR-REUSE-01
  it("uploads a file's chunks side by side, each lane on one reused session closed at the end", async () => {
    const server = createFakeServer();
    const fileHash = sha256Hex(bigBytes);
    const result = await importParrotFiles([bigFile], {
      token: TOKEN,
      userId: USER_ID,
      libraryKeyBase64: keyBase64,
      clientType: CLIENT_TYPE,
      transport: server.transport,
      readInfo: async (file) => info(file, { title: "Big One" }),
    });
    log("sessions", server.sessions, "peak", server.peak);
    expect(result.imported).toEqual([bigFile]);
    // Three chunks: three lanes, all in flight at once, one object each.
    expect(server.peak.inFlight).toBe(3);
    expect(server.sessions).toEqual(
      [1, 2, 3].map(() => ({ placementId: namesOf(fileHash).placementId, clientType: CLIENT_TYPE, appId: PARROT_APP_ID, objects: 1, closed: true }))
    );
  });

  it("sends every chunk through its own upload when the transport has no reusable session", async () => {
    const server = createFakeServer();
    const { openUploadSession: _none, ...withoutSessions } = server.transport;
    const result = await importParrotFiles([bigFile], {
      token: TOKEN,
      userId: USER_ID,
      libraryKeyBase64: keyBase64,
      clientType: CLIENT_TYPE,
      transport: withoutSessions,
      readInfo: async (file) => info(file, { title: "Big One" }),
    });
    expect(result.imported).toEqual([bigFile]);
    expect(server.sessions).toEqual([]);
    const names = namesOf(sha256Hex(bigBytes));
    expect(server.uploads.map((call) => call.objectKey)).toEqual([0, 1, 2].map((idx) => names.piece("whole", idx)));
    expect(server.uploads.every((call) => call.options.placementId === names.placementId)).toBe(true);
  });

  it("fails the file when one chunk fails, stops the other lanes and closes every session", async () => {
    const server = createFakeServer();
    const refused = namesOf(sha256Hex(bigBytes)).piece("whole", 1);
    server.state.failUpload = (objectKey) => objectKey === refused;
    const result = await importParrotFiles([bigFile, nookMp3], {
      token: TOKEN,
      userId: USER_ID,
      libraryKeyBase64: keyBase64,
      clientType: CLIENT_TYPE,
      transport: server.transport,
      readInfo: async (file) => info(file, { title: file === bigFile ? "Big One" : "Nook" }),
    });
    log("result", result, "sessions", server.sessions);
    expect(result.failed).toEqual([{ file: bigFile, error: `upload refused: ${refused}` }]);
    expect(result.imported).toEqual([nookMp3]);
    expect(server.sessions.every((session) => session.closed)).toBe(true);
    expect(listParrotTracks(openParrotLibrary(server.state.dbBytes!)).map((track) => track.title)).toEqual(["Nook"]);
  });

  it("waits for a lost connection instead of failing the songs @req INGS-RESUME-01[parrot]", async () => {
    const server = createFakeServer();
    server.state.failUpload = () => {
      if (server.uploads.length <= 20) throw new Error("fetch failed");
      return false;
    };
    const waiting: boolean[] = [];
    const result = await importParrotFiles([bigFile, nookMp3], {
      token: TOKEN,
      userId: USER_ID,
      libraryKeyBase64: keyBase64,
      clientType: CLIENT_TYPE,
      transport: server.transport,
      retryWait: async () => {},
      onProgress: (progress) => {
        if (waiting.at(-1) !== progress.waiting) waiting.push(progress.waiting);
      },
      readInfo: async (file) => info(file, { title: file === bigFile ? "Big One" : "Nook" }),
    });
    log("result", result, "waiting", waiting);
    expect(result.failed).toEqual([]);
    expect([...result.imported].sort()).toEqual([bigFile, nookMp3].sort());
    expect(waiting).toEqual([false, true, false]);
  });

  it("skips files already in the library when the import runs again", async () => {
    const server = createFakeServer();
    const options = { token: TOKEN, userId: USER_ID, libraryKeyBase64: keyBase64, clientType: CLIENT_TYPE, splitOriginals: true, transport: server.transport, log: (message: string) => log(message) };
    await importParrotFiles([nookMp3], options);
    const uploadsAfterFirst = server.uploads.length;
    const second = await importParrotFiles([nookMp3, nookFlac], options);
    log("second run", second);
    log("server", server.dump());
    expect(second).toEqual({ imported: [nookFlac], skipped: [nookMp3], failed: [], snapshotVersion: 2 });
    // The FLAC only: its header, its sound and its tags.
    expect(server.uploads.length - uploadsAfterFirst).toBe(3);
    expect(server.publishes.map((call) => call.baseVersion)).toEqual([0, 1]);

    const third = await importParrotFiles([nookMp3, nookFlac], options);
    log("third run", third);
    expect(third).toEqual({ imported: [], skipped: [nookMp3, nookFlac], failed: [], snapshotVersion: null });
    expect(server.publishes).toHaveLength(2);
  });

  // @req PAR-UP-14
  it("publishes songs in batches, each batch as soon as it is full, so an interrupted import keeps what it uploaded", async () => {
    const server = createFakeServer();
    const shown: Array<{ version: number; songs: number }> = [];
    const files = [nookMp3, nookFlac, bigFile];
    const result = await importParrotFiles(files, {
      token: TOKEN,
      userId: USER_ID,
      libraryKeyBase64: keyBase64,
      clientType: CLIENT_TYPE,
      transport: server.transport,
      publishBatchSongs: 2,
      // Only a full batch (or the end of the import) publishes.
      publishBatchMs: 60_000,
      readInfo: async (file) => info(file, { number: files.indexOf(file) + 1 }),
      // #2509: the app shows each publish from the importer's own library, so it hears of each with its songs.
      onPublished: ({ version, db }) => {
        shown.push({ version, songs: listParrotTracks(db).length });
      },
    });
    log("result", result);
    log("server", server.dump());
    expect(result.imported).toEqual(files);
    expect(server.publishes.length).toBeLessThanOrEqual(2);
    expect(result.snapshotVersion).toBe(server.publishes.length);
    const songs = server.publishes.map((call) => listParrotTracks(openParrotLibrary(call.dbBytes)).length);
    expect(songs.at(-1)).toBe(3);
    if (songs.length === 2) expect(songs[0]).toBeGreaterThanOrEqual(2);
    expect(shown).toEqual(songs.map((count, index) => ({ version: index + 1, songs: count })));
  });

  // @req PAR-UP-02 PAR-UP-13
  it("uploads the songs side by side and publishes them together once nothing else can join", async () => {
    const server = createFakeServer();
    const files = [nookMp3, nookFlac];
    const events: string[] = [];
    const { placementId: secondPlacement } = namesOf(sha256Hex(new Uint8Array(await fs.readFile(nookFlac))));
    // The first song's upload waits until the second is uploading: run one after the other, the import never ends.
    const secondUploading = Promise.withResolvers<void>();
    const upload: typeof server.transport.upload = async (token, objectKey, payload, options, appId) => {
      events.push(`upload ${objectKey}`);
      if (options?.placementId === secondPlacement) secondUploading.resolve();
      else await secondUploading.promise;
      return server.transport.upload(token, objectKey, payload, options, appId);
    };
    const publishSnapshot: typeof server.transport.publishSnapshot = async (input) => {
      events.push(`publish ${listParrotTracks(openParrotLibrary(input.dbBytes)).length}`);
      return server.transport.publishSnapshot(input);
    };
    const result = await importParrotFiles(files, {
      token: TOKEN,
      userId: USER_ID,
      libraryKeyBase64: keyBase64,
      clientType: CLIENT_TYPE,
      transport: { ...server.transport, upload, openUploadSession: undefined, publishSnapshot },
      publishBatchMs: 60_000,
      readInfo: async (file) => info(file, { number: files.indexOf(file) + 1 }),
    });
    log("events", events);
    expect(result.imported).toEqual(files);
    expect(events.filter((event) => event.startsWith("publish"))).toEqual(["publish 2"]);
  });

  // @bugfix: the picked folders reach readInfo, so folder names above them never become album or artist names.
  it("hands each file the deepest picked folder it was found under", async () => {
    const server = createFakeServer();
    const meltway = path.dirname(nookMp3);
    const seen: Array<[string, string | undefined]> = [];
    await importParrotFiles([nookMp3, bigFile], {
      token: TOKEN,
      userId: USER_ID,
      libraryKeyBase64: keyBase64,
      clientType: CLIENT_TYPE,
      transport: server.transport,
      roots: [root, `${meltway}${path.sep}`],
      readInfo: async (file, pickedRoot) => {
        seen.push([path.relative(root, file), pickedRoot && path.relative(root, pickedRoot)]);
        return info(file);
      },
    });
    log("readInfo calls", seen);
    // Songs are probed side by side (PAR-UP-13): which one reaches readInfo first is not part of the contract.
    expect([...seen].sort(([a], [b]) => a.localeCompare(b))).toEqual([
      ["big.mp3", ""],
      [path.relative(root, nookMp3), path.join("Linnet Park", "Meltway")],
    ]);
  });

  it("records one failing file and imports the others", async () => {
    const server = createFakeServer();
    const missing = path.join(root, "gone.mp3");
    // Only the big file has a third piece: the small FLAC is now its header plus one sound piece (PAR-FMT-01).
    const third = namesOf(sha256Hex(bigBytes)).piece("whole", 2);
    server.state.failUpload = (objectKey) => objectKey === third;
    const result = await importParrotFiles([nookMp3, missing, bigFile, nookFlac], {
      token: TOKEN,
      userId: USER_ID,
      libraryKeyBase64: keyBase64,
      clientType: CLIENT_TYPE,
      transport: server.transport,
      log: (message) => log(message),
    });
    log("result", result);
    log("server", server.dump());
    expect(result.imported).toEqual([nookMp3, nookFlac]);
    expect(result.skipped).toEqual([]);
    expect(result.failed.map((entry) => entry.file)).toEqual([missing, bigFile]);
    expect(result.failed[0]!.error).toContain("ENOENT");
    expect(result.failed[1]!.error).toContain("upload refused");
    expect(server.dump().tracks).toEqual(["Linnet Park / Meltway / 13 Nook", "Linnet Park / Meltway / 13 Nook (Lossless)"]);
  });

  it("replays the batch on the newer snapshot when another device published meanwhile", async () => {
    const server = createFakeServer();
    const options = { token: TOKEN, userId: USER_ID, libraryKeyBase64: keyBase64, clientType: CLIENT_TYPE, transport: server.transport };
    await importParrotFiles([nookMp3], options);
    // Another device, starting from the same v1, publishes v2 with one more song while this import runs.
    const other = createFakeServer();
    other.state.version = server.state.version;
    other.state.dbBytes = server.state.dbBytes;
    await importParrotFiles([bigFile], { ...options, transport: other.transport, readInfo: async (file) => info(file, { title: "From Phone", album: "Other" }) });
    expect(other.state.version).toBe(2);
    server.state.conflictOnce = () => {
      server.state.version += 1;
      server.state.dbBytes = other.state.dbBytes;
    };
    const messages: string[] = [];
    const result = await importParrotFiles([nookFlac], { ...options, log: (message) => messages.push(message) });
    log("result", result);
    log("importer log", messages);
    log("server", server.dump());
    expect(result).toEqual({ imported: [nookFlac], skipped: [], failed: [], snapshotVersion: 3 });
    expect(server.publishes.map((call) => call.baseVersion)).toEqual([0, 1, 2]);
    expect(messages.some((message) => message.includes("publish on v1 failed (library_db_conflict"))).toBe(true);
    expect(server.dump().tracks).toEqual([
      "Linnet Park / Meltway / 13 Nook",
      "Linnet Park / Meltway / 13 Nook (Lossless)",
      "Linnet Park / Other / 1 From Phone",
    ]);
  });

  // @req PRIV-SRV-06: an older Parrot names the pieces of a file another way. Both devices adding the same file must
  // end with one song, and with nothing left in storage.
  it("keeps one song when an older Parrot added the same file meanwhile, and the clean-up removes the pieces no song uses", async () => {
    const options = { token: TOKEN, userId: USER_ID, libraryKeyBase64: keyBase64, clientType: CLIENT_TYPE };
    const older = createFakeServer();
    await importParrotFiles([nookMp3], { ...options, transport: older.transport });
    const oldKey = "media/22222222-2222-4222-8222-222222222222/tf-0123/chunk-00000";
    const olderDb = openParrotLibrary(older.state.dbBytes);
    olderDb.exec(`UPDATE track_file_chunks SET object_key = '${oldKey}'`);
    const olderBytes = serializeParrotLibrary(olderDb);
    olderDb.close();

    const server = createFakeServer();
    server.state.conflictOnce = () => {
      server.state.version = 1;
      server.state.dbBytes = olderBytes;
      server.objects.set(oldKey, older.uploads[0]!.payload);
    };
    const result = await importParrotFiles([nookMp3], { ...options, transport: server.transport });
    log("result", result);
    log("server", server.dump());
    expect(result.failed).toEqual([]);
    expect(server.dump().tracks).toEqual(["Linnet Park / Meltway / 13 Nook"]);
    const db = openParrotLibrary(server.state.dbBytes);
    const query: ParrotLibraryQuery = <Row,>(sql: string, params: readonly (string | number | null)[] = []) => db.prepare(sql).all(...params) as Row[];
    const bytes = new Uint8Array(await fs.readFile(nookMp3));
    const names = namesOf(sha256Hex(bytes));
    const newKey = `media/${names.placementId}/${names.piece("whole", 0)}`;
    expect(query<{ k: string }>("SELECT object_key AS k FROM track_file_chunks")).toEqual([{ k: newKey }]);
    // The song plays from the pieces it names.
    expect(sha256Hex(decryptMediaObject(server.objects.get(newKey)!, keyBase64))).toBe(sha256Hex(bytes));

    expect(server.objects.size).toBe(2);
    const day = 24 * 60 * 60 * 1000;
    const cleanAfter = (days: number) =>
      deleteParrotLeftovers({
        listStored: async () => [...server.objects.keys()].map((key) => ({ key, updatedAt: new Date(0).toISOString() })),
        serverVersion: async () => server.state.version,
        openVersion: () => server.state.version,
        query,
        remove: async (keys) => keys.forEach((key) => server.objects.delete(key)),
        now: () => days * day,
      });
    expect(await cleanAfter(6)).toMatchObject({ deleted: 0, protectedCount: 1 });
    expect(await cleanAfter(8)).toMatchObject({ deleted: 1 });
    expect([...server.objects.keys()]).toEqual([newKey]);
    db.close();
  });

  // @req PRIV-SRV-06: the names follow the library key, so another key gives other names.
  it("stores a file half sent under an earlier library key again, whole, as one song", async () => {
    const server = createFakeServer();
    const options = { token: TOKEN, userId: USER_ID, clientType: CLIENT_TYPE, transport: server.transport, readInfo: async (file: string) => info(file, { title: "Big One" }) };
    const third = namesOf(sha256Hex(bigBytes)).piece("whole", 2);
    server.state.failUpload = (objectKey) => objectKey === third;
    expect((await importParrotFiles([bigFile], { ...options, libraryKeyBase64: keyBase64 })).failed).toHaveLength(1);
    const newKey = randomBytes(32).toString("base64");
    expect(await importParrotFiles([bigFile], { ...options, libraryKeyBase64: newKey })).toMatchObject({ imported: [bigFile], failed: [] });
    const db = openParrotLibrary(server.state.dbBytes);
    const tracks = listParrotTracks(db);
    expect(tracks).toHaveLength(1);
    const pieces = getParrotFile(db, tracks[0]!.fileId!)!.chunks.map(({ objectKey }) => decryptMediaObject(server.objects.get(objectKey)!, newKey));
    db.close();
    expect(Buffer.concat(pieces).equals(Buffer.from(bigBytes))).toBe(true);
    // A song the library holds is known by its content, whatever key named its pieces.
    const uploads = server.uploads.length;
    expect(await importParrotFiles([bigFile], { ...options, libraryKeyBase64: randomBytes(32).toString("base64") })).toMatchObject({ skipped: [bigFile] });
    expect(server.uploads).toHaveLength(uploads);
  });

  // @bugfix: a between-songs publish that met other saves twice counted its song as failed ("13 imported, 1 failed",
  // Jobs showing "version_conflict") though the song went out with the next publish.
  it("keeps a song whose between-songs publish met other saves twice as imported, and publishes it with the next one", async () => {
    const server = createFakeServer();
    server.state.conflicts = 2;
    const messages: string[] = [];
    const result = await importParrotFiles([nookMp3, nookFlac], {
      token: TOKEN,
      userId: USER_ID,
      libraryKeyBase64: keyBase64,
      clientType: CLIENT_TYPE,
      transport: server.transport,
      log: (message) => messages.push(message),
    });
    log("result", result);
    log("importer log", messages);
    log("publishes", server.publishes.map((call) => call.baseVersion));
    log("server", server.dump());
    expect(result.imported).toEqual([nookMp3, nookFlac]);
    expect(result.failed).toEqual([]);
    expect(server.dump().tracks).toEqual(["Linnet Park / Meltway / 13 Nook", "Linnet Park / Meltway / 13 Nook (Lossless)"]);
    expect(result.snapshotVersion).toBe(server.state.version);
  });

  it("tries the last publish again when it meets other saves twice, so the import still ends", async () => {
    const server = createFakeServer();
    server.state.conflicts = 4;
    const messages: string[] = [];
    const result = await importParrotFiles([nookMp3], {
      token: TOKEN,
      userId: USER_ID,
      libraryKeyBase64: keyBase64,
      clientType: CLIENT_TYPE,
      transport: server.transport,
      log: (message) => messages.push(message),
    });
    log("result", result);
    log("importer log", messages);
    log("publishes", server.publishes.map((call) => call.baseVersion));
    expect(result).toEqual({ imported: [nookMp3], skipped: [], failed: [], snapshotVersion: 5 });
    expect(server.dump().tracks).toEqual(["Linnet Park / Meltway / 13 Nook"]);
  });

  /** The app's save queue: one save at a time, in order. */
  const createQueue = () => {
    let tail: Promise<unknown> = Promise.resolve();
    return <T,>(save: () => Promise<T>): Promise<T> => {
      const next = tail.then(save, save);
      tail = next.catch(() => undefined);
      return next;
    };
  };

  // @bugfix @regression-proof: the import published beside the app's save queue, so a song edit saved meanwhile was
  // refused twice in a row and failed with version_conflict (Bugsink PARROT-DESKTOP-19).
  it("waits its turn in the app's save queue, so a save under way never meets the import's publish", async () => {
    const server = createFakeServer();
    server.state.version = 1;
    server.state.dbBytes = serializeParrotLibrary(openParrotLibrary(null));
    const queue = createQueue();
    const messages: string[] = [];
    const shown: number[] = [];
    // The import wants to publish: it asked for its turn, or (the bug) its publish reached the server without one.
    const wanted = Promise.withResolvers<void>();
    const importTransport = {
      ...server.transport,
      publishSnapshot: async (input: Parameters<ParrotImportTransport["publishSnapshot"]>[0]) => {
        const answer = await server.transport.publishSnapshot(input);
        wanted.resolve();
        return answer;
      },
    } as ParrotImportTransport;
    // A slow save already in the queue: it read v1 and sends its library only after the import wants to publish.
    const edit = queue(async () => {
      const baseVersion = server.state.version;
      const dbBytes = server.state.dbBytes!;
      await wanted.promise;
      return server.transport.publishSnapshot({ token: TOKEN, keyBase64, dbBytes, baseVersion, appId: "parrot" } as Parameters<ParrotImportTransport["publishSnapshot"]>[0]);
    });
    const [saved, result] = await Promise.all([
      edit.then((answer) => answer.version, (error: unknown) => String(error)),
      importParrotFiles([nookMp3], {
        token: TOKEN,
        userId: USER_ID,
        libraryKeyBase64: keyBase64,
        clientType: CLIENT_TYPE,
        transport: importTransport,
        saveTurn: (save) => {
          wanted.resolve();
          return queue(save);
        },
        onPublished: async ({ version }) => {
          await Promise.resolve();
          shown.push(version);
        },
        log: (message) => messages.push(message),
      }),
    ]);
    log("save beside an import", { saved, result, shown, messages, bases: server.publishes.map((call) => call.baseVersion) });
    expect(saved).toBe(2);
    expect(result).toMatchObject({ imported: [nookMp3], failed: [], snapshotVersion: 3 });
    expect(shown).toEqual([3]);
    expect(server.dump().tracks).toEqual(["Linnet Park / Meltway / 13 Nook"]);
  });

  it("refuses a library key that is not 32 bytes", async () => {
    const server = createFakeServer();
    await expect(
      importParrotFiles([nookMp3], { token: TOKEN, userId: USER_ID, libraryKeyBase64: randomBytes(16).toString("base64"), clientType: CLIENT_TYPE, transport: server.transport })
    ).rejects.toThrow("the library key must be 32 bytes of base64");
    log("server", server.dump());
    expect(server.fetches).toHaveLength(0);
  });

  it("stops on abort without recording the file as failed", async () => {
    const server = createFakeServer();
    const controller = new AbortController();
    server.state.failUpload = () => {
      controller.abort(new Error("user cancelled"));
      return false;
    };
    let thrown: unknown;
    try {
      await importParrotFiles([bigFile, nookMp3], {
        token: TOKEN,
        userId: USER_ID,
        libraryKeyBase64: keyBase64,
        clientType: CLIENT_TYPE,
        transport: server.transport,
        signal: controller.signal,
        readInfo: async (file) => info(file),
      });
    } catch (error) {
      thrown = error;
    }
    log("abort error", String(thrown));
    log("server", server.dump());
    expect(String(thrown)).toContain("user cancelled");
    // How many chunks were in flight when the cancel came depends on the machine's load and on how many songs upload
    // at once (PAR-UP-13), so only the cancel itself and the missing publish are fixed; that no chunk starts after a
    // cancel is [PARROT-INGEST-PLAYBACK-GATE-001]'s slots test.
    expect(server.uploads.length).toBeGreaterThanOrEqual(1);
    expect(server.publishes).toHaveLength(0);
  });
});

// @req PAR-META-04 @req PAR-COPY-01
describe("importParrotFiles album covers", () => {
  let root: string;
  let withPicture: string;
  let withoutPicture: string;
  const keyBase64 = randomBytes(32).toString("base64");
  const clog = testLog("PARROT-INGEST-IMPORTER-COVERS");

  beforeAll(async () => {
    root = await makeTempDir("covers");
    const album = path.join(root, "Linnet Park", "Hollow Signal");
    await fs.mkdir(album, { recursive: true });
    const picture = makeCoverPicture(path.join(root, "cover.jpg"));
    const tags = { artist: "Linnet Park", album: "Hollow Signal", date: "2000" };
    withPicture = makeAudioFixture(path.join(album, "01 - Paperboat.mp3"), { ...tags, title: "Paperboat", track: "1", picture }, 1, clog);
    withoutPicture = makeAudioFixture(path.join(album, "02 - One Step Farther.mp3"), { ...tags, title: "One Step Farther", track: "2" }, 1, clog);
    clog("fixtures", { root, withPicture: (await fs.stat(withPicture)).size, withoutPicture: (await fs.stat(withoutPicture)).size });
  });

  afterAll(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  const albumOf = (dbBytes: Uint8Array) => {
    const db = openParrotLibrary(dbBytes);
    const albums = listParrotAlbums(db);
    db.close();
    clog("albums", albums);
    expect(albums).toHaveLength(1);
    return albums[0]!;
  };

  it("stores the file's picture as the album's encrypted cover, and a later song without one keeps it", async () => {
    const server = createFakeServer();
    const messages: string[] = [];
    const options = { token: TOKEN, userId: USER_ID, libraryKeyBase64: keyBase64, clientType: CLIENT_TYPE, transport: server.transport, log: (m: string) => messages.push(m) };
    const result = await importParrotFiles([withPicture, withoutPicture], options);
    clog("result", result);
    clog("importer log", messages);
    clog("server", server.dump());
    expect(result.imported).toEqual([withPicture, withoutPicture]);

    const coverUploads = server.uploads.filter((call) => call.options.objectNamespace === "library");
    expect(coverUploads).toHaveLength(1);
    expect(coverUploads[0]!.appId).toBe(PARROT_APP_ID);
    // STOR-USE-02: a cover counts at its stored bytes.
    expect(coverUploads[0]!.options).toEqual({ objectNamespace: "library", contentType: "application/octet-stream", clientType: CLIENT_TYPE, counting: { role: "artwork" } });
    expect(coverUploads[0]!.objectKey).toMatch(/^assets\/[0-9a-f-]{36}$/);

    const album = albumOf(server.state.dbBytes!);
    expect(album.coverObjectKey).toBe(coverUploads[0]!.objectKey);
    const embedded = (await readParrotTrackInfo(withPicture)).cover!;
    clog("embedded picture", { bytes: embedded.bytes.length, mime: embedded.mime });
    expect(embedded.mime).toBe("image/jpeg");
    expect(pictureMime(embedded.bytes)).toBe("image/jpeg");
    const sealed = server.objects.get(album.coverObjectKey!)!;
    // The stored object is sealed, never the plain picture, and opens with the library key to the file's picture.
    expect(Buffer.from(sealed).includes(Buffer.from(embedded.bytes.subarray(0, 64)))).toBe(false);
    expect(Buffer.from(await openCover(sealed, keyBase64)).equals(Buffer.from(embedded.bytes))).toBe(true);
    expect((await readParrotTrackInfo(withoutPicture)).cover).toBeNull();

    // A later import of a song without a picture leaves the cover alone.
    const later = await importParrotFiles([withoutPicture], options);
    clog("later run", later);
    expect(albumOf(server.state.dbBytes!).coverObjectKey).toBe(album.coverObjectKey);
  });

  it("fills in a missing cover from a file already in the library when the import runs again", async () => {
    const server = createFakeServer();
    server.state.failUpload = (objectKey) => objectKey.startsWith("assets/");
    const messages: string[] = [];
    const options = { token: TOKEN, userId: USER_ID, libraryKeyBase64: keyBase64, clientType: CLIENT_TYPE, transport: server.transport, log: (m: string) => messages.push(m) };
    const first = await importParrotFiles([withPicture, withoutPicture], options);
    clog("first run (cover upload refused)", { first, messages });
    expect(first.imported).toEqual([withPicture, withoutPicture]);
    expect(first.failed).toEqual([]);
    expect(albumOf(server.state.dbBytes!).coverObjectKey).toBeNull();
    // One failed try per album and run: the second song does not retry it.
    expect(server.uploads.filter((call) => call.objectKey.startsWith("assets/"))).toHaveLength(1);

    server.state.failUpload = null;
    messages.length = 0;
    const second = await importParrotFiles([withPicture, withoutPicture], options);
    clog("second run", { second, messages, server: server.dump() });
    // The first run published its two songs together (v1); the cover found now is v2.
    expect(second).toEqual({ imported: [], skipped: [withPicture, withoutPicture], failed: [], snapshotVersion: 2 });
    const album = albumOf(server.state.dbBytes!);
    expect(album.coverObjectKey).toMatch(/^assets\//);
    expect(server.objects.has(album.coverObjectKey!)).toBe(true);
  });

  const widthOf = async (sealed: Uint8Array) => jpeg.decode(await openCover(sealed, keyBase64), { useTArray: true }).width;

  it("stores a large picture as a 1200 px copy and a 500 px small copy, never the print-size original", async () => {
    const dir = path.join(root, "Big", "Meltway");
    await fs.mkdir(dir, { recursive: true });
    const picture = makeCoverPicture(path.join(root, "big.jpg"), "blue", 2000);
    const big = makeAudioFixture(path.join(dir, "01 - Forecast.mp3"), { artist: "Big", album: "Meltway", title: "Forecast", track: "1", picture }, 1, clog);
    const server = createFakeServer();
    const messages: string[] = [];
    const result = await importParrotFiles([big], { token: TOKEN, userId: USER_ID, libraryKeyBase64: keyBase64, clientType: CLIENT_TYPE, transport: server.transport, log: (m: string) => messages.push(m) });
    clog("big picture run", { result, messages });
    const album = albumOf(server.state.dbBytes!);
    expect(album.coverObjectKey).toMatch(/^assets\//);
    expect(album.coverThumbObjectKey).toMatch(/^assets\//);
    expect(server.uploads.filter((call) => call.objectKey.startsWith("assets/"))).toHaveLength(2);
    const large = server.objects.get(album.coverObjectKey!)!;
    const thumb = server.objects.get(album.coverThumbObjectKey!)!;
    const embedded = (await readParrotTrackInfo(big)).cover!;
    clog("sizes", { embedded: embedded.bytes.length, large: large.length, thumb: thumb.length });
    expect(await widthOf(large)).toBe(1200);
    expect(await widthOf(thumb)).toBe(500);
    expect(thumb.length).toBeLessThan(large.length);
    await fs.rm(path.join(root, "Big"), { recursive: true, force: true });
  });

  it("gives an album imported before small copies existed its two copies at the next import", async () => {
    const dir = path.join(root, "Old", "Minutes");
    await fs.mkdir(dir, { recursive: true });
    const picture = makeCoverPicture(path.join(root, "old.jpg"), "green", 1600);
    const song = makeAudioFixture(path.join(dir, "01 - Wake.mp3"), { artist: "Old", album: "Minutes", title: "Woken", track: "1", picture }, 1, clog);
    const server = createFakeServer();
    const options = { token: TOKEN, userId: USER_ID, libraryKeyBase64: keyBase64, clientType: CLIENT_TYPE, transport: server.transport, log: clog };
    await importParrotFiles([song], options);
    // Make it look like a library from before small copies: one cover key, no small copy.
    const db = openParrotLibrary(server.state.dbBytes!);
    db.exec("UPDATE albums SET cover_thumb_object_key = NULL");
    server.state.dbBytes = serializeParrotLibrary(db);
    db.close();
    const before = albumOf(server.state.dbBytes!);
    expect(before.coverThumbObjectKey).toBeNull();

    const again = await importParrotFiles([song], options);
    clog("second run", again);
    const after = albumOf(server.state.dbBytes!);
    expect(after.coverThumbObjectKey).toMatch(/^assets\//);
    expect(after.coverObjectKey).not.toBe(before.coverObjectKey);
    expect(await widthOf(server.objects.get(after.coverThumbObjectKey!)!)).toBe(500);

    // A third run has nothing left to add.
    const uploads = server.uploads.length;
    await importParrotFiles([song], options);
    expect(server.uploads.length).toBe(uploads);
    await fs.rm(path.join(root, "Old"), { recursive: true, force: true });
  });
});

/**
 * @test-id PARROT-INGEST-IMPORTER-LOOKUPS-001
 * @why Chris 2026-11-15 (#2504, #2505): after importing Meltway, the lyrics were not there until he pressed "Fetch
 *   lyrics", and Linnet Park had no photo at first although the import review had shown it. The import now asks both
 *   while each file uploads: a song goes out with its lyrics (or the final "no lyrics"), and the artist's photo goes
 *   out with the import instead of after it.
 */
// @req PAR-LYR-01 @req PAR-META-15 @req PAR-UP-03
describe("importParrotFiles lyrics and artist photos", () => {
  let root: string;
  let nook: string;
  let fable: string;
  let photo: Uint8Array;
  const keyBase64 = randomBytes(32).toString("base64");
  const llog = testLog("PARROT-INGEST-IMPORTER-LOOKUPS-001");
  const LP_ID = "5e1c0a2d-4b7f-4c3a-9d21-7a6b3c9e0f15";
  const CREDIT = { author: "Test Photographer", licence: "CC BY-SA 4.0", licenceUrl: "https://creativecommons.org/licenses/by-sa/4.0/" };

  beforeAll(async () => {
    root = await makeTempDir("lookups");
    const dir = path.join(root, "Linnet Park", "Meltway");
    await fs.mkdir(dir, { recursive: true });
    const tags = { artist: "Linnet Park", album: "Meltway", date: "2003" };
    nook = makeAudioFixture(path.join(dir, "13 - Nook.mp3"), { ...tags, title: "Nook", track: "13" }, 1, llog);
    fable = makeAudioFixture(path.join(dir, "07 - Fable.mp3"), { ...tags, title: "Fable", track: "7" }, 1, llog);
    photo = new Uint8Array(await fs.readFile(makeCoverPicture(path.join(root, "linnet-park.jpg"), "purple", 800)));
  });

  afterAll(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  /** The tags with the album artist's catalog id the import review matched. */
  const matched = async (file: string) => ({ ...(await readParrotTrackInfo(file)), albumArtistMusicId: LP_ID });
  const base = (server: { transport: ParrotImportTransport }, messages: string[]) => ({
    token: TOKEN,
    userId: USER_ID,
    libraryKeyBase64: keyBase64,
    clientType: CLIENT_TYPE,
    transport: server.transport,
    readInfo: matched,
    lyricsGapMs: 0,
    log: (message: string) => {
      messages.push(message);
      llog(message);
    },
  });
  const lyricsIn = (dbBytes: Uint8Array) => {
    const db = openParrotLibrary(dbBytes);
    const rows = db.prepare("SELECT t.title AS title, l.plain AS plain, l.source AS source FROM tracks t LEFT JOIN lyrics l ON l.track_id = t.id ORDER BY t.title").all();
    db.close();
    return rows;
  };
  const artistsIn = (dbBytes: Uint8Array) => {
    const db = openParrotLibrary(dbBytes);
    const rows = db
      .prepare("SELECT name, music_id AS musicId, picture_object_key AS pictureObjectKey, picture_thumb_object_key AS thumb, picture_author AS author, picture_tried_at AS triedAt FROM artists")
      .all() as Array<{ name: string; musicId: string | null; pictureObjectKey: string | null; thumb: string | null; author: string | null; triedAt: number | null }>;
    db.close();
    return rows;
  };

  it("publishes each new song together with its looked-up lyrics, or the final 'no lyrics'", async () => {
    const server = createFakeServer();
    const messages: string[] = [];
    const asked: unknown[] = [];
    const result = await importParrotFiles([nook, fable], {
      ...base(server, messages),
      lookupLyrics: async (question) => {
        asked.push(question);
        return question.title === "Nook" ? { plain: "Fake plain lyric for a nook test tone", synced: null } : { plain: null, synced: null };
      },
    });
    llog("result", result);
    llog("questions", asked);
    expect(result.imported).toEqual([nook, fable]);
    // The songs are identified side by side (PAR-UP-13): each is asked once, in either order.
    expect(asked).toHaveLength(2);
    expect(asked).toEqual(
      expect.arrayContaining([
        { artist: "Linnet Park", title: "Nook", album: "Meltway", durationMs: expect.any(Number) },
        { artist: "Linnet Park", title: "Fable", album: "Meltway", durationMs: expect.any(Number) },
      ])
    );
    // The first publish of each song already carries its lyrics: it is never playable without them.
    for (const call of server.publishes) {
      const published = lyricsIn(call.dbBytes);
      llog("publish", published);
      for (const row of published as Array<{ title: string; source: string | null }>) expect({ title: row.title, source: row.source }).toEqual({ title: row.title, source: row.title === "Nook" ? "fetched" : "none" });
    }
    const last = lyricsIn(server.state.dbBytes!);
    llog("last publish", last);
    expect(last).toEqual([
      { title: "Fable", plain: null, source: "none" },
      { title: "Nook", plain: "Fake plain lyric for a nook test tone", source: "fetched" },
    ]);
  });

  // @bugfix: the lyrics lookup an import starts for each new song left out the song's matched catalog id, though the
  // import stores it on the song, so our lyrics copy's direct read by song id went unused for every imported song.
  // @req PAR-LYR-01[parrot]
  it("sends the matched song's catalog id with the lyrics lookup it starts, and never an outside source's id", async () => {
    const NOOK_ID = "6f1c2a3b-0000-4000-8000-00000000c0de";
    const server = createFakeServer();
    const messages: string[] = [];
    const asked: Array<{ title: string; id?: string }> = [];
    const result = await importParrotFiles([nook, fable], {
      ...base(server, messages),
      // Nook was matched to a song of our copy; Fable only to an outside source's song.
      readInfo: async (file: string) => ({ ...(await matched(file)), trackMusicId: file === nook ? NOOK_ID : "dQw4w9WgXcQ" }),
      lookupLyrics: async (question) => {
        asked.push(question);
        return { plain: null, synced: null };
      },
    });
    llog("result", result);
    llog("questions", asked);
    expect(result.imported).toEqual([nook, fable]);
    expect(asked).toHaveLength(2);
    expect(asked.find((question) => question.title === "Nook")).toMatchObject({ artist: "Linnet Park", title: "Nook", id: NOOK_ID });
    expect(asked.find((question) => question.title === "Fable")).not.toHaveProperty("id");
  });

  it("asks nothing for a song whose file has lyrics, and names the songs whose lookup failed or was too slow", async () => {
    const server = createFakeServer();
    const messages: string[] = [];
    const asked: string[] = [];
    const unasked: string[] = [];
    const withWords = async (file: string) => ({ ...(await matched(file)), ...(file === nook ? { lyrics: { plain: "From the file", synced: null } } : {}) });
    const result = await importParrotFiles([nook, fable], {
      ...base(server, messages),
      readInfo: withWords,
      lookupLyrics: async (question) => {
        asked.push(question.title);
        throw Object.assign(new Error("lookup unavailable"), { status: 500 });
      },
      onLyricsUnasked: (trackId) => unasked.push(trackId),
    });
    llog("failed lookup", { result, asked, unasked });
    expect(asked).toEqual(["Fable"]);
    const fableId = parrotTrackIds({ ...(await matched(fable)), fileHash: sha256Hex(await fs.readFile(fable)) }).trackId;
    expect(unasked).toEqual([fableId]);
    expect(lyricsIn(server.state.dbBytes!)).toEqual([
      { title: "Fable", plain: null, source: null },
      { title: "Nook", plain: "From the file", source: "file" },
    ]);

    const slow = createFakeServer();
    const slowUnasked: string[] = [];
    const started = Date.now();
    const late = await importParrotFiles([fable], {
      ...base(slow, messages),
      lookupWaitMs: 50,
      lookupLyrics: () => new Promise(() => undefined),
      onLyricsUnasked: (trackId) => slowUnasked.push(trackId),
    });
    llog("slow lookup", { late, ms: Date.now() - started, slowUnasked });
    expect(late.imported).toEqual([fable]);
    expect(slowUnasked).toEqual([fableId]);
    expect(lyricsIn(slow.state.dbBytes!)).toEqual([{ title: "Fable", plain: null, source: null }]);
  });

  it("stores lyrics placed in the review as the user's own, on a new song and on one the library already has", async () => {
    const server = createFakeServer();
    const messages: string[] = [];
    const asked: string[] = [];
    const placed = (words: string) => async (file: string) => ({ ...(await matched(file)), ...(file === nook ? { lyrics: { plain: words, synced: null, user: true } } : {}) });
    const first = await importParrotFiles([nook, fable], {
      ...base(server, messages),
      readInfo: placed("Placed words"),
      lookupLyrics: async (question) => {
        asked.push(question.title);
        return { plain: null, synced: null };
      },
    });
    llog("placed", { first, asked, lyrics: lyricsIn(server.state.dbBytes!) });
    expect(asked).toEqual(["Fable"]);
    expect(lyricsIn(server.state.dbBytes!)).toEqual([
      { title: "Fable", plain: null, source: "none" },
      { title: "Nook", plain: "Placed words", source: "user" },
    ]);

    // PAR-LYR-09: the same song imported again with other words placed on it keeps its file, and takes the words.
    const again = await importParrotFiles([nook], { ...base(server, messages), readInfo: placed("Placed again") });
    llog("again", { again, lyrics: lyricsIn(server.state.dbBytes!) });
    expect(again.skipped).toEqual([nook]);
    expect(lyricsIn(server.state.dbBytes!)).toEqual([
      { title: "Fable", plain: null, source: "none" },
      { title: "Nook", plain: "Placed again", source: "user" },
    ]);
  });

  it("stores the matched artist's photo during the import, asked once, and says which artists are being asked", async () => {
    const server = createFakeServer();
    const messages: string[] = [];
    const photoCalls: string[] = [];
    const askedSets: string[][] = [];
    const albumsImporting: string[] = [];
    // The photo comes only once both songs are uploaded: the last publish waits for it.
    const { promise: held, resolve: release } = Promise.withResolvers<void>();
    let songsPublished = 0;
    const result = await importParrotFiles([nook, fable], {
      ...base(server, messages),
      artistPhoto: async (artistId) => {
        photoCalls.push(artistId);
        await held;
        return { bytes: photo, credit: CREDIT };
      },
      onArtistPhotosAsked: (ids) => askedSets.push(ids),
      onAlbumImporting: (albumId) => albumsImporting.push(albumId),
      onProgress: (event) => {
        if (event.published > songsPublished) songsPublished = event.published;
        if (event.done === 2) release();
      },
    });
    llog("photo run", { result, photoCalls, askedSets, publishes: server.publishes.length });
    expect(photoCalls).toEqual([LP_ID]);
    const [artist] = artistsIn(server.state.dbBytes!);
    llog("artist", artist);
    expect(artist).toMatchObject({ name: "Linnet Park", musicId: LP_ID, author: CREDIT.author });
    expect(artist!.pictureObjectKey).toMatch(/^assets\//);
    expect(artist!.thumb).toMatch(/^assets\//);
    expect(server.objects.has(artist!.pictureObjectKey!)).toBe(true);
    // Asked from the first song until its photo was published, then nobody.
    expect(askedSets[0]).toEqual([parrotTrackIds({ ...(await matched(nook)), fileHash: "x" }).albumArtistId]);
    expect(askedSets.at(-1)).toEqual([]);
    // PAR-UP-07: the album is named once, when its first new song starts uploading.
    expect(albumsImporting).toEqual([parrotTrackIds({ ...(await matched(nook)), fileHash: "x" }).albumId]);
  });

  // @req PAR-META-31
  it("keeps the photo the user gave the artist on another device while the import looked one up", async () => {
    const server = createFakeServer();
    const messages: string[] = [];
    const { promise: held, resolve: release } = Promise.withResolvers<void>();
    let photoSet = false;
    const result = await importParrotFiles([nook], {
      ...base(server, messages),
      artistPhoto: async () => {
        await held;
        return { bytes: photo, credit: CREDIT };
      },
      onProgress: (event) => {
        if (event.done !== 1 || photoSet) return;
        photoSet = true;
        // Another device gives the artist the user's photo; this import's next publish meets it.
        server.state.conflictOnce = () => {
          const other = openParrotLibrary(server.state.dbBytes);
          other.exec("UPDATE artists SET picture_object_key = 'pic/user', picture_thumb_object_key = 'pic/user-thumb'");
          server.state.dbBytes = serializeParrotLibrary(other);
          other.close();
          server.state.version += 1;
          llog("other device set the user's photo", { version: server.state.version });
        };
        release();
      },
    });
    llog("run", { result, publishes: server.publishes.map((call) => call.baseVersion) });
    llog("importer log", messages.filter((message) => message.includes("photo")));
    expect(result.failed).toEqual([]);
    expect(photoSet).toBe(true);
    const [artist] = artistsIn(server.state.dbBytes!);
    llog("artist", artist);
    expect(artist).toMatchObject({ name: "Linnet Park", pictureObjectKey: "pic/user", thumb: "pic/user-thumb", triedAt: expect.any(Number) });
    expect(messages.some((message) => message.includes("not kept"))).toBe(true);
  });

  // @bugfix @regression-proof: since PAR-META-31 an import's artist upsert kept the stored name, so the first song of
  // an import to create the artist named it. A song left as is, tagged "linkin park", landed before the songs matched
  // to "Linkin Park", and every one of them showed the tag's spelling (parrot-desktop-e2e import-album-match, 0.1.80).
  // @req PAR-META-03[parrot] @req PAR-META-31[parrot]
  it("names an artist the import creates from the music library's match, whichever of its songs comes first", async () => {
    const asIs = async (file: string) => ({ ...(await readParrotTrackInfo(file)), artist: "linnet park", albumArtist: "linnet park" });
    for (const order of [
      [nook, fable],
      [fable, nook],
    ]) {
      const server = createFakeServer();
      const messages: string[] = [];
      const result = await importParrotFiles(order, { ...base(server, messages), readInfo: (file) => (file === nook ? asIs(file) : matched(file)) });
      const artists = artistsIn(server.state.dbBytes!);
      llog("one import, as-is and matched", { order: order.map((file) => path.basename(file)), result, artists, tracks: server.dump().tracks });
      expect(result.failed).toEqual([]);
      expect(artists).toHaveLength(1);
      expect(artists[0]).toMatchObject({ name: "Linnet Park", musicId: LP_ID });
    }
  });

  // @req PAR-META-31[parrot]
  it("keeps the name of an artist already in the library when a later import matches a song to it", async () => {
    const server = createFakeServer();
    const messages: string[] = [];
    await importParrotFiles([nook], { ...base(server, messages), readInfo: async (file) => ({ ...(await readParrotTrackInfo(file)), artist: "linnet park", albumArtist: "linnet park" }) });
    const before = artistsIn(server.state.dbBytes!);
    const later = await importParrotFiles([fable], base(server, messages));
    const after = artistsIn(server.state.dbBytes!);
    llog("artist kept across imports", { before, later, after, tracks: server.dump().tracks });
    expect(later.failed).toEqual([]);
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ name: "linnet park", musicId: LP_ID });
  });

  it("records 'no photo' when the lookup has none, and nothing when it fails, so the pass asks again", async () => {
    const none = createFakeServer();
    const messages: string[] = [];
    const asked: string[][] = [];
    await importParrotFiles([nook], { ...base(none, messages), artistPhoto: async () => null, onArtistPhotosAsked: (ids) => asked.push(ids) });
    const [noPhoto] = artistsIn(none.state.dbBytes!);
    llog("no photo", { noPhoto, asked });
    expect(noPhoto).toMatchObject({ musicId: LP_ID, pictureObjectKey: null, triedAt: expect.any(Number) });
    expect(asked.at(-1)).toEqual([]);

    const failing = createFakeServer();
    const failedAsked: string[][] = [];
    await importParrotFiles([nook], {
      ...base(failing, messages),
      artistPhoto: async () => {
        throw new Error("lookup down");
      },
      onArtistPhotosAsked: (ids) => failedAsked.push(ids),
    });
    const [failed] = artistsIn(failing.state.dbBytes!);
    llog("failed photo", { failed, failedAsked });
    expect(failed).toMatchObject({ musicId: LP_ID, pictureObjectKey: null, triedAt: null });
    expect(failedAsked.at(-1)).toEqual([]);
  });
});

// @bugfix: the import stored every song without its catalog id, though the review knew the matched track, so a
// lyrics lookup never carried it and our lyrics copy's direct read by song id went unused.
// @req PAR-LYR-01[parrot]
describe("the matched song's catalog id", () => {
  const SONG_ID = "6f1c2a3b-0000-4000-8000-00000000c0de";
  const imported = (edit: Partial<ParrotImportEdit>) => {
    const db = new Database(":memory:");
    for (const sql of parrotLibraryMigrationStatements(0)) db.run(sql);
    const song = applyParrotImportEdit(info("/music/13 - Nook.mp3", { title: "Nook", durationMs: 185_000 }), { artist: "", album: "", title: "", ...edit });
    const ops = buildParrotTrackOps({ info: song, fileHash: "a", sizeBytes: 10, chunks: [{ idx: 0, objectKey: "a/chunk-0", plainOffset: 0, plainSize: 10 }], now: 1 });
    db.transaction(() => {
      for (const op of ops)
        for (const statements of Object.values(buildParrotOpStatements(op)))
          for (const { sql, params } of statements ?? []) db.prepare(sql).run(...(params as never[]));
    })();
    const query: ParrotLibraryQuery = <Row>(sql: string, params: readonly (string | number | null)[] = []) => db.prepare(sql).all(...(params as never[])) as Row[];
    const upsert = ops.find((op) => op.type === "track.upsert");
    return { musicId: (upsert?.payload as { musicId: string | null }).musicId, trackId: parrotTrackIds({ ...song, fileHash: "a" }).trackId, query };
  };

  it("is stored on the song at import and sent with its lyrics lookup", async () => {
    const song = imported({ trackMusicId: SONG_ID });
    log("matched song", { musicId: song.musicId });
    expect(song.musicId).toBe(SONG_ID);
    expect(await parrotLyricsQuery(song.query, song.trackId)).toMatchObject({ artist: "Linnet Park", title: "Nook", id: SONG_ID });
  });

  it("stays empty for a song confirmed without a matched track", async () => {
    const song = imported({});
    expect(song.musicId).toBeNull();
    expect(await parrotLyricsQuery(song.query, song.trackId)).not.toHaveProperty("id");
  });

  it("drops an id that is not from our music copy (an outside source's id)", async () => {
    const song = imported({ trackMusicId: "dQw4w9WgXcQ" });
    log("outside id", { musicId: song.musicId });
    expect(song.musicId).toBeNull();
  });
});

// @req PAR-GENRE-01[parrot]
describe("the genres an import stores (PAR-GENRE-01)", () => {
  const genreIndex = buildParrotGenreIndex({
    version: "test",
    genres: [
      { name: "rock", otherNames: [], parents: [] },
      { name: "pop", otherNames: [], parents: [] },
      { name: "electronic", otherNames: [], parents: [] },
      { name: "drum and bass", otherNames: ["drum & bass", "drum n bass"], parents: ["electronic"] },
      { name: "hip hop", otherNames: ["hip-hop"], parents: [] },
    ],
  });
  /** Imports each song (file genre, the matched album's votes) as its own album; returns each album's and song's stored genre. */
  const stored = (songs: Array<{ genre: string | null; votes?: string[] }>, index: typeof genreIndex | null = genreIndex) => {
    const db = new Database(":memory:");
    for (const sql of parrotLibraryMigrationStatements(0)) db.run(sql);
    songs.forEach(({ genre, votes }, at) => {
      const song = applyParrotImportEdit(info(`/music/${at} - Song.mp3`, { album: `Album ${at}`, genre }), { artist: "", album: "", title: "", ...(votes ? { albumGenres: votes } : {}) });
      const ops = buildParrotTrackOps({ info: song, fileHash: `h${at}`, sizeBytes: 10, chunks: [{ idx: 0, objectKey: `h${at}/chunk-0`, plainOffset: 0, plainSize: 10 }], now: 1, genreIndex: index });
      db.transaction(() => {
        for (const op of ops)
          for (const statements of Object.values(buildParrotOpStatements(op)))
            for (const { sql, params } of statements ?? []) db.prepare(sql).run(...(params as never[]));
      })();
    });
    const albums = db.prepare("SELECT title, genre FROM albums ORDER BY title").all() as Array<{ title: string; genre: string | null }>;
    const tracks = db.prepare("SELECT al.title, t.genre FROM tracks t JOIN albums al ON al.id = t.album_id ORDER BY al.title").all() as Array<{ title: string; genre: string | null }>;
    const result = { albums: albums.map((row) => row.genre), songs: tracks.map((row) => row.genre) };
    log("stored genres", { songs, result });
    return result;
  };

  it("tidies messy file genres: known names, '/' only between known genres, junk dropped, unknown kept as written", () => {
    const { albums, songs } = stored([
      { genre: "Drum & Bass" },
      { genre: "drum n bass" },
      { genre: "Rock/Pop" },
      { genre: "AC/DC tribute" },
      { genre: "Other" },
      { genre: "Hip-Hop; 1999; Unknown; rock; pop; electronic" },
    ]);
    expect(albums).toEqual(["Drum and bass", "Drum and bass", "Rock; Pop", "AC/DC tribute", null, "Hip hop; Rock; Pop"]);
    expect(songs).toEqual(albums);
  });

  it("fills only an album whose files carry no genre with the catalog's top 3 votes; its song shows the album's", () => {
    const { albums, songs } = stored([
      { genre: null, votes: ["electronic", "drum and bass", "pop", "rock"] },
      { genre: "Other", votes: ["pop"] },
      { genre: "AC/DC tribute", votes: ["rock"] },
      { genre: "Rock", votes: ["pop"] },
    ]);
    expect(albums).toEqual(["Electronic; Drum and bass; Pop", "Pop", "AC/DC tribute", "Rock"]);
    expect(songs).toEqual([null, null, "AC/DC tribute", "Rock"]);
  });

  it("without the genre list splits on ';' only and drops junk", () => {
    const { albums } = stored([{ genre: "Rock/Pop; Other" }, { genre: "Drum & Bass" }], null);
    expect(albums).toEqual(["Rock/Pop", "Drum & Bass"]);
  });
});

import crypto from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { sealMediaObjectWithPadding } from "@space/media-crypto";
import { apportionDeclaredBytes } from "@space/shared/storageCounting";
import { openStorageUploadSession, uploadStorageObjectViaTunnel } from "@space/library-db-runtime/api";
import { fetchLibrarySnapshot, publishLibrarySnapshot } from "@space/library-db-runtime/snapshotTransport";
import type { MusicLyrics, MusicLyricsQuery } from "@space/shared/api";
import {
  isParrotCopyId,
  PARROT_ARTIST_PICTURE_RETRY_MS,
  PARROT_AUTO_LYRICS_GAP_MS,
  parrotAutoLyricsOnError,
  planParrotLyrics,
  planParrotLyricsNotFound,
  type ParrotGenreIndex,
} from "@space/parrot-core";
import {
  createParrotOp,
  TRACK_FILE_CHUNK_SIZE_BYTES,
  type ArtistRow,
  type ParrotLibraryOp,
  type ParrotPhotoCredit,
  type TrackFileChunkRow,
} from "@space/parrot-library-db-definition";
import { createConnectionHold, pause, type ConnectionHold } from "@space/library-import/connection";
import { makeCoverCopies, uploadCover } from "@space/library-import/covers";
import type { CoverCopies, CoverCrop, CoverImage } from "@space/shared/coverPicture";
import { createChunkSlots, type ChunkSlots, type PlaybackGate } from "@space/library-import/chunkSlots";
import { createImportCount, type ImportOutcome, type ImportProgress, type ImportResult } from "@space/library-import/importCount";
import { createLibraryWriter } from "@space/library-import/libraryWriter";
import { cutIntoPieces, uploadSealedFile, type SealedUploadTransport } from "@space/library-import/sealedFileUpload";
import { sha256Hex } from "./hash";
import { parrotTrackIds } from "./ids";
import { applyParrotOps, getParrotAlbumRow, getParrotFile, type ParrotLibraryDb } from "./library";
import {
  hasParrotLightCopy,
  parrotLightCopyMadeLine,
  parrotLightCopyToMake,
  parrotOriginalOnDisk,
  type ParrotLightCopyMaker,
} from "./lightCopy";
import { fetchParrotLibraryState, PARROT_APP_ID, publishParrotEdits, type ParrotSnapshotTransport } from "./publish";
import { storedFileNames } from "@space/shared/storedNames";
import { parrotSplitPieces, splitParrotOriginal } from "@space/parrot-core";

export { PARROT_APP_ID };
import { readParrotTrackInfo } from "./readTrack";
import { parrotRootFinder } from "./scan";
import { parrotCoverProblem, type ParrotTrackInfo } from "./trackInfo";
import { buildParrotLightCopyOp, buildParrotTrackOps, parrotCopyTagsOf, parrotFileLyricsOp, type ParrotStoredOriginal } from "./trackOps";

/** The network calls an import makes; tests swap them for in-memory fakes. */
export type ParrotImportTransport = ParrotSnapshotTransport & SealedUploadTransport;

export const defaultParrotImportTransport: ParrotImportTransport = {
  upload: uploadStorageObjectViaTunnel,
  openUploadSession: openStorageUploadSession,
  fetchSnapshot: fetchLibrarySnapshot,
  publishSnapshot: publishLibrarySnapshot,
};

export type ParrotImportProgress = ImportProgress;
export type ParrotImportResult = ImportResult;

export type ParrotImportOptions = {
  token: string;
  userId: string;
  libraryKeyBase64: string;
  /** Sent with every upload (`parrot-desktop`, `parrot-seed-script`…). */
  clientType: string;
  transport?: ParrotImportTransport;
  /** The folders (or files) the user picked, as given to findFiles: folder names above them are not used. */
  roots?: string[];
  /** Reads a file's tags (`root`: the picked folder it was found under); the seed script passes names given on its command line. */
  readInfo?: (file: string, root?: string) => Promise<ParrotTrackInfo>;
  /**
   * PAR-FMT-01: stores each new song in parts (header, sound pieces, tags object). Off: each file is stored whole, as
   * before. The desktop passes the library meta's `splitOriginals`, which the API sends on for every account unless
   * `PARROT_SPLIT_ORIGINALS` turns it off.
   */
  splitOriginals?: boolean;
  /** PAR-UP-14: publishes once this many songs wait (8 by default)... */
  publishBatchSongs?: number;
  /** ...or this long after the first of them (2 seconds by default), or at once when nothing else can join. */
  publishBatchMs?: number;
  /**
   * Makes each song's light copy (PAR-FMT-02); the desktop passes its encoder. Without it no light copy is made (the
   * seed script, tests). A song whose light copy fails is still imported; the backfill retries it.
   */
  makeLightCopy?: ParrotLightCopyMaker;
  /**
   * Whether this computer makes light copies of songs over 90 minutes (the shared hardware rule,
   * `@space/shared/transcodeHardware`); without it, only songs up to 90 minutes get theirs at import.
   */
  lightCopyLongSongs?: boolean;
  onProgress?: (progress: ParrotImportProgress) => void;
  log?: (message: string) => void;
  signal?: AbortSignal;
  /** PAR-UP-15: this computer's uploads-while-playing gate; without it uploads always run at full. */
  uploadGate?: PlaybackGate;
  /** PAR-GENRE-01: the catalog's genre list the songs' genres are tidied by; without it they split on ";" only. */
  genreIndex?: ParrotGenreIndex | null;
  /**
   * PAR-LYR-01: asks the lyrics of each new song whose file carries none while the file uploads, so the song is
   * published with its words (or the final "no lyrics") and is never playable without them. A lookup that fails, or
   * is still out `lookupWaitMs` after its file is stored, publishes the song without lyrics; `onLyricsUnasked` names it, and the
   * pass after the import asks it.
   */
  lookupLyrics?: (question: MusicLyricsQuery) => Promise<MusicLyrics>;
  onLyricsUnasked?: (trackId: string) => void;
  /**
   * PAR-META-15 / PAR-UP-06: the photo of an artist identified by its id in the metadata, asked once per artist with no photo
   * while its first song uploads (the desktop answers from the import review's photos first). Null: no photo anywhere;
   * a throw: the lookup failed, nothing is recorded and the pass after the import asks again. A photo is stored as
   * the pass stores one and goes out with the next publish; the last publish waits up to `lookupWaitMs` for the
   * photos still out.
   */
  artistPhoto?: (artistMusicId: string) => Promise<{ bytes: Uint8Array; credit: ParrotPhotoCredit | null } | null>;
  /** The artists whose photo is being asked, after each change (empty once none is). */
  onArtistPhotosAsked?: (artistIds: string[]) => void;
  /** agent reading (2026-11-15): an album gets its first new song of this import; the window shows it as importing. */
  onAlbumImporting?: (albumId: string) => void;
  /**
   * PAR-META-22: the large and small copies of an album cover, cut to its square (`crop`, else the centre one). The
   * desktop passes its own, which has the window cut a picture this package cannot decode (WebP, GIF); without it
   * `makeCoverCopies` makes them, and such a picture keeps its shape.
   */
  albumCoverCopies?: (cover: CoverImage, crop: CoverCrop | null) => Promise<CoverCopies | null>;
  /**
   * Each publish that went out, with the library as published (#2509): the app shows it without reading the library
   * back from the server. `db` is the importer's own and changes after this returns: copy it here, synchronously. A
   * returned promise is waited for inside the save turn, so the app's next save starts from this library.
   */
  onPublished?: (published: { version: number; db: ParrotLibraryDb }) => void | Promise<void>;
  /**
   * Runs one publish of the import in the app's save queue. A publish beside the queue makes the app's own saves (a
   * song edit) lose twice in a row and fail with version_conflict. Without it, publishes go out at once.
   */
  saveTurn?: (save: () => Promise<void>) => Promise<void>;
  /** Longest wait for a lyrics answer before its song is published, and for the photos still out at the end. */
  lookupWaitMs?: number;
  /** Pause between the starts of two lyrics lookups (the lyrics pass's own gap by default). */
  lyricsGapMs?: number;
  /** The wait between two tries while the connection is lost; tests skip it. */
  retryWait?: (ms: number, signal?: AbortSignal) => Promise<void>;
};

/** agent reading (2026-11-15): a lookup slower than this does not hold a song back from the library. */
export const PARROT_IMPORT_LOOKUP_WAIT_MS = 15_000;

const TIMED_OUT = Symbol("timed out");
/** The promise's value, or TIMED_OUT once `ms` passed (or on abort); a rejection rejects. */
const within = async <T>(promise: Promise<T>, ms: number, signal?: AbortSignal): Promise<T | typeof TIMED_OUT> => {
  // Ends the pause once the promise settles, so no timer outlives the wait.
  const settled = new AbortController();
  try {
    return await Promise.race([promise, pause(ms, signal ? AbortSignal.any([signal, settled.signal]) : settled.signal).then((): typeof TIMED_OUT => TIMED_OUT)]);
  } finally {
    settled.abort();
  }
};

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * One file of a song, stored as sealed chunks on its own placement (`uploadSealedFile`). It is cut into 1 MiB chunks,
 * or into `pieces` when given (a split original, PAR-FMT-01), each declaring its share of `declaredBytes`.
 */
export type ParrotFileUpload = {
  token: string;
  libraryKey: Buffer;
  fileHash: string;
  bytes: Uint8Array;
  pieces?: Uint8Array[];
  declaredBytes?: number[];
  clientType: string;
  upload: ParrotImportTransport["upload"];
  openUploadSession?: ParrotImportTransport["openUploadSession"];
  onChunk?: (declaredBytes: number) => void;
  signal?: AbortSignal;
  /** PAR-UP-15: the import's chunk slots; each chunk holds one while it uploads. */
  slots?: ChunkSlots;
  /** The import's wait for a lost connection (INGS-RESUME-01). */
  hold?: ConnectionHold;
};

export const uploadParrotFile = ({ fileHash, bytes, pieces, ...input }: ParrotFileUpload): Promise<TrackFileChunkRow[]> => {
  const names = storedFileNames({ libraryKey: input.libraryKey, appId: PARROT_APP_ID, fileHash });
  return uploadSealedFile({
    ...input,
    appId: PARROT_APP_ID,
    placementId: names.placementId,
    pieces: pieces ?? cutIntoPieces(bytes, TRACK_FILE_CHUNK_SIZE_BYTES),
    chunkKey: (idx) => names.piece(pieces ? "split" : "whole", idx),
  });
};

/**
 * PAR-FMT-01: stores a song's file as the user picked it, cut by `splitParrotOriginal`: its header (no picture, no
 * user tag), its sound in a 256 KiB then 1 MiB pieces, and its own tags in a sealed object of their own. The pieces
 * and the tags object together declare the size of the user's file (STOR-USE-02). With `split` off, or a file it cannot
 * cut, the file is stored whole, as it was (a file it cannot cut logs the reason).
 */
export const uploadParrotOriginal = async (
  input: Omit<ParrotFileUpload, "pieces" | "declaredBytes"> & { fileId: string; container: string; split: boolean; log?: (message: string) => void }
): Promise<ParrotStoredOriginal> => {
  if (!input.split) return { chunks: await uploadParrotFile(input), sizeBytes: input.bytes.length, split: null };
  const split = splitParrotOriginal(input.bytes, input.container);
  if (split.kind === "unsupported") {
    input.log?.(`[parrot-import] ${input.fileId} stored whole: ${split.reason}`);
    return { chunks: await uploadParrotFile(input), sizeBytes: input.bytes.length, split: null };
  }
  const pieces = parrotSplitPieces(split.header, split.payload);
  const tags = split.tags.groups.length > 0 ? new TextEncoder().encode(JSON.stringify(split.tags)) : null;
  const shares = apportionDeclaredBytes(input.bytes.length, [...pieces.map((piece) => piece.length), ...(tags ? [tags.length] : [])]);
  const chunks = await uploadParrotFile({ ...input, pieces, declaredBytes: shares.slice(0, pieces.length) });
  let tagsObjectKey: string | null = null;
  if (tags) {
    const declaredBytes = shares.at(-1)!;
    const names = storedFileNames({ libraryKey: input.libraryKey, appId: PARROT_APP_ID, fileHash: input.fileHash });
    const release = await input.slots?.take(input.signal);
    const sealed = new Uint8Array(sealMediaObjectWithPadding(tags, input.libraryKey));
    const send = () =>
      input.upload(
        input.token,
        names.tags,
        sealed,
        {
          objectNamespace: "media",
          contentType: "application/octet-stream",
          counting: { role: "source", declaredBytes },
          placementId: names.placementId,
          clientType: input.clientType,
        },
        PARROT_APP_ID
      );
    tagsObjectKey = await (input.hold ? input.hold.run(send, input.signal) : send()).finally(() => release?.());
    input.onChunk?.(declaredBytes);
    input.signal?.throwIfAborted();
  }
  const sizeBytes = split.header.length + split.payload.length;
  input.log?.(
    `[parrot-import] ${input.fileId} stored split: header ${split.header.length} bytes, sound ${split.payload.length} bytes in ${chunks.length - (split.header.length > 0 ? 1 : 0)} piece(s), ` +
      `tags ${tags?.length ?? 0} bytes, ${split.picturesDropped} picture(s) left out, from ${input.bytes.length} bytes`
  );
  return { chunks, sizeBytes, split: { headerBytes: split.header.length, sourceSizeBytes: input.bytes.length, tagsObjectKey } };
};

/** The ids a song's file gives it (`parrotTrackIds`). */
export type ParrotSongIds = { fileId: string; albumId: string; trackId: string; artistId: string; albumArtistId: string };

/** What the probe of one picked file found: its size, hash and ids, and the song already holding it when the library has the file. */
export type ParrotSongProbe = { size: number; fileHash: string; ids: ParrotSongIds; existingTrackId: string | null };

/** A light copy made and written to `path`, waiting to be uploaded (PAR-FMT-02). */
export type ParrotLightCopyMade = { path: string; fileId: string; bytes: number; fileHash: string; originalBytes: number; codec: string; ms: number };

/** A job of the import as the session sees it, so it knows when nothing more can join a publish. */
type ParrotSessionJob = { file: string; light: boolean; parentId: string | null };

/**
 * One import of picked files into the account's Parrot library (PAR-UP-13): the library it changes, the lookups it
 * started, its progress and result, and the steps each song's jobs run on the shared job engine (`importJobs.ts`).
 * Every change to the library goes through one writer (`createLibraryWriter`), which publishes songs in batches
 * (PAR-UP-14). A song's commit resolves once its song is published.
 */
export type ParrotImportSession = ReturnType<typeof createParrotImportSession>;

export const createParrotImportSession = (files: readonly string[], options: ParrotImportOptions & { sizes?: readonly number[] }) => {
  const transport = options.transport ?? defaultParrotImportTransport;
  const log = options.log ?? (() => {});
  const readInfo = options.readInfo ?? readParrotTrackInfo;
  const rootOf = parrotRootFinder(options.roots ?? []);
  const libraryKey = Buffer.from(options.libraryKeyBase64, "base64");
  if (libraryKey.length !== 32) throw new Error("the library key must be 32 bytes of base64");
  const waitMs = options.lookupWaitMs ?? PARROT_IMPORT_LOOKUP_WAIT_MS;
  // PAR-UP-15: every chunk of this import, all songs and light copies, goes through these slots.
  const slots = createChunkSlots(options.uploadGate, log);

  const count = createImportCount(files, options);
  const { result, report } = count;

  const publishOptions = { transport, token: options.token, libraryKeyBase64: options.libraryKeyBase64, log };
  /** The artists the library had when this import opened it (`buildParrotTrackOps`' `newArtist`). */
  let artistsBefore = new Set<string>();
  // The jobs of this import still live, and what each one waits for.
  const jobs = new Map<string, ParrotSessionJob>();
  /** Light copies made and uploaded: their commit waits for their song to be in the library. */
  const lightReady = new Set<string>();

  // Each song in the library (or ended without it): its light copy's commit waits for it.
  const songsIn = new Map<string, PromiseWithResolvers<void>>();
  const songIn = (file: string) => {
    let gate = songsIn.get(file);
    if (!gate) {
      gate = Promise.withResolvers<void>();
      songsIn.set(file, gate);
    }
    return gate;
  };

  // The tags of each file, read once while one of its jobs is live (a resumed job reads them again).
  const infos = new Map<string, Promise<ParrotTrackInfo>>();
  const infoOf = (file: string) => {
    let info = infos.get(file);
    if (!info) {
      info = readInfo(file, rootOf(file));
      infos.set(file, info);
      info.catch(() => infos.delete(file));
    }
    return info;
  };

  // PAR-META-15: one photo lookup per artist, its op kept until the artist is in the library and a publish goes out.
  // An artist counts as asked (`onArtistPhotosAsked`) until its photo is published, or until there is none to publish.
  const photosAsked = new Map<string, Promise<void>>();
  const photosOut = new Set<string>();
  const photosReady: Array<{ artistId: string; musicId: string; picture: Pick<ArtistRow, "pictureObjectKey" | "pictureThumbObjectKey" | "pictureCredit"> | null; at: number }> = [];
  let photosPublishing: string[] = [];
  const photosSettled = (artistIds: readonly string[]) => {
    if (!artistIds.length) return;
    for (const id of artistIds) photosOut.delete(id);
    options.onArtistPhotosAsked?.([...photosOut]);
  };
  const artistRow = (id: string) =>
    db()
      .prepare("SELECT id, music_id AS musicId, name, sort_name AS sortName, picture_object_key AS pictureObjectKey, picture_tried_at AS pictureTriedAt FROM artists WHERE id = ?")
      .get(id) as (ArtistRow & { pictureObjectKey: string | null; pictureTriedAt: number | null }) | undefined;
  const hold = createConnectionHold({
    log: (message) => log(`[parrot-import] ${message}`),
    onChange: (waiting) => report({ waiting }),
    signal: options.signal,
    wait: options.retryWait,
  });
  /** Seals one album cover or artist photo copy with the library key and stores it; resolves to its object key. */
  const storeCover = (bytes: Uint8Array) =>
    uploadCover({ token: options.token, libraryKeyBase64: options.libraryKeyBase64, bytes, clientType: options.clientType, appId: PARROT_APP_ID, upload: transport.upload });
  const askPhoto = (artistId: string, musicId: string | null | undefined) => {
    const lookup = options.artistPhoto;
    if (!lookup || !musicId || photosAsked.has(artistId)) return;
    const known = artistRow(artistId);
    if (known?.pictureObjectKey || (known?.pictureTriedAt && known.pictureTriedAt > Date.now() - PARROT_ARTIST_PICTURE_RETRY_MS)) return;
    photosOut.add(artistId);
    options.onArtistPhotosAsked?.([...photosOut]);
    // Not held through a lost connection: the pass after the import asks again.
    const asked = (async () => {
      try {
        const photo = await lookup(musicId);
        const copies = photo ? makeCoverCopies(photo.bytes, log) : null;
        const picture =
          photo && copies
            ? { pictureObjectKey: await storeCover(copies.large), pictureThumbObjectKey: copies.thumb ? await storeCover(copies.thumb) : null, pictureCredit: photo.credit }
            : null;
        photosReady.push({ artistId, musicId, picture, at: Date.now() });
        log(`[parrot-import] artist photo for ${artistId}: ${picture ? `stored as ${picture.pictureObjectKey}` : "none anywhere"}`);
      } catch (error) {
        log(`[parrot-import] artist photo for ${artistId} not stored (${errorText(error)}); the pass after the import asks again`);
        photosSettled([artistId]);
      }
    })();
    photosAsked.set(artistId, asked);
  };
  /** The ops of the photos found so far, of artists now in the library: they join the next publish. */
  const takePhotos = (): ParrotLibraryOp[] => {
    const ops: ParrotLibraryOp[] = [];
    for (const found of [...photosReady]) {
      const row = artistRow(found.artistId);
      if (!row) continue;
      // PAR-META-31: a photo the user gave the artist meanwhile wins over the one found for it.
      const picture = row.pictureObjectKey ? null : found.picture;
      if (row.pictureObjectKey && found.picture) log(`[parrot-import] artist photo for ${row.id} not kept: the artist has the user's photo`);
      ops.push(
        createParrotOp(
          "artist.upsert",
          { id: row.id, musicId: row.musicId ?? found.musicId, name: row.name, sortName: row.sortName, keepName: true, ...picture, pictureTriedAt: found.at },
          { id: crypto.randomUUID(), createdAt: new Date(found.at).toISOString() }
        )
      );
      photosPublishing.push(found.artistId);
      photosReady.splice(photosReady.indexOf(found), 1);
    }
    return ops;
  };
  /**
   * PAR-META-31: a photo op replayed on a newer library (another device published meanwhile) where the artist got the
   * user's photo only records the asked time; any other op is replayed as it is.
   */
  const keepUserPhoto = (latest: ParrotLibraryDb, op: ParrotLibraryOp): ParrotLibraryOp => {
    if (op.type !== "artist.upsert" || !op.payload.pictureObjectKey) return op;
    const current = latest.prepare("SELECT picture_object_key AS pictureObjectKey FROM artists WHERE id = ?").get(op.payload.id) as
      | { pictureObjectKey: string | null }
      | undefined;
    if (!current?.pictureObjectKey || current.pictureObjectKey === op.payload.pictureObjectKey) return op;
    const { pictureObjectKey: _found, pictureThumbObjectKey: _thumb, pictureCredit: _credit, ...rest } = op.payload;
    log(`[parrot-import] artist photo for ${op.payload.id} not kept on the newer library: the artist has the user's photo`);
    return { ...op, payload: rest };
  };

  // ---- the library writer and batched publish (PAR-UP-14) ----
  let lastPublish = false;
  const writer = createLibraryWriter<ParrotLibraryDb, ParrotLibraryOp>({
    batchJobs: options.publishBatchSongs,
    batchMs: options.publishBatchMs,
    log: (message) => log(`[parrot-import] ${message}`),
    applyOps: applyParrotOps,
    save: async (state, replay) => (result.snapshotVersion = await publishParrotEdits(state, replay, publishOptions)),
    othersBusy: (waiting) =>
      [...jobs].some(
        // A light copy ready to record waits for its song, which waits for this publish.
        ([jobId, job]) => !waiting.has(jobId) && !(job.light && lightReady.has(jobId) && job.parentId && jobs.has(job.parentId))
      ),
    extraOps: takePhotos,
    replayOp: keepUserPhoto,
    saveTurn: options.saveTurn,
    whenConnected: hold.run,
    signal: options.signal,
    onPublished: options.onPublished,
    onLastPublish: () => {
      lastPublish = true;
      report({ phase: "publishing" });
    },
    onPublishEnd: () => {
      photosSettled(photosPublishing);
      photosPublishing = [];
      report({ phase: lastPublish ? "publishing" : "uploading", published: count.progress().published + 1 });
    },
  });
  const { db, apply, published } = writer;

  // ---- lookups started while a song uploads (PAR-LYR-01, PAR-META-15) ----
  // PAR-LYR-01: lookups start at most one every `lyricsGapMs`; after the lookup gives up (no ticket, too many failures
  // in a row, asked to wait) the rest of the import asks nothing and the pass after it takes over.
  let lyricsStopped = !options.lookupLyrics;
  let lyricsFailedInARow = 0;
  let lastLyricsAsk = 0;
  const lyricsAsked = new Map<string, Promise<ParrotLibraryOp | null>>();
  let lyricsTurn: Promise<void> = Promise.resolve();
  /** Starts the lyrics lookup of a new song without words in its file; resolves to its `lyrics.set` op, or null. */
  const askLyrics = async (info: ParrotTrackInfo, trackId: string): Promise<ParrotLibraryOp | null> => {
    const lookup = options.lookupLyrics;
    const artist = info.artist.trim();
    const title = info.title.trim();
    if (!lookup || lyricsStopped || info.lyrics || !artist || !title) return null;
    // Lookups wait their turn one at a time, each after the gap.
    const turn = lyricsTurn;
    const { promise: mine, resolve: done } = Promise.withResolvers<void>();
    lyricsTurn = mine;
    await turn;
    try {
      await pause(lastLyricsAsk + (options.lyricsGapMs ?? PARROT_AUTO_LYRICS_GAP_MS) - Date.now(), options.signal);
      if (options.signal?.aborted || lyricsStopped) return null;
      lastLyricsAsk = Date.now();
    } finally {
      done();
    }
    const album = info.album.trim();
    // PAR-LYR-01: the matched song's id from our copy (the one the song row stores) lets the copy read its lyrics directly.
    const songId = info.trackMusicId && isParrotCopyId(info.trackMusicId) ? info.trackMusicId : null;
    const question: MusicLyricsQuery = {
      artist,
      title,
      ...(album ? { album } : {}),
      ...(info.durationMs && info.durationMs > 0 ? { durationMs: info.durationMs } : {}),
      ...(songId ? { id: songId } : {}),
    };
    try {
      const answer = await lookup(question);
      lyricsFailedInARow = 0;
      const ctx = { now: Date.now(), newId: () => crypto.randomUUID() };
      const op = planParrotLyrics(trackId, answer, ctx);
      log(`[parrot-import] lyrics of ${path.basename(info.file)}: ${op ? "found" : "none anywhere"} (asked ${songId ? "with" : "without"} the song's id)`);
      return op ?? planParrotLyricsNotFound(trackId, ctx);
    } catch (error) {
      lyricsFailedInARow += 1;
      const next = parrotAutoLyricsOnError(error, lyricsFailedInARow);
      if (next.kind !== "skip") lyricsStopped = true;
      log(`[parrot-import] lyrics lookup of ${path.basename(info.file)} failed (${errorText(error)})${lyricsStopped ? "; the rest wait for the pass after the import" : ""}`);
      return null;
    }
  };

  // ---- album covers and tracklists ----
  // Albums whose cover upload failed in this import: their other songs do not retry it (the next import does).
  const coverFailed = new Set<string>();
  // One cover at a time per album: songs of one album finish side by side and would each store the same picture.
  const coverTurns = new Map<string, Promise<void>>();

  /**
   * Gives an album already in the library the matched tracklist when it has none yet (PAR-LIB-05): an album imported
   * before tracklists were stored gets its missing songs listed once its files are imported again.
   */
  const fillAlbumTracklist = (info: ParrotTrackInfo, albumId: string) =>
    apply((library) => {
      if (!info.tracklist?.length) return [];
      const album = getParrotAlbumRow(library, albumId);
      if (!album || album.tracklist?.length) return [];
      log(`[parrot-import] tracklist for ${albumId} from ${path.basename(info.file)}: ${info.tracklist.length} song(s)`);
      return [createParrotOp("album.upsert", { ...album, tracklist: info.tracklist }, { id: crypto.randomUUID(), createdAt: new Date().toISOString() })];
    });

  /**
   * Gives `albumId` the file's picture when the album has no cover yet, or when its cover predates the small copy
   * (one full-size object, from an import before small copies existed) and the picture is wide enough to need one.
   * A failure leaves the song imported without a new cover.
   */
  const addAlbumCover = (info: ParrotTrackInfo, albumId: string): Promise<void> => {
    const before = coverTurns.get(albumId) ?? Promise.resolve();
    const turn = before.then(() => addAlbumCoverNow(info, albumId));
    const settled = turn.catch(() => undefined);
    coverTurns.set(albumId, settled);
    void settled.finally(() => {
      if (coverTurns.get(albumId) === settled) coverTurns.delete(albumId);
    });
    return turn;
  };
  const addAlbumCoverNow = async (info: ParrotTrackInfo, albumId: string) => {
    const cover = info.cover;
    if (!cover || coverFailed.has(albumId)) return;
    const album = getParrotAlbumRow(db(), albumId);
    if (!album || (album.coverObjectKey && album.coverThumbObjectKey)) return;
    const problem = parrotCoverProblem(cover);
    if (problem) {
      log(`[parrot-import] cover of ${path.basename(info.file)} not used for ${albumId}: ${problem}`);
      return;
    }
    try {
      const copies = options.albumCoverCopies
        ? await options.albumCoverCopies(cover, info.coverCrop ?? null)
        : makeCoverCopies(cover.bytes, log, { square: true, crop: info.coverCrop ?? null });
      // A WebP or GIF wider than the large size, or an undecodable picture too big to keep as it is, is skipped (the
      // `[covers]` line says which); the album's next song may bring a usable picture.
      if (!copies) {
        log(`[parrot-import] cover of ${path.basename(info.file)} not used for ${albumId}: no copy could be made of it`);
        return;
      }
      // Already a single small (or undecodable) picture: nothing to add.
      if (album.coverObjectKey && !copies.thumb) return;
      const { large, thumb } = copies;
      const coverObjectKey = await hold.run(() => storeCover(large));
      const coverThumbObjectKey = thumb ? await hold.run(() => storeCover(thumb)) : null;
      // The album as it is now: another song of it may have changed it while the cover uploaded.
      await apply((library) => {
        const now = getParrotAlbumRow(library, albumId);
        return now ? [createParrotOp("album.upsert", { ...now, coverObjectKey, coverThumbObjectKey }, { id: crypto.randomUUID(), createdAt: new Date().toISOString() })] : [];
      });
      log(
        `[parrot-import] album cover for ${albumId} from ${path.basename(info.file)} (${cover.bytes.length} bytes, ${cover.mime}) stored as ` +
          `${coverObjectKey} (${copies.large.length} bytes) and small copy ${coverThumbObjectKey ?? "none"} (${copies.thumb?.length ?? 0} bytes)`
      );
    } catch (error) {
      if (options.signal?.aborted) throw error;
      coverFailed.add(albumId);
      log(`[parrot-import] could not store the cover of ${albumId} from ${path.basename(info.file)}: ${errorText(error)}`);
    }
  };

  const albumsImporting = new Set<string>();

  /** Reads a picked file again for a step that needs its bytes; it must not have changed since its probe. */
  const readSame = async (file: string, probe: ParrotSongProbe) => {
    const bytes = new Uint8Array(await fs.readFile(file));
    if (sha256Hex(bytes) !== probe.fileHash) throw new Error(`${path.basename(file)} changed on disk during the import`);
    return bytes;
  };

  const close = () => {
    photosSettled([...photosOut]);
    writer.close();
  };

  return {
    files,
    result,
    progress: count.progress,
    log,
    /** Reads the account's latest library; every step works on it. */
    async open() {
      if (writer.isOpen()) return;
      const state = await hold.run(() => fetchParrotLibraryState(publishOptions));
      writer.open(state);
      artistsBefore = new Set((state.db.prepare("SELECT id FROM artists").all() as Array<{ id: string }>).map((row) => row.id));
    },
    /** A job of this import, live until `jobEnded`. */
    track(jobId: string, job: ParrotSessionJob) {
      jobs.set(jobId, job);
    },
    jobEnded(jobId: string) {
      const job = jobs.get(jobId);
      jobs.delete(jobId);
      lightReady.delete(jobId);
      if (job && ![...jobs.values()].some((other) => other.file === job.file)) infos.delete(job.file);
      writer.schedule();
    },

    // ---- the song's own job (PAR-UP-13): probe → identify → extract → upload → commit ----
    /** Reads, hashes and tags the file; finds out whether the library already has it. */
    async probe(file: string): Promise<ParrotSongProbe> {
      report({ currentFile: file });
      const bytes = new Uint8Array(await fs.readFile(file));
      const fileHash = sha256Hex(bytes);
      const info = await infoOf(file);
      const ids = parrotTrackIds({ ...info, fileHash });
      const existing = getParrotFile(db(), ids.fileId);
      count.sizeKnown(file, bytes.length);
      return { size: bytes.length, fileHash, ids, existingTrackId: existing?.trackId ?? null };
    },
    /** Starts the lookups of a new song (lyrics, artist photos), which run while it uploads. */
    async identify(file: string, probe: ParrotSongProbe) {
      if (probe.existingTrackId) return;
      const info = await infoOf(file);
      const { fileId, albumId, trackId, artistId, albumArtistId } = probe.ids;
      log(`[parrot-import] uploading ${path.basename(file)} (${probe.size} bytes) as ${fileId}: ${info.artist} / ${info.album} / ${info.title}`);
      if (!albumsImporting.has(albumId)) {
        albumsImporting.add(albumId);
        options.onAlbumImporting?.(albumId);
      }
      askPhoto(artistId, info.artistMusicId ?? (albumArtistId === artistId ? info.albumArtistMusicId : null));
      if (albumArtistId !== artistId) askPhoto(albumArtistId, info.albumArtistMusicId);
      const asked = askLyrics(info, trackId);
      lyricsAsked.set(fileId, asked);
      // Never an unhandled rejection: the commit reads it, or the song failed before.
      asked.catch(() => undefined);
    },
    /** The file is still there as probed (the light copy is made from it). */
    async extract(file: string, probe: ParrotSongProbe) {
      const stat = await fs.stat(file);
      if (stat.size !== probe.size) throw new Error(`${path.basename(file)} changed on disk during the import`);
    },
    /** Stores the original (PAR-FMT-01), its chunks side by side (PAR-UP-02). */
    async upload(file: string, probe: ParrotSongProbe, signal: AbortSignal, onProgress: (fraction: number) => void): Promise<ParrotStoredOriginal | null> {
      if (probe.existingTrackId) return null;
      const bytes = await readSame(file, probe);
      const info = await infoOf(file);
      count.sendingStarted(file);
      return uploadParrotOriginal({
        token: options.token,
        libraryKey,
        fileId: probe.ids.fileId,
        fileHash: probe.fileHash,
        bytes,
        container: info.format.container,
        clientType: options.clientType,
        split: options.splitOriginals ?? false,
        upload: transport.upload,
        openUploadSession: transport.openUploadSession,
        onChunk: (declaredBytes) => onProgress(count.sent(file, declaredBytes, probe.size)),
        signal,
        slots,
        hold,
        log,
      });
    },
    /** Adds the song (or, for a file the library has, its album's missing cover and tracklist) and waits until it is published. */
    async commit(jobId: string, file: string, probe: ParrotSongProbe, stored: ParrotStoredOriginal | null, signal: AbortSignal) {
      const info = await infoOf(file);
      const { fileId, albumId, trackId } = probe.ids;
      if (probe.existingTrackId || !stored) {
        log(`[parrot-import] already in the library: ${path.basename(file)} (${fileId})`);
        await addAlbumCover(info, albumId);
        await fillAlbumTracklist(info, albumId);
        // PAR-LYR-09: lyrics the user placed on a song the library already has still go on it.
        const ownLyrics = info.lyrics?.user ? info.lyrics : null;
        if (ownLyrics && probe.existingTrackId) {
          const trackOf = probe.existingTrackId;
          await apply(() => [parrotFileLyricsOp(trackOf, ownLyrics, Date.now(), { id: crypto.randomUUID(), createdAt: new Date().toISOString() })]);
        }
        songIn(file).resolve();
        await published(jobId);
        return "skipped" as const;
      }
      const asked = lyricsAsked.get(fileId);
      lyricsAsked.delete(fileId);
      const lyrics = asked ? await within(asked, waitMs, signal) : null;
      const extra: ParrotLibraryOp[] = [];
      if (lyrics !== TIMED_OUT && lyrics) extra.push(lyrics);
      else if (options.lookupLyrics && !info.lyrics) {
        if (lyrics === TIMED_OUT) log(`[parrot-import] lyrics of ${path.basename(file)} still out after ${waitMs} ms; the song goes out without them`);
        options.onLyricsUnasked?.(trackId);
      }
      await apply(() => [
        ...buildParrotTrackOps({
          info,
          fileHash: probe.fileHash,
          ...stored,
          now: Date.now(),
          newArtist: (artistId) => !artistsBefore.has(artistId),
          genreIndex: options.genreIndex,
        }),
        ...extra,
      ]);
      songIn(file).resolve();
      await addAlbumCover(info, albumId);
      await published(jobId);
      return "imported" as const;
    },
    /** The song's own job ended: counted as imported, already there or failed. */
    songEnded(file: string, outcome: ImportOutcome) {
      songIn(file).resolve();
      // Counted here, not at the commit: a resumed import counts the songs done before Parrot quit too (RT-LIFE-04).
      if (typeof outcome === "object") log(`[parrot-import] failed ${file}: ${outcome.error}`);
      count.ended(file, outcome);
    },

    /** A failed song's job runs again (its row's "Try again", UX-JOBS-02): its failure is no longer counted. */
    songRetried(file: string) {
      if (!count.retried(file)) return;
      songsIn.delete(file);
      log(`[parrot-import] trying ${file} again`);
    },

    // ---- the song's light copy (PAR-FMT-02), a job of its own: transcode → upload → commit ----
    /** Makes the light copy into `out`; null when the song needs none made here. */
    async transcodeLight(file: string, probe: ParrotSongProbe, out: string, signal?: AbortSignal): Promise<ParrotLightCopyMade | null> {
      const make = options.makeLightCopy;
      if (!make) return null;
      // PAR-UP-15: in `pause` the encoder waits too, so nothing competes with the song playing.
      await slots.whileHeld(signal);
      const info = await infoOf(file);
      const trackId = probe.existingTrackId ?? probe.ids.trackId;
      const fileId = parrotLightCopyToMake({ db: db(), trackId, originalFileId: probe.ids.fileId, durationMs: info.durationMs, longSongs: options.lightCopyLongSongs ?? false, log });
      if (!fileId) return null;
      const started = Date.now();
      const handle = await fs.open(file, "r");
      let bytes: Uint8Array;
      try {
        const original = parrotOriginalOnDisk(handle, probe.size);
        bytes = await make({
          size: original.size,
          read: original.read,
          container: info.format.container,
          codec: info.format.codec,
          durationMs: info.durationMs,
          tags: parrotCopyTagsOf(info),
        });
      } finally {
        await handle.close();
      }
      await fs.mkdir(path.dirname(out), { recursive: true });
      await fs.writeFile(out, bytes);
      return { path: out, fileId, bytes: bytes.length, fileHash: sha256Hex(bytes), originalBytes: probe.size, codec: info.format.codec, ms: Date.now() - started };
    },
    async uploadLight(made: ParrotLightCopyMade, signal: AbortSignal): Promise<TrackFileChunkRow[]> {
      const bytes = new Uint8Array(await fs.readFile(made.path));
      if (sha256Hex(bytes) !== made.fileHash) throw new Error(`the light copy ${made.path} changed on disk`);
      return uploadParrotFile({
        token: options.token,
        libraryKey,
        fileHash: made.fileHash,
        bytes,
        clientType: options.clientType,
        upload: transport.upload,
        openUploadSession: transport.openUploadSession,
        signal,
        slots,
        hold,
      });
    },
    /** The light copy is made and stored: its commit waits for its song to be published first. */
    lightReady(jobId: string) {
      lightReady.add(jobId);
      writer.schedule();
    },
    async commitLight(jobId: string, file: string, probe: ParrotSongProbe, made: ParrotLightCopyMade, chunks: TrackFileChunkRow[]) {
      // A song of this import: its own commit puts it in the library first (a resumed import whose song job ended finds it there).
      if ([...jobs.entries()].some(([id, job]) => id !== jobId && job.file === file && !job.light)) await songIn(file).promise;
      const trackId = probe.existingTrackId ?? probe.ids.trackId;
      await apply((library) =>
        hasParrotLightCopy(library, trackId) || !library.prepare("SELECT 1 FROM tracks WHERE id = ?").get(trackId)
          ? []
          : [buildParrotLightCopyOp({ trackId, fileId: made.fileId, sizeBytes: made.bytes, chunks, now: Date.now() })]
      );
      log(parrotLightCopyMadeLine({ trackId, fileId: made.fileId, originalBytes: made.originalBytes, codec: made.codec, copyBytes: made.bytes, ms: made.ms }));
      await published(jobId);
      await fs.rm(made.path, { force: true });
    },

    /** Every job ended: the photos still out get a last chance, then the last publish. Closes the library. */
    async finish(signal?: AbortSignal): Promise<ParrotImportResult> {
      try {
        signal?.throwIfAborted();
        // The photos still out get a last chance to go out with the import (PAR-META-15); the rest wait for the pass.
        if (photosOut.size > 0) await within(Promise.all(photosAsked.values()), waitMs, signal);
        await writer.publishLast();
        report({ phase: "done", currentFile: null });
        return result;
      } finally {
        close();
      }
    },
    close,
  };
};

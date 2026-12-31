/**
 * PAR-FMT-01, libraries stored whole: songs imported before split originals were on, or by an app that did not split
 * them, hold the user's file as one run of 1 MiB chunks, so a player downloads the file's pictures and tags before the
 * sound. Each app that holds the library key converts them on the device, one file at a time and in the background:
 * download the file, cut it (`splitParrotOriginal`), check that the cut file plays the very same frames, store the new
 * pieces under keys of their own, and publish the file's new row through the library's normal save. The file stored
 * whole stays until the new row is published and nobody reads it any more; a file that cannot be cut or checked stays
 * whole, remembered on the device so it is not downloaded again.
 *
 * The pass is safe to stop anywhere (sign-out, import, app killed): what it stored is remembered (`pending`) before its
 * first upload, and the next pass finishes it, uses it again, or removes it, after reading the library.
 *
 * PRIV-SRV-07, songs stored under recognisable names: while `moveNames` says yes, the same pass also stores each such
 * file (whole, split or light copy, with its tags) again under neutral names in a folder of its own: the same bytes cut
 * the same way, or cut on the way when the file is to be split. Each new piece is read back from the storage and
 * compared before the library names it, and the old pieces go as those of a converted file do.
 */
import {
  createParrotOp,
  type AlbumRow,
  type ParrotLibraryOp,
  type TrackFileChunkRow,
  type TrackFileRow,
} from "@space/parrot-library-db-definition";
import { apportionDeclaredBytes } from "@space/shared/storageCounting";
import { UPLOAD_RECHECK_AFTER_MS } from "@space/shared/storageLeftovers";
import { buildMediaObjectKey, parseMediaPlacementIdFromObjectKey } from "@space/shared/storagePlacement";
import { convertedNames, isRecognisableStoredKey, RECOGNISABLE_PREFIX } from "@space/shared/storedNames";
import { openParrotAudioStream, type ParrotAudioStream } from "./audioStream";
import type { ParrotChunkReads } from "./chunkReads";
import { parrotAlbumPayload } from "./copyChanges";
import { COVER_MAX_BYTES, pictureMime } from "@space/shared/coverPicture";
import type { ParrotLibraryQuery } from "./manage";
import { FILE_CHUNKS_SQL } from "./queries";
import { parrotSplitPieces, splitParrotOriginal, type ParrotOriginalPicture } from "./splitOriginal";

/**
 * What one device remembers of its conversions (on the device only; removed at sign-out):
 * - `pending`: a file whose new pieces were (maybe) stored, by file id: the attempt naming them, the objects the file
 *   had (its chunks, then its tags), every key stored for it, and when its new row was seen published (the old objects
 *   go some time after).
 * - `skipped`: a file left whole for good, by file id, with why (it cannot be cut, or the cut file did not play the same).
 */
export type ParrotOriginalConversionMemory = {
  pending: Record<string, ParrotOriginalConversionPending>;
  skipped: Record<string, string>;
};

export type ParrotOriginalConversionPending = {
  attempt: string;
  oldKeys: string[];
  newKeys: string[];
  /** The cover copies stored from the file's picture for its album, kept only if the album still has no cover. */
  coverKeys?: string[];
  /** When the cover copies were stored (epoch ms). */
  coverStoredAt?: number;
  albumId?: string | null;
  /** When the file's new row was first seen in the library (epoch ms); null while not published. */
  publishedAt?: number | null;
  /** Set when the pieces go to a folder of their own (a move): cut on the way, or the same pieces as before. */
  moved?: "cut" | "same";
  /** The file's stored size, taken twice until its old objects are removed. */
  bytes?: number;
};

export type ParrotOriginalConversionReport = {
  /** Files to cut (stored whole, not light copies, not left whole before) or to move. */
  candidates: number;
  /** Files cut, moved, or both. */
  converted: number;
  /** Left whole for good this pass (cannot be cut, too large for this device, the cut did not play the same). */
  skipped: number;
  failed: number;
  /** Old chunks removed this pass (from files converted this pass or before). */
  removed: number;
  stopped: boolean;
};

export type ParrotOriginalCover = {
  coverObjectKey: string;
  coverThumbObjectKey: string | null;
};

export type ParrotOriginalConversionArgs = {
  /** The library as this device holds it, read fresh at each step (another device may publish meanwhile). */
  query: () => ParrotLibraryQuery;
  /** One stored object's sealed bytes. */
  download: (objectKey: string) => Promise<Uint8Array>;
  /** SFV1 with the library's media key (the app's own `openSfv1` / `sealMediaObjectWithPadding`). */
  open: (sealed: Uint8Array) => Uint8Array | Promise<Uint8Array>;
  seal: (plain: Uint8Array) => Uint8Array | Promise<Uint8Array>;
  /**
   * Stores one sealed piece as `rawKey` on `placementId` (namespace "media", counting role "source" declaring
   * `declaredBytes`, STOR-USE-02) and resolves with the stored key (`media/<placementId>/<rawKey>`). Storing the same
   * key again replaces it.
   */
  upload: (
    rawKey: string,
    sealed: Uint8Array,
    options: { placementId: string; declaredBytes: number }
  ) => Promise<string>;
  deleteObjects: (objectKeys: string[]) => Promise<void>;
  /** The device's chunk reads (PAR-LYR-07): the old chunks go only once nothing reads them. */
  reads: ParrotChunkReads;
  /** Resolves when a song is not starting (PAR-PLAY-17): awaited before each download and upload. */
  whenFree: () => Promise<void>;
  /** Whether files stored whole are cut (default yes). */
  split?: boolean;
  /**
   * Whether files stored under recognisable names may be moved now. Asked again before each file, each transfer and
   * each removal, so the move stops wherever it is once this says no. Not given: this device moves nothing.
   */
  moveNames?: () => Promise<boolean>;
  /**
   * Whether the library `query` reads is the account's latest published one. Nothing is moved nor removed unless it
   * is. Not given: taken as it is.
   */
  current?: () => Promise<boolean>;
  /** The account's free room, null when it has no limit: a move never stores more than fits. */
  freeBytes?: () => Promise<number | null>;
  /**
   * Publishes the ops `rebase` plans on the library being published (first try, and again on each 409 replay): an
   * empty plan publishes nothing. Resolves once published (or nothing to publish), with `query` then reading the
   * published library; rejects when it could not publish. The library's file version must take the ops' schema
   * (`parrotLibraryStatementsForOps`: a file in parts needs schema 11).
   */
  publish: (rebase: (query: ParrotLibraryQuery) => Promise<ParrotLibraryOp[]>) => Promise<void>;
  /**
   * Stores the cover copies of a picture found in the file, for an album with no cover (PAR-META-04); null when the
   * picture cannot be made into copies. Not given: pictures are not used.
   */
  storeCover?: (picture: ParrotOriginalPicture) => Promise<ParrotOriginalCover | null>;
  memory: {
    read: () => ParrotOriginalConversionMemory | null | Promise<ParrotOriginalConversionMemory | null>;
    write: (next: ParrotOriginalConversionMemory) => void | Promise<void>;
  };
  newId: () => string;
  now: () => number;
  /** Waits `ms` or until `signal` aborts. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** Stops the pass between steps (sign-out, an import starting, app quit); the next pass carries on. */
  signal?: AbortSignal;
  /** Progress lines ("[parrot-convert] …"). */
  log?: (line: string) => void;
  /** Files larger than this stay whole on this device (a phone's memory); another device may convert them. */
  maxBytes?: number;
  /** How long the old chunks stay after the new row is published (another device may be playing them). */
  oldKeysGraceMs?: number;
  /** Longest wait for this device's own readers of the old chunks before trying again in a later pass. */
  readsTimeoutMs?: number;
};

/** The old chunks stay this long after the new row is published: a device that read the library before still plays them. */
export const PARROT_ORIGINAL_OLD_KEYS_GRACE_MS = 30 * 60_000;
const READS_TIMEOUT_MS = 5 * 60_000;
const MOVE_SWITCH_MS = 60_000;
/** Room a move leaves free beside the file it stores a second time. */
export const PARROT_MOVE_SPARE_BYTES = 4 * 1024 * 1024;

const BASE_FILE_COLUMNS = `id, track_id AS trackId, codec, container, mime, lossless, bitrate_kbps AS bitrateKbps,
  sample_rate AS sampleRate, size_bytes AS sizeBytes, light_copy AS lightCopy, created_at AS createdAt`;
const SPLIT_FILE_COLUMNS = `, header_bytes AS headerBytes, source_size_bytes AS sourceSizeBytes, tags_object_key AS tagsObjectKey`;
const WHOLE = `header_bytes IS NULL AND source_size_bytes IS NULL AND tags_object_key IS NULL`;

type RawFile = Omit<TrackFileRow, "lossless" | "lightCopy"> & {
  lossless: number | boolean;
  lightCopy: number | boolean;
};

const ALBUM_SQL = `SELECT al.id, al.title, al.album_artist_id AS albumArtistId, al.year, al.kind, al.music_id AS musicId,
  al.music_edition_id AS musicEditionId, al.cover_object_key AS coverObjectKey, al.cover_thumb_object_key AS coverThumbObjectKey,
  al.created_at AS createdAt, al.genre FROM albums al JOIN tracks t ON t.album_id = al.id WHERE t.id = ?`;

/** Whether the library holds schema 11's layout columns; a schema 10 library holds only files stored whole. */
const hasSplitColumns = async (query: ParrotLibraryQuery) =>
  (await query<{ name: string }>(`SELECT name FROM pragma_table_info('track_files')`)).some(
    (column) => column.name === "header_bytes"
  );

const fileRow = async (
  query: ParrotLibraryQuery,
  id: string
): Promise<{ file: TrackFileRow; whole: boolean } | null> => {
  const split = await hasSplitColumns(query);
  const [row] = await query<RawFile & { whole: number }>(
    `SELECT ${BASE_FILE_COLUMNS}${split ? SPLIT_FILE_COLUMNS : ""}, ${split ? `(${WHOLE})` : "1"} AS whole FROM track_files WHERE id = ?`,
    [id]
  );
  if (!row) return null;
  const { whole, ...file } = row;
  return {
    file: { ...file, lossless: !!file.lossless, lightCopy: !!file.lightCopy },
    whole: !!whole,
  };
};

const chunksOf = (query: ParrotLibraryQuery, fileId: string) => query<TrackFileChunkRow>(FILE_CHUNKS_SQL, [fileId]);

/** Every object the file is stored in: its chunks in order, then its tags. */
const storedKeys = (file: Pick<TrackFileRow, "tagsObjectKey">, chunks: readonly TrackFileChunkRow[]) => [
  ...chunks.map((chunk) => chunk.objectKey),
  ...(file.tagsObjectKey ? [file.tagsObjectKey] : []),
];

const sameKeys = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((key, i) => key === b[i]);

/** Those of `keys` no stored file nor album of `query`'s library names (never removed). */
const unreferenced = async (query: ParrotLibraryQuery, keys: readonly string[]) => {
  const named = new Set<string>();
  for (let i = 0; i < keys.length; i += 400) {
    const part = keys.slice(i, i + 400);
    const marks = part.map(() => "?").join(", ");
    const rows = await query<{ key: string }>(
      `SELECT object_key AS key FROM track_file_chunks WHERE object_key IN (${marks})
       UNION SELECT cover_object_key FROM albums WHERE cover_object_key IN (${marks})
       UNION SELECT cover_thumb_object_key FROM albums WHERE cover_thumb_object_key IN (${marks})`,
      [...part, ...part, ...part]
    );
    for (const row of rows) named.add(row.key);
  }
  if (await hasSplitColumns(query)) {
    for (let i = 0; i < keys.length; i += 400) {
      const part = keys.slice(i, i + 400);
      const rows = await query<{ key: string }>(
        `SELECT tags_object_key AS key FROM track_files WHERE tags_object_key IN (${part.map(() => "?").join(", ")})`,
        part
      );
      for (const row of rows) named.add(row.key);
    }
  }
  return keys.filter((key) => !named.has(key));
};

/** A reader of `parts` end to end, as `openParrotAudioStream` reads (`end` inclusive). */
const readerOf = (parts: readonly Uint8Array[]) => {
  const size = parts.reduce((sum, part) => sum + part.length, 0);
  const read = async (start: number, end: number) => {
    const last = Math.min(end + 1, size);
    const out = new Uint8Array(Math.max(0, last - start));
    let at = 0;
    for (const part of parts) {
      const from = Math.max(start - at, 0);
      const to = Math.min(last - at, part.length);
      if (from < to) out.set(part.subarray(from, to), at + from - start);
      at += part.length;
      if (at >= last) break;
    }
    return out;
  };
  return { read, size };
};

const sameValue = (a: unknown, b: unknown): boolean => {
  if (a instanceof Uint8Array || b instanceof Uint8Array) {
    return (
      a instanceof Uint8Array && b instanceof Uint8Array && a.length === b.length && a.every((byte, i) => byte === b[i])
    );
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    return [...keys].every((key) =>
      sameValue((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key])
    );
  }
  return Object.is(a, b);
};

/**
 * Null when `split` plays exactly as `original` does: the same decoding (codec, its setup, rate, channels, the samples
 * cut at both ends) and the same coded frames, one for one; else what differs.
 */
export const parrotSplitPlaysTheSame = async (
  original: readonly Uint8Array[],
  split: readonly Uint8Array[],
  container: string,
  codec: string
): Promise<string | null> => {
  const open = (parts: readonly Uint8Array[]): Promise<ParrotAudioStream> =>
    openParrotAudioStream({ ...readerOf(parts), container, codec });
  const [a, b] = await Promise.all([open(original), open(split)]);
  if (!sameValue(decodingOf(a.track), decodingOf(b.track))) return "the cut file decodes differently";
  for (let frame = 0; ; frame += 1) {
    const [x, y] = await Promise.all([a.packets.next(), b.packets.next()]);
    if (x.done || y.done)
      return x.done && y.done ? null : `the cut file holds ${x.done ? "more" : "fewer"} frames (${frame} in common)`;
    if (x.value.frames !== y.value.frames || !sameValue(x.value.bytes, y.value.bytes)) return `frame ${frame} differs`;
  }
};

/**
 * What a decoder is given for `track`. A Vorbis setup (Xiph-laced identification, comment and setup headers) is taken
 * without its comment header: it holds the file's tags, which the cut moves aside, and no decoder reads it.
 */
const decodingOf = (track: ParrotAudioStream["track"]) => {
  if (track.kind !== "webcodecs" || track.codec !== "vorbis" || !track.description) return track;
  const laced = track.description;
  if (laced[0] !== 2) return track;
  const sizes: number[] = [];
  let at = 1;
  for (let packet = 0; packet < 2; packet += 1) {
    let size = 0;
    while (laced[at] === 255) size += laced[at++]!;
    if (at >= laced.length) return track;
    sizes.push(size + laced[at++]!);
  }
  const identification = laced.subarray(at, at + sizes[0]!);
  const setup = laced.subarray(at + sizes[0]! + sizes[1]!);
  return { ...track, description: undefined, identification, setup };
};

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** `items` in a random order. */
const shuffled = <T>(items: readonly T[]): T[] => {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
};

/**
 * The account's move switch (`LibraryMeta.moveStoredNames`) as `moveNames` asks for it, before every transfer: the
 * server is asked at most once a minute. A read that fails is off.
 */
export const parrotMoveSwitch = (read: () => Promise<boolean>, now: () => number) => {
  let asked: { at: number; on: Promise<boolean> } | null = null;
  return (): Promise<boolean> => {
    if (!asked || now() - asked.at >= MOVE_SWITCH_MS) asked = { at: now(), on: read().catch(() => false) };
    return asked.on;
  };
};

const defaultSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done, { once: true });
  });

/**
 * The pass's ops planned again on `query`'s library: the new row of a file only while the library still holds it in
 * the objects the pass downloaded (`oldKeys`), and the album's cover only while the album has none.
 */
export const rebaseParrotOriginalConversionOps = async (
  query: ParrotLibraryQuery,
  ops: readonly ParrotLibraryOp[],
  oldKeysByFile: Readonly<Record<string, readonly string[]>>
): Promise<ParrotLibraryOp[]> => {
  const rebased: ParrotLibraryOp[] = [];
  const kept = new Set<string>();
  for (const op of ops) {
    if (op.type !== "track_file.upsert") continue;
    const oldKeys = oldKeysByFile[op.payload.file.id];
    const current = await fileRow(query, op.payload.file.id);
    if (!oldKeys || !current) continue;
    if (!sameKeys(storedKeys(current.file, await chunksOf(query, current.file.id)), oldKeys)) continue;
    const { file } = op.payload;
    rebased.push({
      ...op,
      payload: {
        ...op.payload,
        file: {
          ...current.file,
          sizeBytes: file.sizeBytes,
          headerBytes: file.headerBytes,
          sourceSizeBytes: file.sourceSizeBytes,
          tagsObjectKey: file.tagsObjectKey,
        },
      },
    });
    kept.add(current.file.trackId);
  }
  for (const op of ops) {
    if (op.type !== "album.upsert") continue;
    for (const trackId of kept) {
      const [album] = await query<AlbumRow>(ALBUM_SQL, [trackId]);
      if (album?.id !== op.payload.id || album.coverObjectKey) continue;
      rebased.push({
        ...op,
        payload: {
          ...parrotAlbumPayload(album),
          coverObjectKey: op.payload.coverObjectKey,
          coverThumbObjectKey: op.payload.coverThumbObjectKey,
        },
      });
      break;
    }
  }
  return rebased;
};

/** Runs one pass over the library's files to cut or to move; resolves with what it did. */
export const runParrotOriginalConversion = async (
  args: ParrotOriginalConversionArgs
): Promise<ParrotOriginalConversionReport> => {
  const report: ParrotOriginalConversionReport = {
    candidates: 0,
    converted: 0,
    skipped: 0,
    failed: 0,
    removed: 0,
    stopped: false,
  };
  const log = (line: string) => args.log?.(`[parrot-convert] ${line}`);
  const sleep = args.sleep ?? defaultSleep;
  const grace = args.oldKeysGraceMs ?? PARROT_ORIGINAL_OLD_KEYS_GRACE_MS;
  const stored = await args.memory.read();
  const memory: ParrotOriginalConversionMemory = {
    pending: { ...stored?.pending },
    skipped: { ...stored?.skipped },
  };
  const remember = () =>
    args.memory.write({
      pending: { ...memory.pending },
      skipped: { ...memory.skipped },
    });
  const stopped = () => !!args.signal?.aborted;

  const movesOn = async () => !!args.moveNames && (await args.moveNames());
  /** A move writes and deletes only from the account's latest library: an older one may name objects long replaced. */
  const requireLatest = async () => {
    if (args.current && !(await args.current())) throw new Error("the library here is not the account's latest");
  };

  /** Removes `keys` that the library does not name; resolves with how many. */
  const remove = async (keys: readonly string[]) => {
    if (keys.length > 0) await requireLatest();
    const gone = await unreferenced(args.query(), keys);
    if (gone.length > 0) await args.deleteObjects(gone);
    return gone.length;
  };

  /**
   * Settles a remembered file from the library as it is now. `known`: the library is the published one (pass start,
   * or after a publish that resolved); after a publish that failed, only a published new row is believed.
   * Resolves with whether the file's new row is in the library.
   */
  const settle = async (fileId: string, known: boolean): Promise<"published" | "unchanged" | "gone"> => {
    const entry = memory.pending[fileId];
    if (!entry) return "gone";
    const query = args.query();
    const current = await fileRow(query, fileId);
    const keys = current ? storedKeys(current.file, await chunksOf(query, fileId)) : [];
    const newKeys = new Set(entry.newKeys);
    if (keys.length > 0 && keys.every((key) => newKeys.has(key))) {
      if (entry.publishedAt == null) {
        entry.publishedAt = args.now();
        await remember();
      }
      return "published";
    }
    if (!known || (current && sameKeys(keys, entry.oldKeys))) return "unchanged";
    // Another device stored the file again, or it was deleted: what this device stored for it is not used.
    await remove([...entry.newKeys, ...(entry.coverKeys ?? [])]);
    delete memory.pending[fileId];
    await remember();
    log(`${fileId}: changed meanwhile, its new pieces removed`);
    return "gone";
  };

  /** Files whose old chunks this pass could not remove (still read, or the removal failed): a later pass does. */
  const deferred = new Set<string>();

  /** Removes a published file's old chunks once the grace passed and nothing on this device reads them. */
  const finish = async (fileId: string) => {
    const entry = memory.pending[fileId];
    if (!entry || deferred.has(fileId) || entry.publishedAt == null || args.now() - entry.publishedAt < grace)
      return false;
    if (!(await args.reads.free(entry.oldKeys, args.readsTimeoutMs ?? READS_TIMEOUT_MS))) {
      deferred.add(fileId);
      log(`${fileId}: old chunks still being read, removed in a later pass`);
      return false;
    }
    if (entry.moved && !(await movesOn())) {
      deferred.add(fileId);
      return false;
    }
    const covers = entry.coverKeys ?? [];
    report.removed += await remove([...entry.oldKeys, ...covers]);
    delete memory.pending[fileId];
    await remember();
    log(`${fileId}: ${entry.oldKeys.length} old chunk(s) removed`);
    return true;
  };

  const finishDue = async () => {
    for (const fileId of Object.keys(memory.pending)) {
      if (stopped()) return;
      await finish(fileId).catch((error) => {
        deferred.add(fileId);
        log(`${fileId}: removing old chunks failed: ${errorText(error)}`);
      });
    }
  };

  // What an earlier pass left: finish it, keep it for this pass to use again, or remove it.
  for (const fileId of Object.keys(memory.pending)) {
    if (stopped()) break;
    await settle(fileId, true).catch((error) => log(`${fileId}: settling failed: ${errorText(error)}`));
  }

  /** The files this pass has work on: those to cut, and while moves are on, those with an object to rename. */
  const plan = async () => {
    const query = args.query();
    const split = await hasSplitColumns(query);
    const whole = split ? `(${WHOLE})` : "1";
    const old = `(EXISTS (SELECT 1 FROM track_file_chunks c WHERE c.track_file_id = f.id AND c.object_key LIKE '${RECOGNISABLE_PREFIX}%')${
      split ? ` OR f.tags_object_key LIKE '${RECOGNISABLE_PREFIX}%'` : ""
    })`;
    const rows = await query<{ id: string; cut: number; old: number }>(
      `SELECT f.id, light_copy = 0 AND ${whole} AS cut, ${old} AS old FROM track_files f ORDER BY f.created_at, f.id`
    );
    const moving = await movesOn();
    const todo = rows.filter(
      (row) =>
        memory.pending[row.id]?.publishedAt == null &&
        ((!!row.cut && args.split !== false && !memory.skipped[row.id]) || (!!row.old && moving))
    );
    log(
      `start: ${rows.filter((row) => row.cut).length} file(s) stored whole, ${rows.filter((row) => row.old).length} under old names` +
        `${moving ? "" : " (not moved)"}, ${todo.length} to do, ${Object.keys(memory.pending).length} remembered`
    );
    // Two devices moving at once seldom take the same file.
    return moving ? shuffled(todo) : todo;
  };
  const todo = await plan();
  report.candidates = todo.length;

  /**
   * Whether `bytes` more fit in the account now. Files published wait for their old objects to go before another is
   * stored a second time when, together, they would take more than a quarter of what was free.
   */
  const hasRoom = async (bytes: number) => {
    while (!stopped()) {
      await finishDue();
      const free = await args.freeBytes?.();
      if (free == null) return true;
      const waiting = Object.entries(memory.pending).filter(
        ([fileId, entry]) => entry.publishedAt != null && !deferred.has(fileId)
      );
      const taken = waiting.reduce((sum, [, entry]) => sum + (entry.bytes ?? 0), 0);
      if (bytes * 1.1 + PARROT_MOVE_SPARE_BYTES <= free && (taken === 0 || taken + bytes <= (free + taken) / 4)) return true;
      if (waiting.length === 0) return false;
      await sleep(
        Math.max(0, Math.min(...waiting.map(([, entry]) => entry.publishedAt! + grace - args.now()))),
        args.signal
      );
    }
    return false;
  };

  const skip = async (fileId: string, reason: string) => {
    const earlier = memory.pending[fileId];
    if (earlier) await remove([...earlier.newKeys, ...(earlier.coverKeys ?? [])]);
    delete memory.pending[fileId];
    memory.skipped[fileId] = reason;
    await remember();
    report.skipped += 1;
    log(`${fileId}: stays whole: ${reason}`);
  };

  const convert = async (fileId: string): Promise<void> => {
    const query = args.query();
    const current = await fileRow(query, fileId);
    if (!current) return;
    const { file } = current;
    const oldChunks = await chunksOf(query, fileId);
    const oldKeys = storedKeys(file, oldChunks);
    const moving = oldKeys.some(isRecognisableStoredKey) && (await movesOn());
    let cutting = args.split !== false && current.whole && !file.lightCopy && !memory.skipped[fileId];
    if (cutting && args.maxBytes != null && file.sizeBytes > args.maxBytes) {
      log(`${fileId}: ${file.sizeBytes} bytes, larger than this device converts`);
      cutting = false;
    }
    if (!cutting && !moving) return;
    const placements = new Set(oldKeys.map(parseMediaPlacementIdFromObjectKey));
    const [oldPlacementId] = placements;
    const broken =
      oldChunks.length === 0 || placements.size !== 1 || !oldPlacementId
        ? "no placement"
        : oldChunks.some(
              (chunk, i) =>
                chunk.plainOffset !== (i === 0 ? 0 : oldChunks[i - 1]!.plainOffset + oldChunks[i - 1]!.plainSize)
            )
          ? "chunks do not follow each other"
          : null;
    if (broken || !oldPlacementId) {
      if (cutting) return skip(fileId, broken ?? "no placement");
      log(`${fileId}: not moved: ${broken}`);
      return;
    }
    if (moving) {
      await requireLatest();
      if (!(await hasRoom(file.sizeBytes))) {
        // What a stopped attempt stored takes room too: given back, the file may fit.
        const earlier = memory.pending[fileId];
        if (earlier) {
          await remove([...earlier.newKeys, ...(earlier.coverKeys ?? [])]);
          delete memory.pending[fileId];
          await remember();
        }
        if (!earlier || !(await hasRoom(file.sizeBytes))) {
          log(`${fileId}: not moved yet: no room for a second copy of its ${file.sizeBytes} bytes`);
          return;
        }
      }
    }

    /** Before each transfer: playback first, and a move only while it is on. */
    const mayTransfer = async () => {
      await args.whenFree();
      args.signal?.throwIfAborted();
      if (moving && !(await movesOn())) throw new Error("moves were switched off");
    };
    const readObject = async (objectKey: string) => {
      await mayTransfer();
      return args.open(await args.download(objectKey));
    };
    const readChunk = async (chunk: TrackFileChunkRow) => {
      const plain = await readObject(chunk.objectKey);
      if (plain.length !== chunk.plainSize)
        throw new Error(`chunk ${chunk.idx} holds ${plain.length} bytes, not ${chunk.plainSize}`);
      return plain;
    };

    /** Stores the file's objects again as `form` says, publishes its row naming them, and settles it. */
    const storeAgain = async (form: {
      kind: "cut" | "same";
      /** Its pieces in order; each is read when its turn to be stored comes. */
      pieces: ReadonlyArray<{ size: number; read: () => Uint8Array | Promise<Uint8Array> }>;
      tags: Uint8Array | null;
      /** What the account counts for the file (STOR-USE-02). */
      countedBytes: number;
      columns: Pick<TrackFileRow, "sizeBytes" | "headerBytes" | "sourceSizeBytes">;
      cover: { album: AlbumRow; picture: ParrotOriginalPicture; store: NonNullable<typeof args.storeCover> } | null;
      done: string;
    }): Promise<void> => {
      const { pieces, tags } = form;
      const moved = moving ? form.kind : undefined;
      const placementOf = (names: ReturnType<typeof convertedNames>) => (moving ? names.placementId : oldPlacementId);
      const shares = apportionDeclaredBytes(form.countedBytes, [
        ...pieces.map((piece) => piece.size),
        ...(tags ? [tags.length] : []),
      ]);
      // Resumed after a stop: the same attempt names the same keys, so storing again replaces what was stored.
      const earlier = memory.pending[fileId];
      const earlierNames = earlier && convertedNames(earlier.attempt);
      // One that named its pieces another way (an earlier version) or cut them another way starts afresh, and what it
      // stored is removed.
      const resumed =
        earlier &&
        earlierNames &&
        earlier.moved === moved &&
        sameKeys(earlier.oldKeys, oldKeys) &&
        earlier.newKeys.includes(buildMediaObjectKey(placementOf(earlierNames), earlierNames.piece(0)));
      const attempt = resumed ? earlier.attempt : args.newId();
      const names = convertedNames(attempt);
      const placementId = placementOf(names);
      const rawKeys = [...pieces.map((_, idx) => names.piece(idx)), ...(tags ? [names.tags] : [])];
      const entry: ParrotOriginalConversionPending = {
        attempt,
        oldKeys,
        newKeys: [
          ...new Set([
            ...(resumed ? earlier.newKeys : []),
            ...rawKeys.map((raw) => buildMediaObjectKey(placementId, raw)),
          ]),
        ],
        coverKeys: resumed ? earlier.coverKeys : undefined,
        coverStoredAt: resumed ? earlier.coverStoredAt : undefined,
        albumId: null,
        publishedAt: null,
        ...(moved ? { moved, bytes: file.sizeBytes } : {}),
      };
      if (earlier && !resumed) await remove([...earlier.newKeys, ...(earlier.coverKeys ?? [])]);
      memory.pending[fileId] = entry;
      await remember();

      const startedAt = args.now();
      const store = async (idx: number) => {
        const plain = idx < pieces.length ? await pieces[idx]!.read() : tags!;
        await mayTransfer();
        const sealed = await args.seal(plain);
        // The library key's own seal, opened again: a piece no app could read is never stored.
        if (!sameValue(await args.open(sealed), plain)) throw new Error(`piece ${idx} does not open to what was sealed`);
        const key = await args.upload(rawKeys[idx]!, sealed, { placementId, declaredBytes: shares[idx]! });
        if (!entry.newKeys.includes(key)) {
          entry.newKeys.push(key);
          await remember();
        }
        // The old object of a moved file is deleted on the strength of this read.
        if (moving && !sameValue(await readObject(key), plain)) throw new Error(`piece ${idx} does not read back as it was`);
        return key;
      };
      const inOrder = rawKeys.map((_, idx) => idx);
      const keys: string[] = [];
      for (const idx of moving ? shuffled(inOrder) : inOrder) keys[idx] = await store(idx);
      let offset = 0;
      const chunks: TrackFileChunkRow[] = pieces.map((piece, idx) => {
        const chunk = { idx, objectKey: keys[idx]!, plainOffset: offset, plainSize: piece.size };
        offset += piece.size;
        return chunk;
      });

      const meta = () => ({
        id: args.newId(),
        createdAt: new Date(args.now()).toISOString(),
      });
      const ops: ParrotLibraryOp[] = [
        createParrotOp(
          "track_file.upsert",
          {
            file: { ...file, ...form.columns, tagsObjectKey: tags ? keys[pieces.length]! : null },
            chunks,
          },
          meta()
        ),
      ];
      if (form.cover) {
        const { album, picture } = form.cover;
        // Copies stored long ago may have been cleaned as leftovers by another device (STOR-PLACE-06): stored again.
        if (entry.coverKeys && args.now() - (entry.coverStoredAt ?? 0) >= UPLOAD_RECHECK_AFTER_MS) {
          await remove(entry.coverKeys);
          entry.coverKeys = undefined;
          await remember();
        }
        // Resumed: the copies stored by the same attempt are used again, not stored a second time.
        const [coverObjectKey, coverThumbObjectKey] = entry.coverKeys ?? [];
        let cover: ParrotOriginalCover | null = coverObjectKey
          ? { coverObjectKey, coverThumbObjectKey: coverThumbObjectKey ?? null }
          : null;
        if (!cover) {
          await mayTransfer();
          // A failed store fails the file (a later pass tries again with the same pieces) rather than publish it
          // without its album's only cover; null is a picture no copies can be made of, which no app could show either.
          cover = await form.cover.store(picture).catch((error) => {
            throw new Error(`its picture, its album's only cover, was not stored: ${errorText(error)}`);
          });
          entry.coverStoredAt = args.now();
        }
        if (cover) {
          entry.coverKeys = [cover.coverObjectKey, ...(cover.coverThumbObjectKey ? [cover.coverThumbObjectKey] : [])];
          entry.albumId = album.id;
          await remember();
          ops.push(createParrotOp("album.upsert", { ...parrotAlbumPayload(album), ...cover }, meta()));
        }
      }

      args.signal?.throwIfAborted();
      if (moving && !(await movesOn())) throw new Error("moves were switched off");
      let published = true;
      await args
        .publish(async (library) => {
          // Asked at each replay: a device asleep since it stored the pieces may find them cleaned as leftovers.
          if (moving && args.now() - startedAt > UPLOAD_RECHECK_AFTER_MS)
            throw new Error("its new pieces were stored too long ago");
          return rebaseParrotOriginalConversionOps(library, ops, { [fileId]: oldKeys });
        })
        .catch((error) => {
          published = false;
          log(`${fileId}: publishing failed: ${errorText(error)}`);
        });
      const outcome = await settle(fileId, published);
      if (outcome === "published") {
        report.converted += 1;
        log(`${fileId}: ${form.done}${entry.albumId ? ", its picture offered as the album's cover" : ""}${moved ? ", under new names" : ""}`);
      } else if (outcome === "unchanged" && published) {
        // Published, but the plan was empty: the library changed between the reads. The next pass tries again.
        await remove([...entry.newKeys, ...(entry.coverKeys ?? [])]);
        delete memory.pending[fileId];
        await remember();
        report.failed += 1;
      } else if (!published) report.failed += 1;
    };

    /** Cuts the file stored whole and stores it cut; false when it stays whole, remembered with why. */
    const cutAndStore = async (parts: readonly Uint8Array[]): Promise<boolean> => {
      const whole = async (reason: string) => {
        await skip(fileId, reason);
        return false;
      };
      const original = parts.length === 1 ? parts[0]! : concatParts(parts);
      if (original.length !== file.sizeBytes)
        return whole(`stored ${original.length} bytes, the row says ${file.sizeBytes}`);
      const cut = splitParrotOriginal(original, file.container);
      if (cut.kind === "unsupported") return whole(cut.reason);
      const differs = await parrotSplitPlaysTheSame(
        [original],
        [cut.header, cut.payload],
        file.container,
        file.codec
      ).catch((error) => `the cut file cannot be read: ${errorText(error)}`);
      if (differs) return whole(differs);
      // The split file leaves its pictures out: one that would be its album's only cover goes in the cover copies, so a
      // device that cannot store them leaves the file whole for one that can.
      const [album] = await args.query()<AlbumRow>(ALBUM_SQL, [file.trackId]);
      const { picture } = cut;
      const coverWanted =
        !!album &&
        !album.coverObjectKey &&
        !!picture &&
        picture.bytes.length <= COVER_MAX_BYTES &&
        !!pictureMime(picture.bytes);
      if (coverWanted && !args.storeCover)
        return whole("its picture would be its album's only cover, and this device does not store covers");

      const pieces = parrotSplitPieces(cut.header, cut.payload);
      const tags = cut.tags.groups.length > 0 ? new TextEncoder().encode(JSON.stringify(cut.tags)) : null;
      await storeAgain({
        kind: "cut",
        pieces: pieces.map((piece) => ({ size: piece.length, read: () => piece })),
        tags,
        countedBytes: original.length,
        columns: {
          sizeBytes: cut.header.length + cut.payload.length,
          headerBytes: cut.header.length,
          sourceSizeBytes: original.length,
        },
        cover: coverWanted && args.storeCover ? { album, picture, store: args.storeCover } : null,
        done:
          `stored split: header ${cut.header.length} bytes, sound ${cut.payload.length} bytes in ${pieces.length - (cut.header.length > 0 ? 1 : 0)} piece(s), ` +
          `tags ${tags?.length ?? 0} bytes, ${cut.picturesDropped} picture(s) left out, from ${original.length} bytes`,
      });
      return true;
    };

    const release = args.reads.hold(oldKeys);
    try {
      const parts: Uint8Array[] = [];
      if (cutting) {
        for (const chunk of oldChunks) parts.push(await readChunk(chunk));
        if (await cutAndStore(parts)) return;
      }
      if (!moving) return;
      await storeAgain({
        kind: "same",
        pieces: oldChunks.map((chunk, idx) => ({ size: chunk.plainSize, read: () => parts[idx] ?? readChunk(chunk) })),
        tags: file.tagsObjectKey ? await readObject(file.tagsObjectKey) : null,
        countedBytes: file.sourceSizeBytes ?? file.sizeBytes,
        columns: { sizeBytes: file.sizeBytes, headerBytes: file.headerBytes, sourceSizeBytes: file.sourceSizeBytes },
        cover: null,
        done: `the same ${oldChunks.length} piece(s) stored again`,
      });
    } finally {
      release();
    }
  };

  for (const { id } of todo) {
    if (stopped()) break;
    await finishDue();
    if (stopped()) break;
    try {
      await convert(id);
    } catch (error) {
      if (stopped()) break;
      report.failed += 1;
      log(`${id}: failed: ${errorText(error)}`);
    }
  }
  // The files converted this pass keep their old chunks for the grace; the pass waits it out unless stopped.
  while (!stopped()) {
    await finishDue();
    const due = Object.entries(memory.pending)
      .map(([fileId, entry]) =>
        entry.publishedAt == null || deferred.has(fileId) ? null : entry.publishedAt + grace - args.now()
      )
      .filter((left): left is number => left !== null);
    if (due.length === 0) break;
    await sleep(Math.max(0, Math.min(...due)), args.signal);
  }
  report.stopped = stopped();
  log(
    `${report.stopped ? "stopped" : "done"}: ${report.converted} converted, ${report.skipped} left whole, ${report.failed} failed, ${report.removed} old object(s) removed`
  );
  return report;
};

const concatParts = (parts: readonly Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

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
import { openParrotAudioStream, type ParrotAudioStream } from "./audioStream";
import type { ParrotChunkReads } from "./chunkReads";
import { parrotAlbumPayload } from "./copyChanges";
import { PARROT_COVER_MAX_BYTES, parrotCoverMime } from "./covers";
import type { ParrotLibraryQuery } from "./manage";
import { FILE_CHUNKS_SQL } from "./queries";
import { parrotSplitPieces, splitParrotOriginal, type ParrotOriginalPicture } from "./splitOriginal";

/**
 * What one device remembers of its conversions (on the device only; removed at sign-out):
 * - `pending`: a file whose new pieces were (maybe) stored, by file id: the attempt naming them, the chunks of the file
 *   stored whole, every key stored for it, and when its new row was seen published (the old chunks go some time after).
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
};

export type ParrotOriginalConversionReport = {
  /** Files stored whole, not light copies, not left whole before. */
  candidates: number;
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

/** The raw (unplaced) key of piece `idx` of attempt `attempt` of file `fileId`, and of its tags object. */
export const parrotConvertedPieceKey = (fileId: string, attempt: string, idx: number) =>
  `${fileId}/split-${attempt}-${String(idx).padStart(5, "0")}`;
export const parrotConvertedTagsKey = (fileId: string, attempt: string) => `${fileId}/split-${attempt}-tags`;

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
 * The pass's ops planned again on `query`'s library: the new row of a file only while the library still holds it
 * stored whole on the chunks the pass downloaded (`oldKeys`), and the album's cover only while the album has none.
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
    if (!oldKeys || !current?.whole || current.file.lightCopy) continue;
    if (
      !sameKeys(
        (await chunksOf(query, current.file.id)).map((chunk) => chunk.objectKey),
        oldKeys
      )
    )
      continue;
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

/** Runs one pass over the library's files stored whole; resolves with what it did. */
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

  /** Removes `keys` that the library does not name; true once removed (or none to remove). */
  const remove = async (keys: readonly string[]) => {
    const gone = await unreferenced(args.query(), keys);
    if (gone.length > 0) await args.deleteObjects(gone);
    return gone.length;
  };

  /**
   * Settles a remembered file from the library as it is now. `known`: the library is the published one (pass start,
   * or after a publish that resolved); after a publish that failed, only a published new row is believed.
   * Resolves with whether the file's new row is in the library.
   */
  const settle = async (fileId: string, known: boolean): Promise<"published" | "whole" | "gone"> => {
    const entry = memory.pending[fileId];
    if (!entry) return "gone";
    const query = args.query();
    const current = await fileRow(query, fileId);
    const keys = current ? (await chunksOf(query, fileId)).map((chunk) => chunk.objectKey) : [];
    const newKeys = new Set(entry.newKeys);
    if (current && !current.whole && keys.length > 0 && keys.every((key) => newKeys.has(key))) {
      if (entry.publishedAt == null) {
        entry.publishedAt = args.now();
        await remember();
      }
      return "published";
    }
    if (!known) return "whole";
    if (current?.whole && sameKeys(keys, entry.oldKeys)) return "whole";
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

  const query = args.query();
  const split = await hasSplitColumns(query);
  const rows = await query<{ id: string; sizeBytes: number }>(
    `SELECT id, size_bytes AS sizeBytes FROM track_files WHERE light_copy = 0${split ? ` AND ${WHOLE}` : ""} ORDER BY created_at, id`
  );
  const todo = rows.filter((row) => !memory.skipped[row.id] && memory.pending[row.id]?.publishedAt == null);
  report.candidates = todo.length;
  log(
    `start: ${rows.length} file(s) stored whole, ${todo.length} to convert, ${Object.keys(memory.pending).length} remembered`
  );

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
    if (!current?.whole || current.file.lightCopy) return;
    const { file } = current;
    if (args.maxBytes != null && file.sizeBytes > args.maxBytes) {
      log(`${fileId}: ${file.sizeBytes} bytes, larger than this device converts`);
      return;
    }
    const oldChunks = await chunksOf(query, fileId);
    const oldKeys = oldChunks.map((chunk) => chunk.objectKey);
    const placements = new Set(oldKeys.map(parseMediaPlacementIdFromObjectKey));
    const [placementId] = placements;
    if (oldChunks.length === 0 || placements.size !== 1 || !placementId) return skip(fileId, "no placement");
    if (
      oldChunks.some(
        (chunk, i) => chunk.plainOffset !== (i === 0 ? 0 : oldChunks[i - 1]!.plainOffset + oldChunks[i - 1]!.plainSize)
      )
    ) {
      return skip(fileId, "chunks do not follow each other");
    }

    const release = args.reads.hold(oldKeys);
    const parts: Uint8Array[] = [];
    try {
      for (const chunk of oldChunks) {
        await args.whenFree();
        if (stopped()) return;
        const plain = await args.open(await args.download(chunk.objectKey));
        if (plain.length !== chunk.plainSize)
          throw new Error(`chunk ${chunk.idx} holds ${plain.length} bytes, not ${chunk.plainSize}`);
        parts.push(plain);
      }
    } finally {
      release();
    }
    const original = parts.length === 1 ? parts[0]! : concatParts(parts);
    if (original.length !== file.sizeBytes)
      return skip(fileId, `stored ${original.length} bytes, the row says ${file.sizeBytes}`);

    const cut = splitParrotOriginal(original, file.container);
    if (cut.kind === "unsupported") return skip(fileId, cut.reason);
    const differs = await parrotSplitPlaysTheSame(
      [original],
      [cut.header, cut.payload],
      file.container,
      file.codec
    ).catch((error) => `the cut file cannot be read: ${errorText(error)}`);
    if (differs) return skip(fileId, differs);
    // The split file leaves its pictures out: one that would be its album's only cover goes in the cover copies, so a
    // device that cannot store them leaves the file whole for one that can.
    const [album] = await args.query()<AlbumRow>(ALBUM_SQL, [file.trackId]);
    const picture = cut.picture;
    const coverWanted =
      !!album &&
      !album.coverObjectKey &&
      !!picture &&
      picture.bytes.length <= PARROT_COVER_MAX_BYTES &&
      !!parrotCoverMime(picture.bytes);
    if (coverWanted && !args.storeCover)
      return skip(fileId, "its picture would be its album's only cover, and this device does not store covers");

    const pieces = parrotSplitPieces(cut.header, cut.payload);
    const tags = cut.tags.groups.length > 0 ? new TextEncoder().encode(JSON.stringify(cut.tags)) : null;
    const shares = apportionDeclaredBytes(original.length, [
      ...pieces.map((piece) => piece.length),
      ...(tags ? [tags.length] : []),
    ]);
    // Resumed after a stop: the same attempt names the same keys, so storing again replaces what was stored.
    const earlier = memory.pending[fileId];
    const attempt = earlier && sameKeys(earlier.oldKeys, oldKeys) ? earlier.attempt : args.newId();
    const rawKeys = [
      ...pieces.map((_, idx) => parrotConvertedPieceKey(fileId, attempt, idx)),
      ...(tags ? [parrotConvertedTagsKey(fileId, attempt)] : []),
    ];
    const entry: ParrotOriginalConversionPending = {
      attempt,
      oldKeys,
      newKeys: [
        ...new Set([
          ...(earlier?.attempt === attempt ? earlier.newKeys : []),
          ...rawKeys.map((raw) => buildMediaObjectKey(placementId, raw)),
        ]),
      ],
      coverKeys: earlier?.attempt === attempt ? earlier.coverKeys : undefined,
      coverStoredAt: earlier?.attempt === attempt ? earlier.coverStoredAt : undefined,
      albumId: null,
      publishedAt: null,
    };
    if (earlier && earlier.attempt !== attempt) await remove([...earlier.newKeys, ...(earlier.coverKeys ?? [])]);
    memory.pending[fileId] = entry;
    await remember();

    const store = async (idx: number, plain: Uint8Array) => {
      await args.whenFree();
      args.signal?.throwIfAborted();
      const sealed = await args.seal(plain);
      // The library key's own seal, opened again: a piece no app could read is never stored.
      if (!sameValue(await args.open(sealed), plain)) throw new Error(`piece ${idx} does not open to what was sealed`);
      const key = await args.upload(rawKeys[idx]!, sealed, {
        placementId,
        declaredBytes: shares[idx]!,
      });
      if (!entry.newKeys.includes(key)) {
        entry.newKeys.push(key);
        await remember();
      }
      return key;
    };
    const chunks: TrackFileChunkRow[] = [];
    let offset = 0;
    for (const [idx, piece] of pieces.entries()) {
      chunks.push({
        idx,
        objectKey: await store(idx, piece),
        plainOffset: offset,
        plainSize: piece.length,
      });
      offset += piece.length;
    }
    const tagsObjectKey = tags ? await store(pieces.length, tags) : null;

    const meta = () => ({
      id: args.newId(),
      createdAt: new Date(args.now()).toISOString(),
    });
    const ops: ParrotLibraryOp[] = [
      createParrotOp(
        "track_file.upsert",
        {
          file: {
            ...file,
            sizeBytes: cut.header.length + cut.payload.length,
            headerBytes: cut.header.length,
            sourceSizeBytes: original.length,
            tagsObjectKey,
          },
          chunks,
        },
        meta()
      ),
    ];
    if (coverWanted && args.storeCover && album && picture) {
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
        await args.whenFree();
        args.signal?.throwIfAborted();
        // A failed store fails the file (a later pass tries again with the same pieces) rather than publish it without
        // its album's only cover; null is a picture no copies can be made of, which no app could show either.
        cover = await args.storeCover(picture).catch((error) => {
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
    let published = true;
    await args
      .publish((library) => rebaseParrotOriginalConversionOps(library, ops, { [fileId]: oldKeys }))
      .catch((error) => {
        published = false;
        log(`${fileId}: publishing failed: ${errorText(error)}`);
      });
    const outcome = await settle(fileId, published);
    if (outcome === "published") {
      report.converted += 1;
      log(
        `${fileId}: stored split: header ${cut.header.length} bytes, sound ${cut.payload.length} bytes in ${pieces.length - (cut.header.length > 0 ? 1 : 0)} piece(s), ` +
          `tags ${tags?.length ?? 0} bytes, ${cut.picturesDropped} picture(s) left out${entry.albumId ? " (one offered as the album's cover)" : ""}, from ${original.length} bytes`
      );
    } else if (outcome === "whole" && published) {
      // Published, but the plan was empty: the library changed between the reads. The next pass tries again.
      await remove([...entry.newKeys, ...(entry.coverKeys ?? [])]);
      delete memory.pending[fileId];
      await remember();
      report.failed += 1;
    } else if (!published) report.failed += 1;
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

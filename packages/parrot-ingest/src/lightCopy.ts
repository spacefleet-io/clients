// PAR-FMT-02: every song is stored as its original plus one light copy (Opus 64 kbps in Ogg), encrypted and chunked
// exactly like the original. The import adds it right after the original; `backfillParrotLightCopies` adds it to
// songs imported before light copies existed. The encoding itself is the app's (`ParrotLightCopyMaker`): the desktop
// makes it in its hidden encoder window, with Chromium's Opus encoder.
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { PARROT_LIGHT_COPY, type ParrotCopyTags, type ParrotChunkLoader } from "@space/parrot-core";
import type { ParrotLibraryOp, TrackFileChunkRow } from "@space/parrot-library-db-definition";
import { PARROT_AUDIO_FORMATS } from "./audioFormats";
import { sha256Hex } from "./hash";
import { applyParrotOps, getParrotFile, hasParrotFile, type ParrotLibraryDb } from "./library";
import { fetchParrotLibraryState, type ParrotSnapshotTransport } from "./publish";
import { readParrotTrackInfo } from "./readTrack";
import type { ParrotTrackInfo } from "./trackInfo";
import { buildParrotLightCopyOp, parrotCopyTagsOf, parrotLightFileId } from "./trackOps";

/**
 * Makes the light copy (Ogg Opus bytes) of one original, reading it through `read` (bytes `start..end` inclusive) a
 * piece at a time; rejects when the original cannot be decoded.
 */
export type ParrotLightCopyMaker = (input: {
  size: number;
  read: (start: number, end: number) => Promise<Uint8Array>;
  container: string;
  codec: string;
  durationMs: number | null;
  tags: ParrotCopyTags;
}) => Promise<Uint8Array>;

/** Seals and uploads one file as chunks (the importer's `uploadParrotFile`, bound to the account). */
export type ParrotFileUploader = (input: { fileId: string; fileHash: string; bytes: Uint8Array }) => Promise<TrackFileChunkRow[]>;

/** Whether the song already has a light copy. */
export const hasParrotLightCopy = (db: ParrotLibraryDb, trackId: string): boolean =>
  db.prepare("SELECT 1 AS found FROM track_files WHERE track_id = ? AND light_copy = 1").get(trackId) !== undefined;

/**
 * Why a song waits for a computer that makes light copies of long songs, or null when this one makes its copy now.
 * Songs up to PARROT_LIGHT_COPY.autoMaxDurationMs get theirs on every computer; longer ones only where the shared
 * hardware rule calls the computer strong (`longSongs`, `@space/shared/transcodeHardware`). A song whose length is
 * not known counts as short.
 */
export const parrotLightCopyWait = (input: { durationMs: number | null; longSongs: boolean }): string | null => {
  if (input.longSongs || input.durationMs === null || input.durationMs <= PARROT_LIGHT_COPY.autoMaxDurationMs) return null;
  return (
    `it lasts ${Math.round(input.durationMs / 60_000)} minutes, and this computer makes light copies automatically only up to ` +
    `${PARROT_LIGHT_COPY.autoMaxDurationMs / 60_000} (not enough cores and memory for longer ones)`
  );
};

/** The original a light copy is made from: its size, and a reader of bytes `start..end` (inclusive) that returns copies. */
export type ParrotLightCopyOriginal = { size: number; read: (start: number, end: number) => Promise<Uint8Array> };

/** Reads an original held in memory (each read its own copy, so only the bytes asked for cross to the encoder). */
export const parrotOriginalInMemory = (bytes: Uint8Array): ParrotLightCopyOriginal => ({
  size: bytes.length,
  read: async (start, end) => bytes.slice(start, end + 1),
});

/**
 * The file id the light copy of `originalFileId` gets when the song needs one made here; null when the song already
 * has one, or when it waits for a computer that makes light copies of long songs (`parrotLightCopyWait`, logged).
 */
export const parrotLightCopyToMake = (input: {
  db: ParrotLibraryDb;
  trackId: string;
  originalFileId: string;
  durationMs: number | null;
  longSongs: boolean;
  log: (message: string) => void;
}): string | null => {
  const fileId = parrotLightFileId(input.originalFileId);
  if (hasParrotLightCopy(input.db, input.trackId) || hasParrotFile(input.db, fileId)) return null;
  const wait = parrotLightCopyWait({ durationMs: input.durationMs, longSongs: input.longSongs });
  if (wait) {
    input.log(`[parrot-light-copy] ${input.trackId}: no light copy here, ${wait}`);
    return null;
  }
  return fileId;
};

/** The line each light copy made leaves in the log (from what to what, and how long it took). */
export const parrotLightCopyMadeLine = (input: { trackId: string; fileId: string; originalBytes: number; codec: string; copyBytes: number; ms: number }): string =>
  `[parrot-light-copy] ${input.trackId}: ${input.originalBytes} bytes of ${input.codec} -> ${input.copyBytes} bytes of Opus ` +
  `${PARROT_LIGHT_COPY.bitrateKbps} kbps as ${input.fileId} in ${input.ms} ms`;

/**
 * Makes, uploads and records the light copy of one original; returns its op (already applied to `db`). Null when the
 * song already has one, or when it waits for a computer that makes light copies of long songs (`parrotLightCopyWait`).
 */
export const addParrotLightCopy = async (input: {
  db: ParrotLibraryDb;
  trackId: string;
  originalFileId: string;
  original: ParrotLightCopyOriginal;
  info: ParrotTrackInfo;
  /** The tags the copy carries; the original's (`info`) when absent. */
  tags?: ParrotCopyTags;
  /** Whether this computer makes light copies of songs over 90 minutes (the shared hardware rule). */
  longSongs: boolean;
  make: ParrotLightCopyMaker;
  upload: ParrotFileUploader;
  log: (message: string) => void;
  now?: () => number;
}): Promise<ParrotLibraryOp | null> => {
  const fileId = parrotLightCopyToMake({ ...input, durationMs: input.info.durationMs });
  if (!fileId) return null;
  const started = Date.now();
  const bytes = await input.make({
    size: input.original.size,
    read: input.original.read,
    container: input.info.format.container,
    codec: input.info.format.codec,
    durationMs: input.info.durationMs,
    tags: input.tags ?? parrotCopyTagsOf(input.info),
  });
  const chunks = await input.upload({ fileId, fileHash: sha256Hex(bytes), bytes });
  const op = buildParrotLightCopyOp({ trackId: input.trackId, fileId, sizeBytes: bytes.length, chunks, now: input.now?.() ?? Date.now() });
  applyParrotOps(input.db, [op]);
  input.log(
    parrotLightCopyMadeLine({ trackId: input.trackId, fileId, originalBytes: input.original.size, codec: input.info.format.codec, copyBytes: bytes.length, ms: Date.now() - started })
  );
  return op;
};

/**
 * Songs with an original but no light copy, each with its best original (lossless first, then bitrate, oldest) and
 * its length.
 */
export const listParrotSongsWithoutLightCopy = (db: ParrotLibraryDb): Array<{ trackId: string; fileId: string; durationMs: number | null }> =>
  db
    .prepare(
      `SELECT t.id AS trackId,
              (SELECT f.id FROM track_files f WHERE f.track_id = t.id AND f.light_copy = 0
                ORDER BY f.lossless DESC, COALESCE(f.bitrate_kbps, 0) DESC, f.created_at LIMIT 1) AS fileId,
              t.duration_ms AS durationMs
         FROM tracks t
        WHERE EXISTS (SELECT 1 FROM track_files f WHERE f.track_id = t.id AND f.light_copy = 0)
          AND NOT EXISTS (SELECT 1 FROM track_files f WHERE f.track_id = t.id AND f.light_copy = 1)
        ORDER BY t.id`
    )
    .all() as Array<{ trackId: string; fileId: string; durationMs: number | null }>;

type ParrotLibraryCopyRow = Omit<ParrotCopyTags, "lyrics"> & { lyricsPlain: string | null; lyricsSynced: string | null };

/**
 * The names, numbers and lyrics the library holds for a song (PAR-META-04): a stored original keeps no tags since
 * 2026-11-21 (PAR-FMT-01), so a light copy made from it later takes the library's. Null for a song not in the library.
 */
const parrotLibraryCopyTags = (db: ParrotLibraryDb, trackId: string): ParrotCopyTags | null => {
  const row = db
    .prepare(
      `SELECT t.title, ar.name AS artist, al.title AS album, aa.name AS albumArtist, t.number, t.disc,
              CASE WHEN t.year_edited THEN t.year ELSE COALESCE(t.year, al.year) END AS year,
              CASE WHEN t.genre_edited THEN t.genre ELSE COALESCE(t.genre, al.genre) END AS genre,
              l.plain AS lyricsPlain, l.synced AS lyricsSynced
         FROM tracks t
         JOIN albums al ON al.id = t.album_id
         JOIN artists ar ON ar.id = t.artist_id
         JOIN artists aa ON aa.id = al.album_artist_id
         LEFT JOIN lyrics l ON l.track_id = t.id
        WHERE t.id = ?`
    )
    .get(trackId) as ParrotLibraryCopyRow | undefined;
  if (!row) return null;
  const { lyricsPlain, lyricsSynced, ...names } = row;
  return { ...names, lyrics: lyricsPlain || lyricsSynced ? { plain: lyricsPlain, synced: lyricsSynced } : null };
};

/** The extension the original's temporary copy gets, so the tag reader takes it (PAR-UP-01's formats). */
const parrotTempExtension = (file: { mime: string; codec?: string | null }): string => {
  const formats = Object.entries(PARROT_AUDIO_FORMATS);
  const match = formats.find(([, format]) => format.mime === file.mime && format.codec === file.codec) ?? formats.find(([, format]) => format.mime === file.mime);
  if (!match) throw new Error(`no audio format Parrot imports has the mime type ${file.mime}`);
  return match[0];
};

/** `skipped`: songs over 90 minutes on a computer that does not make light copies of long songs (`parrotLightCopyWait`); they wait for one that does. */
export type ParrotLightCopyBackfillResult = {
  made: number;
  failed: number;
  skipped: number;
  left: number;
  /** Copies made whose save did not go through; the next run makes them again. */
  unpublished: number;
};

/** Reads bytes `start..end` (inclusive) of an open file. */
export const parrotOriginalOnDisk = (handle: fs.FileHandle, size: number): ParrotLightCopyOriginal => ({
  size,
  read: async (start, end) => {
    const bytes = new Uint8Array(end + 1 - start);
    let done = 0;
    while (done < bytes.length) {
      const { bytesRead } = await handle.read(bytes, done, bytes.length - done, start + done);
      if (!bytesRead) throw new Error(`the original ends at ${start + done}, before byte ${end}`);
      done += bytesRead;
    }
    return bytes;
  },
});

/**
 * Gives every song of the library that has none its light copy (PAR-FMT-02 for songs imported before light copies):
 * downloads and decrypts the original chunk by chunk into a temporary file (never whole in memory), reads its format,
 * makes the copy from that file with the song's names and lyrics from the library (a split original keeps no tags,
 * PAR-FMT-01) and uploads it, and hands the copies to `publish` every `publishEvery` of them. One song at a
 * time; a song that fails is left for the next run and does not stop the others. A song over 90 minutes on a computer
 * that does not make long copies (`longSongs` false) is skipped before anything of it is downloaded.
 */
export const backfillParrotLightCopies = async (options: {
  token: string;
  libraryKeyBase64: string;
  transport: ParrotSnapshotTransport;
  load: ParrotChunkLoader;
  make: ParrotLightCopyMaker;
  upload: ParrotFileUploader;
  /** Whether this computer makes light copies of songs over 90 minutes (the shared hardware rule). */
  longSongs: boolean;
  /**
   * Saves what `rebase` plans on the library being saved (again on a replay); false when it could not. The app runs it
   * in its one queue of library saves: a save of its own would race the window's and lose to them (`version_conflict`).
   */
  publish: (rebase: (latest: ParrotLibraryDb) => ParrotLibraryOp[]) => Promise<boolean>;
  /** Reads the original's format and length from a temporary copy of it (tests swap it). */
  readInfo?: (file: string) => Promise<ParrotTrackInfo>;
  publishEvery?: number;
  log?: (message: string) => void;
  signal?: AbortSignal;
}): Promise<ParrotLightCopyBackfillResult> => {
  const log = options.log ?? (() => {});
  const readInfo = options.readInfo ?? ((file: string) => readParrotTrackInfo(file));
  const publishEvery = Math.max(1, options.publishEvery ?? 5);
  const state = await fetchParrotLibraryState({ transport: options.transport, token: options.token, libraryKeyBase64: options.libraryKeyBase64, log });
  const result: ParrotLightCopyBackfillResult = { made: 0, failed: 0, skipped: 0, left: 0, unpublished: 0 };
  let unpublished: ParrotLibraryOp[] = [];
  /** Copies not saved stay in `unpublished` and go out with the next publish. */
  const publish = async () => {
    if (!unpublished.length) return;
    const batch = unpublished;
    // The library moved on since this run read it: only the copies it still lacks, of songs it still has.
    const saved = await options.publish((latest) => {
      const song = latest.prepare("SELECT 1 FROM tracks WHERE id = ?");
      return batch.filter((op) => op.type !== "track_file.upsert" || (!!song.get(op.payload.file.trackId) && !hasParrotFile(latest, op.payload.file.id)));
    });
    if (saved) unpublished = [];
    else log(`[parrot-light-copy] backfill: ${batch.length} light copies not saved in the library yet`);
  };
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "parrot-light-copy-"));
  try {
    const songs = listParrotSongsWithoutLightCopy(state.db);
    result.left = songs.length;
    log(`[parrot-light-copy] backfill: ${songs.length} songs without a light copy`);
    for (const song of songs) {
      options.signal?.throwIfAborted();
      const file = getParrotFile(state.db, song.fileId);
      if (!file) continue;
      const wait = parrotLightCopyWait({ durationMs: song.durationMs, longSongs: options.longSongs });
      if (wait) {
        result.skipped += 1;
        result.left -= 1;
        log(`[parrot-light-copy] backfill: no light copy here for ${song.trackId}, ${wait}`);
        continue;
      }
      const temp = path.join(dir, `${song.fileId}${parrotTempExtension(file)}`);
      try {
        const writer = await fs.open(temp, "w");
        try {
          for (const chunk of file.chunks) {
            const plain = await options.load(chunk);
            await writer.write(plain, 0, plain.length, chunk.plainOffset);
          }
        } finally {
          await writer.close();
        }
        const info = await readInfo(temp);
        const reader = await fs.open(temp, "r");
        const op = await addParrotLightCopy({
          db: state.db,
          trackId: song.trackId,
          originalFileId: song.fileId,
          original: parrotOriginalOnDisk(reader, file.sizeBytes),
          info,
          tags: parrotLibraryCopyTags(state.db, song.trackId) ?? undefined,
          longSongs: options.longSongs,
          make: options.make,
          upload: options.upload,
          log,
        }).finally(() => reader.close());
        if (op) {
          unpublished.push(op);
          result.made += 1;
        }
        result.left -= 1;
      } catch (error) {
        if (options.signal?.aborted) throw error;
        result.failed += 1;
        log(`[parrot-light-copy] backfill could not make the light copy of ${song.trackId}: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        await fs.rm(temp, { force: true });
      }
      if (unpublished.length >= publishEvery) await publish();
    }
    await publish();
    result.unpublished = unpublished.length;
    log(`[parrot-light-copy] backfill done: ${result.made} made, ${result.failed} failed, ${result.skipped} skipped, ${result.unpublished} not saved`);
    return result;
  } catch (error) {
    // Stopped (a quit): the copies already uploaded are still recorded.
    await publish().catch((publishError) => log(`[parrot-light-copy] backfill could not publish: ${publishError instanceof Error ? publishError.message : String(publishError)}`));
    throw error;
  } finally {
    state.db.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
};

import { promises as fs } from "node:fs";
import path from "node:path";
import { audiobookHash, describeAudio, joinAudioParts, NotAnAudiobookError, partFailure, readAudioCover, type AudioFormat, type DescribedAudio } from "@space/dodo-core/audio";
import { dodoBookIds, FILE_LANGUAGE_SQL, type FileLanguageRow, languageFixOps, newBookOps } from "@space/dodo-core/bookOps";
import { type BookInfo, LockedBookError, withMissingFrom } from "@space/dodo-core/bookInfo";
import { withFileName } from "@space/dodo-core/comicName";
import { withinCaps } from "@space/dodo-core/cover";
import { describeBook, type DescribedBook } from "@space/dodo-core/describe";
import { readOpf } from "@space/dodo-core/epub";
import { isPdf, PDF_HEAD_BYTES } from "@space/dodo-core/pdf";
import { isRar } from "@space/dodo-core/rar";
import { createVersionMatcher, VERSION_CANDIDATES_SQL, type VersionCandidateRow, versionBookOf, withVersionJoin } from "@space/dodo-core/versions";
import { BOOK_FILE_CHUNK_SIZE_BYTES, type BookAudio, type BookChapter, type BookFileChunk, type BookFormat, type BookKind, type ComicPageList, type DodoLibraryOp } from "@space/dodo-library-db-definition";
import { openStorageUploadSession, uploadStorageObjectViaTunnel } from "@space/library-db-runtime/api";
import { fetchLibrarySnapshot, publishLibrarySnapshot } from "@space/library-db-runtime/snapshotTransport";
import type { FileSource } from "@space/library-import/audioFile";
import { createChunkSlots, type PlaybackGate } from "@space/library-import/chunkSlots";
import { createConnectionHold } from "@space/library-import/connection";
import { coverDecodable, makeCoverCopies, uploadCover } from "@space/library-import/covers";
import { createImportCount, type ImportOutcome, type ImportProgress, type ImportResult } from "@space/library-import/importCount";
import { createLibraryWriter } from "@space/library-import/libraryWriter";
import { uploadSealedFile, type LaterPiece, type SealedUploadTransport } from "@space/library-import/sealedFileUpload";
import { COVER_LARGE_WIDTH, COVER_MAX_BYTES } from "@space/shared/coverPicture";
import { storedFileNames } from "@space/shared/storedNames";
import { fileSource, hashFile, type PickedAudiobook } from "./audiobooks";
import { applyDodoOps, type DodoLibraryDb } from "./library";
import { DODO_APP_ID, fetchDodoLibraryState, publishDodoEdits, type DodoSnapshotTransport } from "./publish";

/** The server calls an import makes; tests swap them for in-memory fakes. */
export type DodoImportTransport = DodoSnapshotTransport & SealedUploadTransport;

/** The real server. */
export const dodoServerTransport: DodoImportTransport = {
  upload: uploadStorageObjectViaTunnel,
  openUploadSession: openStorageUploadSession,
  fetchSnapshot: fetchLibrarySnapshot,
  publishSnapshot: publishLibrarySnapshot,
};

/**
 * What a PDF or a CBR holds, with its cover as a JPEG at most `coverWidth` wide, as the reader's page for it finds them;
 * rejects with a `LockedBookError` for one that asks for a password.
 */
export type DescribeInPage = (source: FileSource, page: "pdf" | "book", coverWidth: number) => Promise<Omit<DescribedBook, "readCover"> & { cover: Uint8Array | null }>;

/** A picture as a JPEG at most `coverWidth` wide; null for one that cannot be drawn. */
export type DrawCover = (picture: Uint8Array, coverWidth: number) => Promise<Uint8Array | null>;

export type DodoImportOptions = {
  token: string;
  userId: string;
  libraryKeyBase64: string;
  clientType: string;
  transport?: DodoImportTransport;
  /** The file is untrusted: the app reads it away from its own code (DODO-FMT-06, DODO-FMT-11). */
  describeInPage: DescribeInPage;
  /** For the kinds of picture this process does not decode, WebP and GIF; read away from the app's own code too. */
  drawCover: DrawCover;
  /** The audiobooks among the picked files: `files` names each by its first one. A file without an entry is a book of its own. */
  audiobooks?: readonly PickedAudiobook[];
  /** The picked files' sizes (an audiobook's whole size), in their order, when the pick knows them. */
  sizes?: readonly number[];
  onProgress?: (progress: ImportProgress) => void;
  log?: (message: string) => void;
  signal?: AbortSignal;
  /** Holds uploads back while something plays or streams on this computer. */
  uploadGate?: PlaybackGate;
  /** Runs each publish in the app's own save queue. */
  saveTurn?: (save: () => Promise<void>) => Promise<void>;
  /** The wait between two tries while the connection is lost; tests skip it. */
  retryWait?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** A publish went out: `db` is the import's own and changes after this returns. */
  onPublished?: (published: { version: number; db: DodoLibraryDb }) => void | Promise<void>;
};

/** What the first look at a picked file found; kept with its job, so it is plain data. */
export type DodoBookProbe = {
  size: number;
  fileHash: string;
  format: BookFormat;
  /** Absent in a job kept by an app that knew only books. */
  kind?: BookKind;
  info: BookInfo;
  /** What a recording adds; null for a book to read. */
  audio: BookAudio | null;
  /** Where the chapters of a book to read start; null for a recording. */
  chapters: BookChapter[] | null;
  /** Where the pages of a comic are, for a file that says so nowhere in one place. */
  pageList: ComicPageList | null;
  /** The library had this very file already. */
  existing: boolean;
};

export type DodoStoredBook = { chunks: BookFileChunk[]; cover: { objectKey: string; thumbObjectKey: string | null } | null };

/** One import of picked files into the account's Dodo library, and the steps each file's job runs (`importJobs.ts`). */
export type DodoImportSession = {
  files: readonly string[];
  /** Reads the account's latest library; every step works on it. */
  open: () => Promise<void>;
  /** A job of this import, live until `jobEnded`. */
  track: (jobId: string) => void;
  jobEnded: (jobId: string) => void;
  fileEnded: (file: string, outcome: ImportOutcome) => void;
  fileRetried: (file: string) => void;
  probe: (file: string) => Promise<DodoBookProbe>;
  /** The file is still there as probed. */
  extract: (file: string, probe: DodoBookProbe) => Promise<void>;
  /** Stores the file's pieces and its cover; null for a file the library has. */
  upload: (file: string, probe: DodoBookProbe, signal: AbortSignal, onProgress: (fraction: number) => void) => Promise<DodoStoredBook | null>;
  /** Adds the book and waits until it is published. */
  commit: (jobId: string, file: string, probe: DodoBookProbe, stored: DodoStoredBook | null) => Promise<"imported" | "skipped">;
  /** Every job ended: the last publish. Closes the library. */
  finish: (signal?: AbortSignal) => Promise<ImportResult>;
  close: () => void;
};

const hasRow = (db: DodoLibraryDb, table: "books" | "book_files" | "series", id: string): boolean =>
  db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(id) !== undefined;

const MAX_DESCRIPTION_BYTES = 1024 * 1024;
/** What Calibre wrote beside a book it keeps, one folder for each; null without it, or when it cannot be read. */
const descriptionBeside = async (file: string): Promise<BookInfo | null> => {
  try {
    const source = await fileSource(path.join(path.dirname(file), "metadata.opf"));
    return source.size <= MAX_DESCRIPTION_BYTES ? readOpf(await source.read(0, source.size)) : null;
  } catch {
    return null;
  }
};

/** The cover Calibre keeps in a book's folder. Without Calibre's description there, a picture could belong to any file. */
const coverBeside = async (file: string): Promise<string | null> => {
  const [description, cover] = ["metadata.opf", "cover.jpg"].map((name) => path.join(path.dirname(file), name));
  const both = await Promise.all([fs.access(description!), fs.access(cover!)]).catch(() => null);
  return both && cover!;
};

/** What the file is comes from its content, never from its name. */
const readBook = async (file: string, describeInPage: DescribeInPage): Promise<DescribedBook> => {
  const source = await fileSource(file);
  const head = await source.read(0, PDF_HEAD_BYTES);
  const inPage = async (page: "pdf" | "book", name: string): Promise<DescribedBook> => {
    const { cover, ...book } = await describeInPage(source, page, COVER_LARGE_WIDTH).catch((error: unknown) => {
      if (error instanceof LockedBookError) throw error;
      throw new Error(`unreadable ${name}: ${error instanceof Error ? error.message : String(error)}`);
    });
    return { ...book, readCover: async () => cover };
  };
  const book = isRar(head) ? await inPage("book", "CBR") : isPdf(head) ? await inPage("pdf", "PDF") : await describeBook(source);
  const beside = book.info.title && book.info.authors.length > 0 ? null : await descriptionBeside(file);
  const info = beside ? withMissingFrom(book.info, beside) : book.info;
  return { ...book, info: book.format === "cbz" || book.format === "cbr" ? withFileName(info, path.basename(file)) : info };
};

export const createDodoImportSession = (files: readonly string[], options: DodoImportOptions): DodoImportSession => {
  const { token, libraryKeyBase64, clientType, describeInPage, drawCover, transport = dodoServerTransport, log = () => {} } = options;
  const libraryKey = Buffer.from(libraryKeyBase64, "base64");
  if (libraryKey.length !== 32) throw new Error("the library key must be 32 bytes of base64");
  const slots = createChunkSlots(options.uploadGate, log);
  const count = createImportCount(files, options);
  const { result, report } = count;
  const hold = createConnectionHold({
    log: (message) => log(`[dodo-import] ${message}`),
    onChange: (waiting) => report({ waiting }),
    signal: options.signal,
    wait: options.retryWait,
  });
  const publishOptions = { transport, token, libraryKeyBase64, log };
  const audiobooks = new Map(options.audiobooks?.map((book) => [book.files[0], book]));
  const pickOf = (file: string): PickedAudiobook => audiobooks.get(file) ?? { files: [file], folder: null, picture: null, sources: [file] };
  const jobs = new Set<string>();
  let lastPublish = false;

  const writer = createLibraryWriter<DodoLibraryDb, DodoLibraryOp>({
    log: (message) => log(`[dodo-import] ${message}`),
    applyOps: applyDodoOps,
    save: async (state, replay) => {
      // A book another device added meanwhile keeps its row there: the user may already have changed it.
      const missingIn = (latest: DodoLibraryDb) => (op: DodoLibraryOp) => {
        if (op.type === "book.upsert") return !hasRow(latest, "books", op.payload.id);
        if (op.type === "series.upsert") return !hasRow(latest, "series", op.payload.id);
        // Both are there already: the user may have separated them.
        if (op.type === "book.join") return !hasRow(latest, "books", op.payload.id) || !hasRow(latest, "books", op.payload.to);
        return true;
      };
      const version = await publishDodoEdits(state, (latest) => replay(latest).filter(missingIn(latest)), publishOptions);
      result.snapshotVersion = version;
      return version;
    },
    othersBusy: (waiting) => [...jobs].some((jobId) => !waiting.has(jobId)),
    saveTurn: options.saveTurn,
    whenConnected: hold.run,
    signal: options.signal,
    onPublished: options.onPublished,
    onLastPublish: () => {
      lastPublish = true;
      report({ phase: "publishing" });
    },
    onPublishEnd: () => report({ phase: lastPublish ? "publishing" : "uploading", published: count.progress().published + 1 }),
  });

  /** The first of these pictures that can be shown, stored in its two sizes; null for a book without one. */
  const storeCover = async (file: string, pictures: ReadonlyArray<() => Promise<Uint8Array | null>>, signal: AbortSignal): Promise<DodoStoredBook["cover"]> => {
    for (const read of pictures) {
      const copies = await read()
        .then((picture) => (picture && !coverDecodable(picture) ? drawCover(withinCaps(picture)!, COVER_LARGE_WIDTH) : picture))
        // The picture comes from an untrusted file: checked against the size caps and always encoded again.
        .then((picture) => picture && makeCoverCopies(picture, log, { reencode: true }))
        .catch((error: unknown) => {
          log(`[dodo-import] ${path.basename(file)} goes in without this cover: ${error instanceof Error ? error.message : String(error)}`);
          return null;
        });
      if (!copies) continue;
      const store = (picture: Uint8Array) =>
        hold.run(() => uploadCover({ token, libraryKeyBase64, bytes: picture, clientType, appId: DODO_APP_ID, upload: transport.upload }), signal);
      return { objectKey: await store(copies.large), thumbObjectKey: copies.thumb ? await store(copies.thumb) : null };
    }
    return null;
  };

  const changedOnDisk = (file: string) => new Error(`${path.basename(file)} changed on disk during the import`);

  /** `work` on each file of a book in turn. An error names its file, when there are several. */
  const eachPart = async <T>(parts: readonly string[], work: (part: string, index: number) => Promise<T>): Promise<T[]> => {
    const done: T[] = [];
    for (const [index, part] of parts.entries()) {
      try {
        done.push(await work(part, index));
      } catch (error) {
        throw parts.length > 1 ? partFailure(part, error) : error;
      }
    }
    return done;
  };

  /** The recording picked as `file`, or null for a file that is none. A locked or broken part fails before any is read whole. */
  const probeAudio = async (file: string): Promise<Omit<DodoBookProbe, "existing"> | null> => {
    const { files: picked, folder } = pickOf(file);
    const described = await eachPart(picked, async (part) => {
      const audio = await describeAudio(await fileSource(part), path.basename(part));
      if (!audio && picked.length > 1) throw new NotAnAudiobookError("it is no sound file");
      return audio;
    });
    const parts = described.filter((audio): audio is DescribedAudio => audio !== null);
    if (!parts.length) return null;
    const { format, info, ...audio } = joinAudioParts(parts, folder);
    const size = parts.reduce((total, { sizeBytes }) => total + sizeBytes, 0);
    count.sizeKnown(file, size);
    return { size, fileHash: audiobookHash(await eachPart(picked, (part) => hashFile(part))), format, kind: "book", info, audio, chapters: null, pageList: null };
  };

  /** Stores the pieces of the book picked as `file`. */
  const storePieces = (file: string, probe: DodoBookProbe, pieces: readonly LaterPiece[], signal: AbortSignal, onProgress: (fraction: number) => void) => {
    log(`[dodo-import] uploading ${path.basename(file)} (${probe.size} bytes) as ${dodoBookIds(probe.fileHash).fileId}`);
    const names = storedFileNames({ libraryKey, appId: DODO_APP_ID, fileHash: probe.fileHash });
    count.sendingStarted(file);
    return uploadSealedFile({
      token,
      appId: DODO_APP_ID,
      placementId: names.placementId,
      libraryKey,
      pieces,
      chunkKey: (idx) => names.piece("whole", idx),
      clientType,
      upload: transport.upload,
      openUploadSession: transport.openUploadSession,
      onChunk: (declaredBytes) => onProgress(count.sent(file, declaredBytes, probe.size)),
      signal,
      slots,
      hold,
    });
  };

  /** A book is never held whole. An audiobook is stored as its files end to end, each starting a piece of its own. */
  const storeBook = async (file: string, probe: DodoBookProbe, signal: AbortSignal, onProgress: (fraction: number) => void): Promise<DodoStoredBook> => {
    const { files: picked, picture: folderPicture } = pickOf(file);
    const before = await Promise.all(picked.map((part) => fs.stat(part)));
    if (audiobookHash(await eachPart(picked, (part) => hashFile(part, signal))) !== probe.fileHash) throw changedOnDisk(file);
    const pieces = await eachPart(picked, async (part) => {
      const source = await fileSource(part);
      return Array.from({ length: Math.ceil(source.size / BOOK_FILE_CHUNK_SIZE_BYTES) }, (_, idx): LaterPiece => {
        const offset = idx * BOOK_FILE_CHUNK_SIZE_BYTES;
        const length = Math.min(BOOK_FILE_CHUNK_SIZE_BYTES, source.size - offset);
        return { length, read: () => source.read(offset, length) };
      });
    });
    const chunks = await storePieces(file, probe, pieces.flat(), signal, onProgress);
    // Its pieces were read as they left: the file must still be the one hashed above.
    await eachPart(picked, async (part, index) => {
      const { size, mtimeMs } = await fs.stat(part);
      if (size !== before[index]!.size || mtimeMs !== before[index]!.mtimeMs) throw changedOnDisk(part);
    });
    const covers = probe.audio
      ? picked.map((part) => async () => readAudioCover(await fileSource(part), probe.format as AudioFormat))
      : [async () => (await readBook(file, describeInPage)).readCover()];
    const picture = probe.audio ? folderPicture : await coverBeside(file);
    const beside = async (image: string) => {
      const { size } = await fs.stat(image);
      if (size > COVER_MAX_BYTES) throw new Error(`picture too large (${size} bytes)`);
      return fs.readFile(image);
    };
    return { chunks, cover: await storeCover(file, picture ? [...covers, () => beside(picture)] : covers, signal) };
  };

  return {
    files,
    async open() {
      if (!writer.isOpen()) writer.open(await hold.run(() => fetchDodoLibraryState(publishOptions)));
    },
    track: (jobId) => void jobs.add(jobId),
    jobEnded(jobId) {
      jobs.delete(jobId);
      writer.schedule();
    },
    fileEnded(file, outcome) {
      count.ended(file, outcome);
      if (typeof outcome === "object") log(`[dodo-import] ${path.basename(file)} failed: ${outcome.error}`);
    },
    fileRetried: (file) => void count.retried(file),
    async probe(file) {
      report({ currentFile: file });
      const isThere = (fileHash: string) => hasRow(writer.db(), "book_files", dodoBookIds(fileHash).fileId);
      const recording = await probeAudio(file);
      if (recording) return { ...recording, existing: isThere(recording.fileHash) };
      const { size } = await fs.stat(file);
      count.sizeKnown(file, size);
      const { format, kind, info, chapters, pageList } = await readBook(file, describeInPage);
      const fileHash = await hashFile(file);
      return { size, fileHash, format, kind, info, audio: null, chapters, pageList, existing: isThere(fileHash) };
    },
    async extract(file, probe) {
      await eachPart(pickOf(file).files, async (part, index) => {
        const { size } = await fs.stat(part);
        if (size !== (probe.audio?.parts[index]!.sizeBytes ?? probe.size)) throw changedOnDisk(part);
      });
    },
    async upload(file, probe, signal, onProgress) {
      return probe.existing ? null : storeBook(file, probe, signal, onProgress);
    },
    async commit(jobId, file, probe, stored) {
      const { fileId } = dodoBookIds(probe.fileHash);
      const { files: picked, folder } = pickOf(file);
      let isNew = false;
      await writer.apply((library) => {
        // It may be here since it was read: the same file picked twice under two names.
        if (hasRow(library, "book_files", fileId)) return languageFixOps(library.prepare(FILE_LANGUAGE_SQL).get(fileId) as FileLanguageRow | undefined, probe.info.language);
        if (!stored) return [];
        isNew = true;
        const newBook = newBookOps({
          info: probe.info,
          kind: probe.kind ?? "book",
          file: { name: picked.length > 1 && folder ? folder : path.basename(file), format: probe.format, sizeBytes: probe.size, sha256: probe.fileHash, chapters: probe.chapters, pageList: probe.pageList, chunks: stored.chunks },
          audio: probe.audio,
          cover: stored.cover,
          now: Date.now(),
          hasSeries: (seriesId) => hasRow(library, "series", seriesId),
        });
        const candidates = library.prepare(VERSION_CANDIDATES_SQL).all() as VersionCandidateRow[];
        return withVersionJoin(newBook, createVersionMatcher(candidates.map(versionBookOf)));
      });
      if (!isNew) log(`[dodo-import] already in the library: ${path.basename(file)} (${fileId})`);
      // A book already there may be one this import added and has not published yet: its twin, or this job's last try.
      await writer.published(jobId);
      return isNew ? "imported" : "skipped";
    },
    async finish(signal) {
      try {
        signal?.throwIfAborted();
        await writer.publishLast();
        report({ phase: "done", currentFile: null });
        return result;
      } finally {
        writer.close();
      }
    },
    close: writer.close,
  };
};

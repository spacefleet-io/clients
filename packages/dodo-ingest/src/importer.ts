import crypto from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { dodoBookIds, dodoChunkKey, newBookOps } from "@space/dodo-core/bookOps";
import { LockedBookError, type BookInfo } from "@space/dodo-core/bookInfo";
import { describeBook, type DescribedBook } from "@space/dodo-core/describe";
import { isPdf } from "@space/dodo-core/pdf";
import type { ReaderFormat } from "@space/dodo-core/reading";
import { BOOK_FILE_CHUNK_SIZE_BYTES, type BookFileChunk, type DodoLibraryOp } from "@space/dodo-library-db-definition";
import { openStorageUploadSession, uploadStorageObjectViaTunnel } from "@space/library-db-runtime/api";
import { fetchLibrarySnapshot, publishLibrarySnapshot } from "@space/library-db-runtime/snapshotTransport";
import { createChunkSlots, type PlaybackGate } from "@space/library-import/chunkSlots";
import { makeCoverCopies, uploadCover } from "@space/library-import/covers";
import { createImportCount, type ImportOutcome, type ImportProgress, type ImportResult } from "@space/library-import/importCount";
import { createLibraryWriter } from "@space/library-import/libraryWriter";
import { cutIntoPieces, uploadSealedFile, type SealedUploadTransport } from "@space/library-import/sealedFileUpload";
import { contentPlacementId } from "@space/shared/contentId";
import { COVER_LARGE_WIDTH, type CoverCopies } from "@space/shared/coverPicture";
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

/** What a PDF holds, with its first page as a JPEG `coverWidth` wide; rejects with a `LockedBookError` for one that asks for a password. */
export type ReadPdf = (bytes: Uint8Array, coverWidth: number) => Promise<{ info: BookInfo; cover: Uint8Array | null }>;

export type DodoImportOptions = {
  token: string;
  userId: string;
  libraryKeyBase64: string;
  clientType: string;
  transport?: DodoImportTransport;
  /** The file is untrusted: the app reads it away from its own code (DODO-FMT-06). */
  readPdf: ReadPdf;
  /** The picked files' sizes, in their order, when the pick knows them. */
  sizes?: readonly number[];
  onProgress?: (progress: ImportProgress) => void;
  log?: (message: string) => void;
  signal?: AbortSignal;
  /** Holds uploads back while something plays or streams on this computer. */
  uploadGate?: PlaybackGate;
  /** Runs each publish in the app's own save queue. */
  saveTurn?: (save: () => Promise<void>) => Promise<void>;
  /** A publish went out: `db` is the import's own and changes after this returns. */
  onPublished?: (published: { version: number; db: DodoLibraryDb }) => void | Promise<void>;
};

/** What the first look at a picked file found; kept with its job, so it is plain data. */
export type DodoBookProbe = {
  size: number;
  fileHash: string;
  format: ReaderFormat;
  info: BookInfo;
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

/** What the file is comes from its content, never from its name. */
const readBook = async (bytes: Uint8Array, readPdf: ReadPdf): Promise<DescribedBook> => {
  if (!isPdf(bytes)) return describeBook({ size: bytes.length, read: async (offset, length) => bytes.subarray(offset, offset + length) });
  const { info, cover } = await readPdf(bytes, COVER_LARGE_WIDTH).catch((error: unknown) => {
    if (error instanceof LockedBookError) throw error;
    throw new Error(`unreadable PDF: ${error instanceof Error ? error.message : String(error)}`);
  });
  return { format: "pdf", info, readCover: async () => cover };
};

const sha256Hex = (bytes: Uint8Array): string => crypto.createHash("sha256").update(bytes).digest("hex");

export const createDodoImportSession = (files: readonly string[], options: DodoImportOptions): DodoImportSession => {
  const { token, userId, libraryKeyBase64, clientType, readPdf, transport = dodoServerTransport, log = () => {} } = options;
  const libraryKey = Buffer.from(libraryKeyBase64, "base64");
  if (libraryKey.length !== 32) throw new Error("the library key must be 32 bytes of base64");
  const slots = createChunkSlots(options.uploadGate, log);
  const count = createImportCount(files, options);
  const { result, report } = count;
  const publishOptions = { transport, token, libraryKeyBase64, log };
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
        return true;
      };
      const version = await publishDodoEdits(state, (latest) => replay(latest).filter(missingIn(latest)), publishOptions);
      result.snapshotVersion = version;
      return version;
    },
    othersBusy: (waiting) => [...jobs].some((jobId) => !waiting.has(jobId)),
    saveTurn: options.saveTurn,
    onPublished: options.onPublished,
    onLastPublish: () => {
      lastPublish = true;
      report({ phase: "publishing" });
    },
    onPublishEnd: () => report({ phase: lastPublish ? "publishing" : "uploading", published: count.progress().published + 1 }),
  });

  /** The book's cover stored in its two sizes; null for a book without one, or with one that cannot be shown. */
  const storeCover = async (file: string, bytes: Uint8Array): Promise<DodoStoredBook["cover"]> => {
    let copies: CoverCopies | null;
    try {
      const picture = await (await readBook(bytes, readPdf)).readCover();
      // The picture comes from an untrusted file: checked against the size caps and always encoded again.
      copies = picture && makeCoverCopies(picture, log, { reencode: true });
    } catch (error) {
      log(`[dodo-import] ${path.basename(file)} goes in without its cover: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
    if (!copies) return null;
    const store = (picture: Uint8Array) => uploadCover({ token, libraryKeyBase64, bytes: picture, clientType, appId: DODO_APP_ID, upload: transport.upload });
    return { objectKey: await store(copies.large), thumbObjectKey: copies.thumb ? await store(copies.thumb) : null };
  };

  return {
    files,
    async open() {
      if (!writer.isOpen()) writer.open(await fetchDodoLibraryState(publishOptions));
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
      const bytes = await fs.readFile(file);
      count.sizeKnown(file, bytes.length);
      const fileHash = sha256Hex(bytes);
      const existing = hasRow(writer.db(), "book_files", dodoBookIds(fileHash).fileId);
      const { format, info } = await readBook(bytes, readPdf);
      return { size: bytes.length, fileHash, format, info, existing };
    },
    async extract(file, probe) {
      const { size } = await fs.stat(file);
      if (size !== probe.size) throw new Error(`${path.basename(file)} changed on disk during the import`);
    },
    async upload(file, probe, signal, onProgress) {
      if (probe.existing) return null;
      const bytes = await fs.readFile(file);
      if (sha256Hex(bytes) !== probe.fileHash) throw new Error(`${path.basename(file)} changed on disk during the import`);
      const { fileId } = dodoBookIds(probe.fileHash);
      log(`[dodo-import] uploading ${path.basename(file)} (${probe.size} bytes) as ${fileId}`);
      count.sendingStarted(file);
      const chunks = await uploadSealedFile({
        token,
        appId: DODO_APP_ID,
        placementId: contentPlacementId(DODO_APP_ID, userId, probe.fileHash),
        libraryKey,
        pieces: cutIntoPieces(bytes, BOOK_FILE_CHUNK_SIZE_BYTES),
        chunkKey: (idx) => dodoChunkKey(fileId, idx),
        clientType,
        upload: transport.upload,
        openUploadSession: transport.openUploadSession,
        onChunk: (declaredBytes) => onProgress(count.sent(file, declaredBytes, probe.size)),
        signal,
        slots,
      });
      return { chunks, cover: await storeCover(file, bytes) };
    },
    async commit(jobId, file, probe, stored) {
      const { fileId } = dodoBookIds(probe.fileHash);
      const ops = stored
        ? await writer.apply((library) =>
            // The same file picked twice under two names: the first one added it.
            hasRow(library, "book_files", fileId)
              ? []
              : newBookOps({
                  info: probe.info,
                  kind: "book",
                  file: { name: path.basename(file), format: probe.format, sizeBytes: probe.size, sha256: probe.fileHash, chunks: stored.chunks },
                  cover: stored.cover,
                  now: Date.now(),
                  hasSeries: (seriesId) => hasRow(library, "series", seriesId),
                })
          )
        : [];
      if (!ops.length) log(`[dodo-import] already in the library: ${path.basename(file)} (${fileId})`);
      // A book already there may be one this import added and has not published yet: its twin, or this job's last try.
      await writer.published(jobId);
      return ops.length ? "imported" : "skipped";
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

/** What Parrot keeps of an import besides the shared list: its resume record, and its songs' rows for the Jobs panel. */
import type { ParrotImportEdit } from "@space/parrot-ingest";
import { importJobPayload } from "@space/library-import/importJobs";
import type { CoverImage } from "@space/shared/coverPicture";
import type { IngestJobRecord } from "@space/runtime-jobs";
import type { ParrotImportRow, ParrotImportSong } from "../shared/ipc";

/**
 * PAR-UP-13 / RT-LIFE-04: what an import's review decided, kept in userData/import-resume/<importId>.json while it
 * runs so its jobs resume after Parrot quits: the songs, the user's edits, the folders, the files the scan could not
 * read and the pictures an edit chose. The artist photos the review fetched are not kept (they are fetched again).
 */
export type ParrotImportResumeRecord = {
  version: 1;
  importId: string;
  userId: string;
  files: string[];
  edits: Array<[string, ParrotImportEdit]>;
  folders: string[];
  unreadable: Array<{ file: string; error: string }>;
  pictures: Record<string, { mime: string; base64: string }>;
};

/** The resume record read back: maps again, pictures as bytes. */
export type ParrotImportResume = {
  importId: string;
  userId: string;
  files: string[];
  edits: Map<string, ParrotImportEdit>;
  folders: string[];
  unreadable: Array<{ file: string; error: string }>;
  pictures: Map<string, CoverImage>;
};

export const importResumeRecord = (input: {
  importId: string;
  userId: string;
  files: string[];
  edits: ReadonlyMap<string, ParrotImportEdit>;
  folders: string[];
  unreadable: Array<{ file: string; error: string }>;
  pictures: ReadonlyMap<string, CoverImage>;
}): ParrotImportResumeRecord => {
  const pictures: ParrotImportResumeRecord["pictures"] = {};
  for (const edit of input.edits.values()) {
    const picture = edit.coverPicture ? input.pictures.get(edit.coverPicture) : undefined;
    if (edit.coverPicture && picture) pictures[edit.coverPicture] = { mime: picture.mime, base64: Buffer.from(picture.bytes).toString("base64") };
  }
  return {
    version: 1,
    importId: input.importId,
    userId: input.userId,
    files: [...input.files],
    edits: [...input.edits],
    folders: [...input.folders],
    unreadable: [...input.unreadable],
    pictures,
  };
};

const isStringList = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");

/** The record as written by importResumeRecord, or null when it is not one (another version, a half-written file). */
export const readImportResume = (stored: unknown): ParrotImportResume | null => {
  if (!stored || typeof stored !== "object") return null;
  const record = stored as Partial<ParrotImportResumeRecord>;
  if (record.version !== 1 || typeof record.importId !== "string" || typeof record.userId !== "string") return null;
  if (!isStringList(record.files) || !isStringList(record.folders) || !Array.isArray(record.edits) || !Array.isArray(record.unreadable)) return null;
  if (!record.pictures || typeof record.pictures !== "object") return null;
  const pictures = new Map<string, CoverImage>();
  for (const [key, picture] of Object.entries(record.pictures)) pictures.set(key, { mime: picture.mime, bytes: new Uint8Array(Buffer.from(picture.base64, "base64")) });
  return {
    importId: record.importId,
    userId: record.userId,
    files: record.files,
    edits: new Map(record.edits),
    folders: record.folders,
    unreadable: record.unreadable,
    pictures,
  };
};

/**
 * UX-JOBS-02: the running import's songs for the Jobs panel, in import order: each song's own job and its light copy.
 * A waiting job's place in line counts the waiting jobs of its kind before it (the engine starts them in that order).
 */
export const importSongRows = (jobs: readonly IngestJobRecord[]): ParrotImportSong[] => {
  const index = (job: IngestJobRecord) => importJobPayload(job).index;
  const sorted = [...jobs].sort((a, b) => index(a) - index(b));
  const places = new Map<string, number>();
  for (const kind of ["source", "format"]) {
    let place = 0;
    for (const job of sorted) if (job.kind === kind && job.status === "queued") places.set(job.jobId, ++place);
  }
  const row = (job: IngestJobRecord): ParrotImportRow => ({
    jobId: job.jobId,
    status: job.status,
    stage: job.stageCode,
    progressPct: job.progressPct,
    placeInLine: places.get(job.jobId) ?? null,
    error: job.errorMessage,
  });
  const songs = new Map<number, ParrotImportSong>();
  for (const job of sorted) {
    if (job.kind !== "source") continue;
    songs.set(index(job), { file: importJobPayload(job).file, source: row(job), light: null });
  }
  for (const job of sorted) {
    const song = job.kind === "format" ? songs.get(index(job)) : undefined;
    if (song) song.light = row(job);
  }
  return [...songs.values()];
};

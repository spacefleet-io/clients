/**
 * An import as a desktop app's main process and its Jobs panel share it (UX-JOBS-01, UX-JOBS-03). No React, Electron or
 * Node here: main, the preload and the window all read it. An app that imports something richer extends the types.
 */

export type ImportStatus = {
  running: boolean;
  /**
   * `review`: a scan is done and waits for the user's answer, nothing is uploaded yet (an app without a review never
   * says it). `cancelled`: the user stopped it with the Jobs panel's X; what it published before that stays (UX-JOBS-02).
   */
  phase: "idle" | "scanning" | "review" | "uploading" | "publishing" | "done" | "failed" | "cancelled";
  total: number;
  done: number;
  imported: number;
  skipped: number;
  failed: number;
  /** Bytes of the picked files through so far, of `bytesTotal`. */
  bytesDone: number;
  bytesTotal: number;
  /** Library versions published by this import so far; the window reloads the library on each. */
  published: number;
  /** While it runs: the connection is lost and what is left waits for it (INGS-RESUME-01). */
  waiting: boolean;
  currentFile: string | null;
  error: string | null;
  /** UX-ADD-01: on the answer to a scan only, the sources waiting behind the import under way. */
  queuedSources?: number;
};

export const IDLE_IMPORT_STATUS: ImportStatus = {
  running: false,
  phase: "idle",
  total: 0,
  done: 0,
  imported: 0,
  skipped: 0,
  failed: 0,
  bytesDone: 0,
  bytesTotal: 0,
  published: 0,
  waiting: false,
  currentFile: null,
  error: null,
};

/**
 * One import as the top bar's Jobs panel lists it (UX-JOBS-01): from the scan to its end, with every file that did
 * not make it in and why. Main keeps the finished ones per account across restarts until the user removes them.
 */
export type ImportJob<Status extends ImportStatus = ImportStatus> = {
  id: string;
  /** The folders or files the import was started from. */
  sources: string[];
  startedAt: number;
  finishedAt: number | null;
  status: Status;
  /** Files that could not be read and files whose upload failed, with the reason; `status.failed` counts them. */
  failures: Array<{
    file: string;
    error: string;
    /** What "Import again" reads for it, when that is not the file alone. */
    sources?: string[];
  }>;
  /**
   * UX-JOBS-03: on an import that stopped or left files out, true when none of what "Import again" would read is
   * still where it was; main checks each time it sends the list.
   */
  sourcesMissing?: boolean;
};

/**
 * UX-JOBS-03: the answer to "Import again" or "Find the folder". Started, the job is replaced by the new import. Not
 * started: another import is running, the files are gone (the card turns to "Find the folder"), or the job is no
 * longer in the list.
 */
export type ImportRetry = { started: true } | { started: false; reason: "busy" | "missing" | "gone" };

export const importEnded = (phase: ImportStatus["phase"]) => phase === "done" || phase === "failed" || phase === "cancelled";

/** UX-JOBS-03: an ended import the card offers to try again: it stopped, or some of its files were not added. */
export const importJobRetryable = (job: ImportJob): boolean =>
  !job.status.running && (job.status.phase === "failed" || (job.status.phase === "done" && job.failures.length > 0));

/** The error of an import cut short because the app quit while it ran; the window shows its own sentence for it. */
export const IMPORT_INTERRUPTED = "interrupted";

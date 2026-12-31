export type ImportProgress = {
  phase: "scanning" | "uploading" | "publishing" | "done";
  total: number;
  done: number;
  imported: number;
  skipped: number;
  failed: number;
  currentFile: string | null;
  /** Bytes of the picked files already read: uploaded, already in the library or failed. */
  bytesDone: number;
  /** Bytes of all the picked files. */
  bytesTotal: number;
  /** Library snapshots published so far in this import; each one is a library with more to show. */
  published: number;
  /** The connection is lost: what is left waits for it (INGS-RESUME-01). */
  waiting: boolean;
};

export type ImportResult = {
  imported: string[];
  /** Already in the library (same file content): nothing uploaded again (INGS-RESUME-01). */
  skipped: string[];
  failed: Array<{ file: string; error: string }>;
  snapshotVersion: number | null;
};

/** How one picked file's job ended. */
export type ImportOutcome = "imported" | "skipped" | { error: string };

export type ImportCount = {
  result: ImportResult;
  progress: () => ImportProgress;
  report: (patch: Partial<ImportProgress>) => void;
  /** The file's size, read from the file itself when the pick did not know it. */
  sizeKnown: (file: string, size: number) => void;
  sendingStarted: (file: string) => void;
  /** `declaredBytes` more of a file of `size` bytes are stored; returns the part of the file stored so far (0 to 1). */
  sent: (file: string, declaredBytes: number, size: number) => number;
  ended: (file: string, outcome: ImportOutcome) => void;
  /** A failed file is tried again (UX-JOBS-02): its failure is no longer counted. False when it had not failed. */
  retried: (file: string) => boolean;
};

/** The progress and the result of one import of picked files, counted as each file's job goes on and ends. */
export const createImportCount = (files: readonly string[], options: { sizes?: readonly number[]; onProgress?: (progress: ImportProgress) => void }): ImportCount => {
  const result: ImportResult = { imported: [], skipped: [], failed: [], snapshotVersion: null };
  const sizeOf = new Map(files.map((file, index) => [file, options.sizes?.[index] ?? 0]));
  const sum = (sizes: Iterable<number>) => [...sizes].reduce((total, size) => total + size, 0);
  const progress: ImportProgress = {
    phase: "uploading",
    total: files.length,
    done: 0,
    imported: 0,
    skipped: 0,
    failed: 0,
    currentFile: null,
    bytesDone: 0,
    bytesTotal: sum(sizeOf.values()),
    published: 0,
    waiting: false,
  };
  // Bytes of whole files through (stored, already there or failed) and the bytes sent so far of files still uploading.
  let filesBytes = 0;
  const sending = new Map<string, number>();
  const report = (patch: Partial<ImportProgress>) => {
    Object.assign(progress, patch);
    options.onProgress?.({ ...progress });
  };
  const bytesDone = () => filesBytes + sum(sending.values());
  return {
    result,
    progress: () => ({ ...progress }),
    report,
    sizeKnown(file, size) {
      if (sizeOf.get(file)) return;
      sizeOf.set(file, size);
      report({ bytesTotal: sum(sizeOf.values()) });
    },
    sendingStarted: (file) => void sending.set(file, 0),
    sent(file, declaredBytes, size) {
      const stored = Math.min(size, (sending.get(file) ?? 0) + declaredBytes);
      sending.set(file, stored);
      report({ bytesDone: bytesDone() });
      return size ? stored / size : 1;
    },
    ended(file, outcome) {
      sending.delete(file);
      filesBytes += sizeOf.get(file) ?? 0;
      if (typeof outcome === "object") result.failed.push({ file, error: outcome.error });
      else result[outcome].push(file);
      report({
        done: progress.done + 1,
        imported: result.imported.length,
        skipped: result.skipped.length,
        failed: result.failed.length,
        bytesDone: bytesDone(),
      });
    },
    retried(file) {
      const at = result.failed.findIndex((failure) => failure.file === file);
      if (at < 0) return false;
      result.failed.splice(at, 1);
      filesBytes -= sizeOf.get(file) ?? 0;
      report({ done: progress.done - 1, failed: result.failed.length, bytesDone: bytesDone() });
      return true;
    },
  };
};

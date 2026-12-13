import { isTerminalIngestJobStatus, type IngestJobRecord } from "@space/runtime-jobs";
import type { AccountStorageSummary } from "@space/shared/api";
import { parrotImportJobPayload } from "@space/parrot-ingest";
import { parrotLightCopyBytes } from "../shared/importQuota";

/** What this computer still has to upload from earlier imports, and how it was counted (for the logs). */
export type PendingImportBytes = {
  bytes: number;
  /** Songs (source jobs) still to upload. */
  songs: number;
  /** Light copies (format jobs) still to make and upload. */
  lightCopies: number;
  /** Light copies whose song length main no longer knows (after a restart): counted as nothing. */
  unknownDurations: number;
};

/**
 * PAR-QUOTA-01: the bytes this computer still has to upload from earlier imports, which the account's storage does not
 * count yet. The source is the job engine's records (`parrotJobs`), the most accurate one: each song is a `source` job
 * and its light copy a `format` job, they outlive a restart, and an import cut short (the app closed, the computer slept)
 * keeps its unfinished jobs queued or interrupted until they run again. Finished, failed and cancelled jobs upload
 * nothing more; other accounts' jobs on this computer do not count against this one.
 *
 * A song under way counts what its progress says is left; the part of it the server may already hold can be counted
 * twice, which errs on the side of stopping an import that might not fit. Song sizes are read from the disk now (a file
 * gone counts nothing: it will fail). A light copy's size comes from its song's length, known to main for the imports
 * confirmed since it started; after a restart it is unknown and counts nothing (reported in `unknownDurations`).
 */
export const pendingImportBytes = async (
  jobs: readonly IngestJobRecord[],
  input: { userId: string; sizeOf: (file: string) => Promise<number | null>; durationOf: (file: string) => number | null },
): Promise<PendingImportBytes> => {
  const open = jobs.filter((job) => !isTerminalIngestJobStatus(job.status) && parrotImportJobPayload(job).userId === input.userId);
  const counted = await Promise.all(
    open.map(async (job): Promise<{ kind: "song" | "light" | null; bytes: number; known: boolean }> => {
      const { file } = parrotImportJobPayload(job);
      if (job.kind === "format") {
        const duration = input.durationOf(file);
        return { kind: "light", bytes: parrotLightCopyBytes(duration), known: duration !== null };
      }
      if (job.kind !== "source") return { kind: null, bytes: 0, known: true };
      const size = (await input.sizeOf(file)) ?? 0;
      const { progress } = job;
      const left =
        job.status === "running" && progress.mode === "fraction" && progress.total && progress.completed !== null
          ? Math.max(0, 1 - progress.completed / progress.total)
          : 1;
      return { kind: "song", bytes: size * left, known: true };
    }),
  );
  return {
    bytes: Math.round(counted.reduce((sum, one) => sum + one.bytes, 0)),
    songs: counted.filter((one) => one.kind === "song").length,
    lightCopies: counted.filter((one) => one.kind === "light").length,
    unknownDurations: counted.filter((one) => !one.known).length,
  };
};

export type ImportStorageRead = { ok: true; storage: AccountStorageSummary } | { ok: false; error: unknown };

/** PAR-QUOTA-01: reads the account's storage, once more when the first read fails; each failure goes to `onFailure`. */
export const readImportStorage = async (
  read: () => Promise<AccountStorageSummary>,
  onFailure: (attempt: number, error: unknown) => void,
): Promise<ImportStorageRead> => {
  let error: unknown = null;
  for (const attempt of [1, 2]) {
    try {
      return { ok: true, storage: await read() };
    } catch (caught) {
      error = caught;
      onFailure(attempt, caught);
    }
  }
  return { ok: false, error };
};

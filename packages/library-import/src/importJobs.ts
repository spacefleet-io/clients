import crypto from "node:crypto";
import { isTerminalIngestJobStatus, type IngestJobRecord } from "@space/runtime-jobs";
import type { EngineV2 } from "@space/runtime-jobs-engine/engineV2";
import { UPLOAD_RECHECK_AFTER_MS } from "@space/shared/storageLeftovers";
import type { ImportOutcome, ImportResult } from "./importCount";

/** What an import job carries: the picked file and the import (group) it belongs to. */
export type ImportJobPayload = { userId: string; importId: string; file: string; index: number };

export const importJobPayload = (job: IngestJobRecord): ImportJobPayload => job.payload as unknown as ImportJobPayload;

/** An import job of `app` for this account (RT-JOBS-07: only those run while it is signed in). */
export const isImportJobOf = (job: IngestJobRecord, app: string, userId: string): boolean => job.app === app && importJobPayload(job).userId === userId;

/**
 * INGS-RESUME-01: which import resumes at start. Only this account's imports in `app` with a job not ended count; the
 * newest of them whose resume record is still there resumes (all its jobs, so the ended files count too); every other one
 * has its unfinished jobs dropped (cancelled): its review is gone, and the jobs panel says to import it again.
 * An import this run of the app started (`startedHere`) is never left over from a quit: the check runs at the first
 * library load, which can come seconds after the user confirmed an import, and must not cancel that import's jobs.
 */
export const resumePlan = (
  jobs: readonly IngestJobRecord[],
  app: string,
  userId: string,
  hasResume: (importId: string) => boolean,
  startedHere: (importId: string) => boolean
): { resume: { importId: string; jobs: IngestJobRecord[] } | null; drop: IngestJobRecord[] } => {
  const groups = new Map<string, IngestJobRecord[]>();
  for (const job of jobs) {
    if (!isImportJobOf(job, app, userId) || startedHere(job.groupId)) continue;
    const group = groups.get(job.groupId) ?? [];
    group.push(job);
    groups.set(job.groupId, group);
  }
  const unfinished = [...groups].filter(([, group]) => group.some((job) => !isTerminalIngestJobStatus(job.status)));
  const newest = (group: IngestJobRecord[]) => group.reduce((latest, job) => (job.createdAt > latest ? job.createdAt : latest), "");
  unfinished.sort(([, a], [, b]) => newest(b).localeCompare(newest(a)));
  const resumed = unfinished.find(([importId]) => hasResume(importId)) ?? null;
  return {
    resume: resumed ? { importId: resumed[0], jobs: resumed[1] } : null,
    drop: unfinished.filter((entry) => entry !== resumed).flatMap(([, group]) => group.filter((job) => !isTerminalIngestJobStatus(job.status))),
  };
};

/** A queued job of one picked file. Its `source` job is the file's own; a `format` job makes something from the file. */
export const importJobRecord = (
  input: Pick<IngestJobRecord, "app" | "variant" | "parentJobIds"> & { kind: "source" | "format"; now: string } & ImportJobPayload
): IngestJobRecord => ({
  app: input.app,
  jobId: crypto.randomUUID(),
  kind: input.kind,
  lane: input.kind,
  groupId: input.importId,
  mediaId: `${input.importId}:${input.index}`,
  variant: input.variant,
  parentJobIds: input.parentJobIds,
  payload: { userId: input.userId, importId: input.importId, file: input.file, index: input.index },
  status: "queued",
  stageCode: "queued",
  stageLabel: "Queued",
  progress: { mode: "fraction", completed: 0, total: 100, unit: "percent" },
  progressPct: 0,
  outputs: {},
  errorCode: null,
  errorMessage: null,
  retryable: false,
  cancelRequested: false,
  dedupeKey: null,
  createdAt: input.now,
  updatedAt: input.now,
  startedAt: null,
  finishedAt: null,
  dismissedAt: null,
  uploadSpeedBytesPerSec: null,
  priority: 0,
});

/** What an earlier step of the job left for the next ones. */
export const stepOutput = async <T>(engine: EngineV2, jobId: string, kind: string, key: string): Promise<T> => {
  const found = await engine.get(jobId);
  const step = found?.steps.find((candidate) => candidate.kind === kind);
  const value = (step?.outputs as Record<string, unknown> | undefined)?.[key];
  if (value === undefined) throw new Error(`job ${jobId} has no ${kind} ${JSON.stringify(key)}`);
  return value as T;
};

/**
 * What the upload step stored for the library row the commit step adds (`null`: nothing to add). An upload from a while ago
 * may have been deleted since, as a leftover no library names (STOR-PLACE-06): the file is sent again first.
 */
export const storedOutput = async <T>(engine: EngineV2, jobId: string, key: string, sendAgain: () => Promise<T>): Promise<T> => {
  const stored = await stepOutput<T>(engine, jobId, "upload", key);
  const startedAt = (await engine.get(jobId))?.steps.find((step) => step.kind === "upload")?.startedAt;
  if (stored === null || (startedAt && Date.now() - Date.parse(startedAt) <= UPLOAD_RECHECK_AFTER_MS)) return stored;
  console.log(`[import-jobs] ${jobId}: uploaded ${startedAt ?? "at an unknown time"}, sent again before it joins the library`);
  return sendAgain();
};

const TERMINAL_EVENTS: Record<string, true> = { "runtime.jobs.succeeded": true, "runtime.jobs.failed": true, "runtime.jobs.cancelled": true };

/** What an import wants to know of its jobs as they run. */
export type ImportJobsFollower = {
  /** A job of this import, live until `jobEnded`. */
  track: (job: IngestJobRecord) => void;
  jobEnded: (jobId: string) => void;
  /** The file's own job ended: the outcome its commit step left, or why it failed. */
  fileEnded: (file: string, outcome: ImportOutcome) => void;
  /** The file's own job, which failed, runs again. */
  fileRetried: (file: string) => void;
  /** Another job of the file failed. */
  sideJobFailed?: (job: IngestJobRecord, message: string | null) => void;
};

/**
 * Follows the submitted jobs of one import on `engine` until each ends, and counts each file's outcome from its own job.
 * A job that ended and is tried again (`engine.retry`, the row's "Try again", UX-JOBS-02) before the last one ends is
 * followed again, its failure no longer counted. Resolves once every job has ended.
 */
const followImportJobs = async (engine: EngineV2, follower: ImportJobsFollower, jobs: readonly IngestJobRecord[], stop?: AbortSignal): Promise<void> => {
  const live = new Set(jobs.map((job) => job.jobId));
  const byId = new Map(jobs.map((job) => [job.jobId, job]));
  const { promise: allEnded, resolve } = Promise.withResolvers<void>();
  let over = false;
  // Each job's last end, still being counted: a retry of it waits for that count first.
  const counting = new Map<string, Promise<void>>();
  const count = async (job: IngestJobRecord) => {
    const found = await engine.get(job.jobId);
    if (found && !isTerminalIngestJobStatus(found.job.status)) {
      // Tried again before its end was counted: it is running again, nothing to count.
      live.add(job.jobId);
      return;
    }
    follower.jobEnded(job.jobId);
    if (stop?.aborted && found?.job.status === "cancelled") {
      // The user's stop: this file did not fail, and the import ends as "Cancelled" (UX-JOBS-02).
    } else if (job.kind === "source") {
      const outcome = (found?.steps.find((step) => step.kind === "commit")?.outputs as { outcome?: "imported" | "skipped" } | undefined)?.outcome;
      follower.fileEnded(
        importJobPayload(job).file,
        found?.job.status === "succeeded" && outcome ? outcome : { error: found?.job.errorMessage ?? found?.job.status ?? "the job is gone" }
      );
    } else if (found?.job.status === "failed") {
      follower.sideJobFailed?.(job, found.job.errorMessage ?? null);
    }
    if (!live.size) {
      over = true;
      resolve();
    }
  };
  const ended = (jobId: string): Promise<void> | undefined => {
    if (!live.delete(jobId)) return;
    const counted = count(byId.get(jobId)!);
    counting.set(jobId, counted);
    return counted;
  };
  const triedAgain = async (jobId: string) => {
    const job = byId.get(jobId);
    if (!job || over || live.has(jobId)) return;
    live.add(jobId);
    await counting.get(jobId);
    follower.track(job);
    if (job.kind === "source") follower.fileRetried(importJobPayload(job).file);
  };
  const unsubscribe = engine.subscribe((event) => {
    if (TERMINAL_EVENTS[event.event]) void ended(event.jobId);
    else if (event.event === "runtime.jobs.created") void triedAgain(event.jobId);
  });
  try {
    // Jobs that ended before the subscription (or a resumed import's jobs already done).
    for (const job of jobs) {
      const found = await engine.get(job.jobId);
      if (!found || isTerminalIngestJobStatus(found.job.status)) await ended(job.jobId);
    }
    if (live.size) await allEnded;
  } finally {
    unsubscribe();
  }
};

/**
 * Runs one import on `engine` until each of its jobs ended, then `finish` (the last publish). `resumed`: the jobs are
 * already on the engine (the app quit in the middle of the import, RT-LIFE-04). Aborting `signal` (the user's stop)
 * cancels every job of the import; stopping the engine (the app quitting) does not: the jobs stay queued for the next
 * start. The result lists files in the picked order.
 */
export const runImportJobs = async <Result extends ImportResult>(input: {
  engine: EngineV2;
  follower: ImportJobsFollower;
  jobs: readonly IngestJobRecord[];
  resumed: boolean;
  files: readonly string[];
  signal?: AbortSignal;
  finish: () => Promise<Result>;
}): Promise<Result> => {
  const { engine, follower, jobs, signal } = input;
  for (const job of jobs) follower.track(job);
  const cancelAll = () => {
    for (const job of jobs) void engine.cancel(job.jobId, "import-cancelled").catch(() => undefined);
  };
  try {
    signal?.throwIfAborted();
    signal?.addEventListener("abort", cancelAll, { once: true });
    if (!input.resumed) for (const job of jobs) await engine.submit(job);
    await followImportJobs(engine, follower, jobs, signal);
    signal?.throwIfAborted();
    const result = await input.finish();
    const order = new Map(input.files.map((file, index) => [file, index]));
    const byIndex = (a: string, b: string) => (order.get(a) ?? 0) - (order.get(b) ?? 0);
    result.imported.sort(byIndex);
    result.skipped.sort(byIndex);
    result.failed.sort((a, b) => byIndex(a.file, b.file));
    return result;
  } finally {
    signal?.removeEventListener("abort", cancelAll);
  }
};

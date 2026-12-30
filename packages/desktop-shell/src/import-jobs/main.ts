/**
 * The imports a desktop app's main process lists (UX-JOBS-01): the one under way, the sources waiting behind it, and
 * the ended ones, kept in a file across restarts, each with its account. An import cut short by the app closing is
 * recorded as failed, with IMPORT_INTERRUPTED so its card says to import again.
 */
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import type { HiddenJobEnd } from "../main-shell/hiddenJobNotices";
import { IDLE_IMPORT_STATUS, IMPORT_INTERRUPTED, importEnded, importJobRetryable, type ImportJob, type ImportRetry, type ImportStatus } from "./types";

export type StoredImportJob<Job extends ImportJob = ImportJob> = Job & { userId: string };

/**
 * The jobs read back at start. A scan waiting for its review uploaded nothing and is gone with the quit; an import
 * still running when the app quit shows as failed, interrupted, until main resumes it from its jobs and its resume
 * record (INGS-RESUME-01: then it runs again); one main cannot resume stays so.
 */
export const restoreImportJobs = <Job extends ImportJob>(stored: unknown, now: number): StoredImportJob<Job>[] => {
  if (!Array.isArray(stored)) return [];
  return (stored as StoredImportJob<Job>[])
    .filter((job) => job.status.phase !== "review")
    .map((job) =>
      importEnded(job.status.phase)
        ? job
        : { ...job, finishedAt: job.finishedAt ?? now, status: { ...job.status, running: false, phase: "failed", currentFile: null, error: IMPORT_INTERRUPTED } }
    );
};

/**
 * The error a stopped import records. The app closing aborts the import and whatever it was waiting on, so the import
 * ends on that abort or on the error it caused: both are the app closing, not a fault in the import.
 */
export const importStopError = (error: unknown, appClosing: boolean): string =>
  appClosing ? IMPORT_INTERRUPTED : error instanceof Error ? error.message : String(error);

/**
 * UX-JOBS-03: what "Import again" reads. A stopped import starts over from its sources (what it already added comes
 * back as "already there"); an import that ended with some files not added tries only those files.
 */
export const retrySources = (job: ImportJob): string[] =>
  job.status.phase === "failed" ? job.sources : [...new Set(job.failures.flatMap(({ file, sources }) => sources ?? [file]))];

/**
 * UX-JOBS-03: the job as the window gets it, saying whether every file "Import again" would read is gone from where
 * it was (moved, renamed or deleted, or a drive unplugged): then the card offers "Find the folder" instead.
 */
export const withSourcesMissing = <Job extends ImportJob>(job: Job, exists: (path: string) => boolean): Job =>
  importJobRetryable(job) ? { ...job, sourcesMissing: retrySources(job).every((path) => !exists(path)) } : job;

/**
 * UX-ADD-01: what a scan asked for does next. While an import runs or its scan waits in the review, files dropped on
 * the window or picked with the "+" wait behind it, each source once, instead of being refused; once it has ended
 * (or its review was answered) they start the next scan. `dropped` is empty when main asks whether the waiting
 * sources may start now.
 */
export const nextImportSources = (
  status: Pick<ImportStatus, "running" | "phase">,
  queued: readonly string[],
  dropped: readonly string[]
): { start: string[] | null; queued: string[] } => {
  const sources = [...new Set([...queued, ...dropped])];
  if (status.running || status.phase === "scanning" || status.phase === "review") return { start: null, queued: sources };
  return { start: sources.length > 0 ? sources : null, queued: [] };
};

const IMPORT_JOBS_KEPT = 50;

export type ImportListOptions<Job extends ImportJob> = {
  /** Where the list is kept. */
  file: string;
  /** The signed-in account, "" when none: it only ever sees its own imports. */
  userId: () => string;
  /** The app is quitting: nothing waiting starts any more. */
  closing: () => boolean;
  /** Starts an import from these sources; with none, from the ones that waited. */
  scan: (sources: string[]) => void;
  sendStatus: (status: Job["status"]) => void;
  sendJobs: (jobs: Job[]) => void;
  /** "Find the folder": the picker lives in main, so the window never hands it a path to import. Null: nothing picked. */
  pickFolder: () => Promise<string | null>;
  /** UX-NOTICE-06: an import that was not stopped by the user has ended. */
  jobEnded: (end: HiddenJobEnd) => void;
  /** The app's own fields that live only while the import runs: never written, gone at its end. */
  transientFields?: readonly (keyof Job & string)[];
  /** What the app keeps on the job from its new status; true when that must be written. */
  keepFields?: (job: Job, next: Job["status"]) => boolean;
  log: (line: string) => void;
  fail: (line: string) => void;
};

export type ImportList<Job extends ImportJob> = {
  readonly status: Job["status"];
  /** The import under way (its review included), or null. */
  readonly current: StoredImportJob<Job> | null;
  /** The import's state for the window, and the current job's with it; `failures` replaces the job's failed files. */
  set: (next: Job["status"], failures?: ImportJob["failures"]) => void;
  /** This account's imports, newest first. */
  jobs: () => Job[];
  /** Tells the window; `save` writes the list too: when a job starts, waits for its review, ends or leaves, not per piece. */
  send: (save: boolean) => void;
  /** What a scan of `dropped` does now: the sources to start with, or null while they wait (`waiting` of them). */
  ask: (dropped: string[]) => { start: string[] | null; waiting: number };
  start: (sources: string[]) => void;
  /** An import the app quit in the middle of runs on: its card if it is still listed, or a new one. */
  resume: (importId: string, sources: string[]) => void;
  dismiss: (id: string) => Job[];
  retry: (id: string) => ImportRetry;
  findFolder: (id: string) => Promise<ImportRetry | { cancelled: true }>;
};

export const createImportList = <Job extends ImportJob>(options: ImportListOptions<Job>): ImportList<Job> => {
  const { file, userId, closing, scan, log, fail } = options;
  const transient = new Set<string>(options.transientFields);
  let status: Job["status"] = IDLE_IMPORT_STATUS;
  let current: StoredImportJob<Job> | null = null;
  /** UX-ADD-01: the sources dropped or picked while an import ran or waited in its review. */
  let queued: string[] = [];
  let list: StoredImportJob<Job>[] = [];
  if (existsSync(file)) {
    try {
      list = restoreImportJobs<Job>(JSON.parse(readFileSync(file, "utf8")), Date.now());
    } catch (error) {
      fail(`[import] jobs list unreadable, starting empty: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  const jobs = (): Job[] =>
    list
      .filter((job) => job.userId === userId())
      .map(({ userId: _userId, ...job }) => withSourcesMissing(job as unknown as Job, existsSync));

  const send = (save: boolean) => {
    if (save) {
      try {
        writeFileSync(file, JSON.stringify(list, (key, value: unknown) => (transient.has(key) ? undefined : value)));
      } catch (error) {
        fail(`[import] jobs list not saved: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    options.sendJobs(jobs());
  };

  const newJob = (id: string, sources: string[]) =>
    ({ id, userId: userId(), sources, startedAt: Date.now(), finishedAt: null, status, failures: [] }) as unknown as StoredImportJob<Job>;

  /** Puts `job` first, in place of `replaced`. */
  const lead = (job: StoredImportJob<Job>, replaced: StoredImportJob<Job> | null) => {
    current = job;
    list = [job, ...list.filter((entry) => entry !== replaced)].slice(0, IMPORT_JOBS_KEPT);
  };

  /** UX-JOBS-03: a running import, or a scan waiting for its review, is never thrown away to try another again. */
  const busy = () => status.running || status.phase === "review";

  /** UX-JOBS-03: this account's ended job the card offers to try again, or undefined when it left the list or is running. */
  const retryable = (id: string) =>
    list.find((entry) => entry.id === id && entry.userId === userId() && entry !== current && importJobRetryable(entry));

  /** UX-JOBS-03: the job gives way to the import that tries it again. */
  const replace = (job: StoredImportJob<Job>, sources: string[]): ImportRetry => {
    if (busy()) {
      log(`[import] job ${job.id} not tried again: another import is ${status.phase}`);
      return { started: false, reason: "busy" };
    }
    list = list.filter((entry) => entry !== job);
    log(`[import] job ${job.id} (${job.status.phase}, ${job.failures.length} file(s) not added) tried again from ${sources.length} source(s)`);
    scan(sources);
    return { started: true };
  };

  return {
    get status() {
      return status;
    },
    get current() {
      return current;
    },
    jobs,
    send,
    set: (next, failures) => {
      status = next;
      options.sendStatus(next);
      // UX-ADD-01: the import is over (ended, or its review answered): the sources that waited behind it are scanned
      // next, after this status has settled (never inside the run that is ending). A quit starts nothing.
      if (nextImportSources(next, queued, []).start && !closing()) {
        setImmediate(() => {
          if (!closing()) scan([]);
        });
      }
      const job = current;
      if (!job) return;
      if (next.phase === "idle") {
        // Cancelled in its review, or nothing ticked: nothing was imported, so the job leaves the list.
        list = list.filter((entry) => entry !== job);
        current = null;
        log(`[import] job ${job.id} dropped: nothing to import`);
        send(true);
        return;
      }
      const phaseChanged = job.status.phase !== next.phase;
      job.status = next;
      if (failures) job.failures = failures;
      const kept = options.keepFields?.(job, next) ?? false;
      // The job ends with the final status (no longer running), which carries the counts.
      const ended = importEnded(next.phase) && !next.running;
      if (ended) {
        job.finishedAt = Date.now();
        for (const field of options.transientFields ?? []) delete job[field];
        current = null;
        log(`[import] job ${job.id} ${next.phase}: ${next.imported} added, ${next.skipped} already there, ${next.failed} failed`);
        if (next.phase !== "cancelled") {
          options.jobEnded({ kind: "import", outcome: next.phase === "done" ? "done" : "failed", name: job.sources[0] ? basename(job.sources[0]) : null });
        }
      }
      send(phaseChanged || ended || kept);
    },
    ask: (dropped) => {
      const next = nextImportSources(status, queued, dropped);
      queued = next.queued;
      if (!next.start && dropped.length > 0) log(`[import] ${dropped.length} source(s) wait behind the import (${status.phase}); ${queued.length} waiting`);
      return { start: next.start, waiting: queued.length };
    },
    start: (sources) => {
      const job = newJob(randomUUID(), sources);
      lead(job, current);
      log(`[import] job ${job.id} started from ${sources.length} source(s)`);
    },
    resume: (importId, sources) => {
      const job = list.find((entry) => entry.id === importId) ?? newJob(importId, sources);
      job.finishedAt = null;
      lead(job, job);
    },
    dismiss: (id) => {
      const job = list.find((entry) => entry.id === id);
      if (job && job !== current) {
        list = list.filter((entry) => entry !== job);
        log(`[import] job ${id} removed from the list`);
        send(true);
      }
      return jobs();
    },
    retry: (id) => {
      const job = retryable(id);
      if (!job) {
        log(`[import] job ${id} not tried again: not in the list, running or nothing to retry`);
        return { started: false, reason: "gone" };
      }
      const wanted = retrySources(job);
      const present = wanted.filter((path) => existsSync(path));
      if (present.length === 0) {
        log(`[import] job ${id} not tried again: none of its ${wanted.length} source(s) is still there`);
        send(false);
        return { started: false, reason: "missing" };
      }
      if (present.length < wanted.length) log(`[import] job ${id}: ${wanted.length - present.length} of ${wanted.length} source(s) gone, trying the rest`);
      return replace(job, present);
    },
    findFolder: async (id) => {
      const job = retryable(id);
      if (!job) {
        log(`[import] find folder for job ${id}: not in the list, running or nothing to retry`);
        return { started: false, reason: "gone" };
      }
      if (busy()) return { started: false, reason: "busy" };
      const picked = await options.pickFolder();
      if (!picked) {
        log(`[import] find folder for job ${id}: nothing picked`);
        return { cancelled: true };
      }
      log(`[import] find folder for job ${id}: picked ${picked} (was ${job.sources[0] ?? "?"})`);
      return replace(job, [picked]);
    },
  };
};

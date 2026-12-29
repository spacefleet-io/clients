/**
 * The imports a desktop app's main process runs on its job engine (INGS-RESUME-01): each one's open session, which its
 * jobs' steps wait for, and its resume record, kept on disk while it runs. At the first library load of an account the
 * import the app quit in the middle of runs on; what another unfinished import left is dropped.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isTerminalIngestJobStatus, type IngestJobRecord } from "@space/runtime-jobs";
import type { EngineV2 } from "@space/runtime-jobs-engine/engineV2";
import { resumePlan } from "./importJobs";

/** What every app's resume record says; the app adds what its user decided before the import began. */
export type ImportResumeBase = { importId: string; userId: string };

export type ImportRunsOptions<Resume extends ImportResumeBase> = {
  engine: Pick<EngineV2, "list" | "cancel">;
  /** The engine's name for this app's imports. */
  app: IngestJobRecord["app"];
  /** Where the resume records are kept. */
  dir: string;
  /** The app's resume record from what was stored, or null when it cannot be used. */
  readRecord: (stored: unknown) => Resume | null;
  log: (line: string) => void;
  fail: (line: string) => void;
};

export type ImportRuns<Session, Resume extends ImportResumeBase> = {
  /** The import's session, once it is open: a resumed job may ask before. */
  session: (importId: string) => Promise<Session>;
  /** This import starts now, or resumes: the resume check leaves its jobs alone from here on. */
  begin: (importId: string) => void;
  /** Keeps what a resume needs, until `end`. */
  keepRecord: (record: ImportResumeBase) => void;
  opened: (importId: string, session: Session) => void;
  /** The session did not open, or the import stopped: steps still waiting for it fail. */
  failed: (importId: string, error: unknown) => void;
  /** The import is over; a quit keeps its record, so it resumes at the next start. */
  end: (importId: string, quitting: boolean) => void;
  /** Once per account: calls `run` with the import to resume and all its jobs, unless `busy` with another one. */
  resume: (userId: string, busy: () => boolean, run: (record: Resume, jobs: IngestJobRecord[]) => void) => Promise<void>;
};

export const createImportRuns = <Session, Resume extends ImportResumeBase>(options: ImportRunsOptions<Resume>): ImportRuns<Session, Resume> => {
  const { engine, app, dir, readRecord, log, fail } = options;
  const recordFile = (importId: string) => join(dir, `${importId}.json`);
  const removeRecord = (importId: string) => rmSync(recordFile(importId), { force: true });
  const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

  const slots = new Map<string, PromiseWithResolvers<Session>>();
  const slotOf = (importId: string): PromiseWithResolvers<Session> => {
    let slot = slots.get(importId);
    if (!slot) {
      slot = Promise.withResolvers<Session>();
      slot.promise.catch(() => undefined);
      slots.set(importId, slot);
    }
    return slot;
  };

  const startedHere = new Set<string>();
  let checkedFor: string | null = null;

  const drop = (jobs: readonly IngestJobRecord[], why: string) => {
    for (const job of jobs) {
      slotOf(job.groupId).reject(new Error(why));
      void engine.cancel(job.jobId, "import-not-resumed").catch(() => undefined);
    }
    if (jobs.length > 0) log(`[import] ${jobs.length} unfinished job(s) dropped: ${why}`);
  };

  return {
    session: (importId) => slotOf(importId).promise,
    begin: (importId) => void startedHere.add(importId),
    keepRecord: (record) => {
      try {
        mkdirSync(dir, { recursive: true });
        writeFileSync(recordFile(record.importId), JSON.stringify(record));
      } catch (error) {
        fail(`[import] resume record for ${record.importId} not saved, the import cannot resume after a quit: ${errorText(error)}`);
      }
    },
    opened: (importId, session) => slotOf(importId).resolve(session),
    failed: (importId, error) => slotOf(importId).reject(error),
    end: (importId, quitting) => {
      slots.delete(importId);
      if (!quitting) removeRecord(importId);
    },
    resume: async (userId, busy, run) => {
      if (checkedFor === userId) return;
      checkedFor = userId;
      const { jobs } = await engine.list({ app });
      const plan = resumePlan(
        jobs,
        app,
        userId,
        (importId) => existsSync(recordFile(importId)),
        (importId) => startedHere.has(importId),
      );
      if (startedHere.size > 0) log(`[import] resume check: ${startedHere.size} import(s) started in this run left out`);
      drop(plan.drop, "an older import, or one without its resume record");
      if (!plan.resume) return;
      const { importId } = plan.resume;
      let record: Resume | null = null;
      try {
        record = readRecord(JSON.parse(readFileSync(recordFile(importId), "utf8")));
      } catch (error) {
        fail(`[import] resume record of ${importId} unreadable: ${errorText(error)}`);
      }
      const unfinished = plan.resume.jobs.filter((job) => !isTerminalIngestJobStatus(job.status));
      if (!record || record.userId !== userId || busy()) {
        drop(unfinished, record ? "another import is running" : "its resume record is unreadable");
        removeRecord(importId);
        return;
      }
      log(`[import] job ${importId} resumed: ${unfinished.length} of ${plan.resume.jobs.length} job(s) not ended`);
      run(record, plan.resume.jobs);
    },
  };
};

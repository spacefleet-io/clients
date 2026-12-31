import crypto from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ImportResult } from "@space/library-import/importCount";
import { importJobPayload, importJobRecord, runImportJobs, stepOutput, storedOutput } from "@space/library-import/importJobs";
import type { IngestJobRecord } from "@space/runtime-jobs";
import { createEngineV2, type EngineV2, type StepHandlerCtx } from "@space/runtime-jobs-engine/engineV2";
import { createDodoImportSession, type DodoBookProbe, type DodoImportOptions, type DodoImportSession, type DodoStoredBook } from "./importer";
import { DODO_APP_ID } from "./publish";

/**
 * Each picked book of an import is one `source` job on the shared job engine, with its lanes and caps
 * (INGS-JOBS-01/02): probe → identify → extract → upload → commit (the book in the library, published).
 * `sessionFor` answers the open import session of a job's import; the desktop reopens it for jobs resumed after a
 * restart (RT-LIFE-04).
 */
export const registerDodoImportHandlers = (engine: EngineV2, sessionFor: (job: IngestJobRecord) => Promise<DodoImportSession>): void => {
  const on = (kind: string, run: (ctx: StepHandlerCtx, session: DodoImportSession, file: string) => Promise<void>) =>
    engine.registerHandler(kind, async (ctx) => {
      if (ctx.job.app !== DODO_APP_ID) throw new Error(`no ${kind} step for ${ctx.job.app} jobs here`);
      await run(ctx, await sessionFor(ctx.job), importJobPayload(ctx.job).file);
    });
  const probeOf = (ctx: StepHandlerCtx) => stepOutput<DodoBookProbe>(engine, ctx.job.jobId, "probe", "probe");

  on("probe", async (ctx, session, file) => {
    ctx.reportProgress(0, "Reading", "probe");
    ctx.emitOutputs({ probe: await session.probe(file) });
  });
  // The engine gives every source job this step; a book says what it is in its own file, read by the probe.
  on("identify", async () => {});
  on("extract", async (ctx, session, file) => {
    await session.extract(file, await probeOf(ctx));
  });
  on("upload", async (ctx, session, file) => {
    ctx.reportProgress(0, "Uploading", "upload");
    const onProgress = (fraction: number) => ctx.reportProgress(Math.round(fraction * 100), "Uploading", "upload");
    ctx.emitOutputs({ stored: await session.upload(file, await probeOf(ctx), ctx.signal, onProgress) });
  });
  on("commit", async (ctx, session, file) => {
    ctx.reportProgress(0, "Adding to the library", "commit");
    const probe = await probeOf(ctx);
    const stored = await storedOutput<DodoStoredBook | null>(engine, ctx.job.jobId, "stored", () => session.upload(file, probe, ctx.signal, () => {}));
    ctx.emitOutputs({ outcome: await session.commit(ctx.job.jobId, file, probe, stored) });
  });
};

/**
 * Runs one import on `engine` to its end: submits each picked book's job (or follows `resumed`, the jobs of an import
 * Dodo quit in the middle of, RT-LIFE-04), then publishes what is left and closes the session. Aborting `signal` (the
 * user's stop) cancels every job of the import; stopping the engine (Dodo quitting) leaves them queued for the next start.
 */
export const runDodoImport = async (input: {
  engine: EngineV2;
  session: DodoImportSession;
  userId: string;
  importId: string;
  files: readonly string[];
  signal?: AbortSignal;
  resumed?: readonly IngestJobRecord[];
}): Promise<ImportResult> => {
  const { engine, session, userId, importId, files, signal, resumed } = input;
  const now = new Date().toISOString();
  try {
    return await runImportJobs({
      engine,
      follower: {
        track: (job) => session.track(job.jobId),
        jobEnded: session.jobEnded,
        fileEnded: session.fileEnded,
        fileRetried: session.fileRetried,
      },
      jobs: resumed ?? files.map((file, index) => importJobRecord({ app: DODO_APP_ID, kind: "source", variant: null, parentJobIds: [], now, userId, importId, file, index })),
      resumed: Boolean(resumed),
      files,
      signal,
      finish: () => session.finish(signal),
    });
  } finally {
    session.close();
  }
};

/**
 * Imports picked book files into the account's Dodo library on a job engine of their own for this call (scripts and
 * tests; the desktop runs the import on its lasting engine instead, so it resumes after a restart).
 */
export const importDodoFiles = async (files: readonly string[], options: DodoImportOptions): Promise<ImportResult> => {
  options.signal?.throwIfAborted();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "dodo-import-"));
  const session = createDodoImportSession(files, options);
  const engine = createEngineV2({ dbPath: path.join(dir, "jobs.sqlite"), validateEvents: false, hostCpuCount: os.availableParallelism() });
  try {
    await session.open();
    registerDodoImportHandlers(engine, async () => session);
    await engine.start();
    return await runDodoImport({ engine, session, userId: options.userId, importId: crypto.randomUUID(), files, signal: options.signal });
  } finally {
    session.close();
    await engine.stop();
    await fs.rm(dir, { recursive: true, force: true });
  }
};

import crypto from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  importJobPayload,
  importJobRecord,
  runImportJobs,
  stepOutput,
  storedOutput,
  type ImportJobPayload,
  type ImportJobsFollower,
} from "@space/library-import/importJobs";
import type { IngestJobRecord } from "@space/runtime-jobs";
import { createEngineV2, type EngineV2, type StepHandlerCtx } from "@space/runtime-jobs-engine/engineV2";
import {
  createParrotImportSession,
  type ParrotImportOptions,
  type ParrotImportResult,
  type ParrotImportSession,
  type ParrotLightCopyMade,
  type ParrotSongProbe,
} from "./importer";
import type { ParrotStoredOriginal } from "./trackOps";

type TrackFileChunkRow = Awaited<ReturnType<ParrotImportSession["uploadLight"]>>[number];

/**
 * PAR-UP-13: each picked song of an import is two jobs on the shared job engine (the one Badger's runtime runs,
 * `@space/runtime-jobs-engine`), with the same lanes, caps and host clamp (INGS-JOBS-01/02, RT-JOBS-02):
 * - its `source` job: probe → identify → extract → upload → commit (the song in the library, published);
 * - its `format` job, variant `light` (PAR-FMT-02), child of the source job: transcode → upload → commit. Its
 *   transcode starts once the song's extract is done and its upload once the song's own upload is done
 *   (PARENT_STEP_GATE); a light copy that fails never fails its song.
 * Songs run side by side within the lane caps, so one song's lookup, encode or slow upload no longer holds the next.
 */
export const PARROT_IMPORT_APP = "parrot" as const;
export const PARROT_LIGHT_VARIANT = "light";

export type ParrotImportJobPayload = ImportJobPayload;
export const parrotImportJobPayload = importJobPayload;

/** The source job of one picked song and, when `light`, its light-copy job. */
export const parrotImportJobs = (input: { userId: string; importId: string; file: string; index: number; light: boolean; now?: string }): IngestJobRecord[] => {
  const { light, now = new Date().toISOString(), ...payload } = input;
  const source = importJobRecord({ ...payload, app: PARROT_IMPORT_APP, kind: "source", variant: null, parentJobIds: [], now });
  if (!light) return [source];
  return [source, importJobRecord({ ...payload, app: PARROT_IMPORT_APP, kind: "format", variant: PARROT_LIGHT_VARIANT, parentJobIds: [source.jobId], now })];
};

const probeOf = (engine: EngineV2, job: IngestJobRecord) =>
  stepOutput<ParrotSongProbe>(engine, job.kind === "source" ? job.jobId : (job.parentJobIds[0] ?? ""), "probe", "probe");

/**
 * Runs Parrot import steps on `engine`. `sessionFor` answers the open import session of a job's import (the desktop
 * reopens it for jobs resumed after a restart, RT-LIFE-04); `lightCopyPath` is where a job's light copy waits for its upload.
 */
export const registerParrotImportHandlers = (
  engine: EngineV2,
  sessionFor: (job: IngestJobRecord) => Promise<ParrotImportSession>,
  lightCopyPath: (job: IngestJobRecord) => string
) => {
  const fileOf = (job: IngestJobRecord) => parrotImportJobPayload(job).file;
  const on = (kind: string, run: (ctx: StepHandlerCtx, session: ParrotImportSession) => Promise<void>) =>
    engine.registerHandler(kind, async (ctx) => {
      if (ctx.job.app !== PARROT_IMPORT_APP) throw new Error(`no ${kind} step for ${ctx.job.app} jobs here`);
      await run(ctx, await sessionFor(ctx.job));
    });

  on("probe", async (ctx, session) => {
    ctx.reportProgress(0, "Reading", "probe");
    ctx.emitOutputs({ probe: await session.probe(fileOf(ctx.job)) });
  });
  on("identify", async (ctx, session) => {
    await session.identify(fileOf(ctx.job), await probeOf(engine, ctx.job));
  });
  on("extract", async (ctx, session) => {
    await session.extract(fileOf(ctx.job), await probeOf(engine, ctx.job));
  });
  on("transcode", async (ctx, session) => {
    ctx.reportProgress(0, "Making the light copy", "transcode");
    const made = await session.transcodeLight(fileOf(ctx.job), await probeOf(engine, ctx.job), lightCopyPath(ctx.job), ctx.signal);
    ctx.emitOutputs({ made });
  });
  on("upload", async (ctx, session) => {
    const probe = await probeOf(engine, ctx.job);
    if (ctx.job.kind === "source") {
      ctx.reportProgress(0, "Uploading", "upload");
      const stored = await session.upload(fileOf(ctx.job), probe, ctx.signal, (fraction) => ctx.reportProgress(Math.round(fraction * 100), "Uploading", "upload"));
      ctx.emitOutputs({ stored });
      return;
    }
    const made = await stepOutput<ParrotLightCopyMade | null>(engine, ctx.job.jobId, "transcode", "made");
    if (made) {
      ctx.reportProgress(0, "Uploading the light copy", "upload");
      ctx.emitOutputs({ chunks: await session.uploadLight(made, ctx.signal) });
    } else ctx.emitOutputs({ chunks: null });
    session.lightReady(ctx.job.jobId);
  });
  on("commit", async (ctx, session) => {
    const probe = await probeOf(engine, ctx.job);
    if (ctx.job.kind === "source") {
      ctx.reportProgress(0, "Adding to the library", "commit");
      const stored = await storedOutput<ParrotStoredOriginal | null>(engine, ctx.job.jobId, "stored", () =>
        session.upload(fileOf(ctx.job), probe, ctx.signal, () => {})
      );
      ctx.emitOutputs({ outcome: await session.commit(ctx.job.jobId, fileOf(ctx.job), probe, stored, ctx.signal) });
      return;
    }
    const made = await stepOutput<ParrotLightCopyMade | null>(engine, ctx.job.jobId, "transcode", "made");
    if (!made) {
      ctx.emitOutputs({ outcome: "none" });
      return;
    }
    ctx.reportProgress(0, "Adding the light copy", "commit");
    const chunks = await storedOutput<TrackFileChunkRow[]>(engine, ctx.job.jobId, "chunks", () => session.uploadLight(made, ctx.signal));
    await session.commitLight(ctx.job.jobId, fileOf(ctx.job), probe, made, chunks);
    ctx.emitOutputs({ outcome: "made" });
  });
};

/** The import session told of its jobs: each song's own job counts its outcome; a light copy that fails is only logged. */
const followerOf = (session: ParrotImportSession): ImportJobsFollower => ({
  track: (job) => session.track(job.jobId, { file: importJobPayload(job).file, light: job.kind === "format", parentId: job.parentJobIds[0] ?? null }),
  jobEnded: session.jobEnded,
  fileEnded: session.songEnded,
  fileRetried: session.songRetried,
  sideJobFailed: (job, message) => session.log(`[parrot-light-copy] ${importJobPayload(job).file}: light copy not made (${message}); the backfill tries again`),
});

export type ParrotImportEngineOptions = {
  /** Lane caps (`sourceCap`/`encodeCap`/`uploadCap`), as Badger's runtime defaults when omitted. */
  sourceCap?: number;
  encodeCap?: number;
  uploadCap?: number;
  /** Effective CPUs (the host clamp of the lane caps, as Badger's); omitted = `os.availableParallelism()`. */
  hostCpuCount?: number;
};

/**
 * Runs one import on `engine` to its end: submits each picked song's jobs (or follows `resumed`, the jobs of an import
 * Parrot quit in the middle of, RT-LIFE-04), tells `session` as each ends, then publishes what is left and closes the
 * session. Aborting `signal` (the user's stop) cancels every job of the import; stopping the engine (Parrot quitting)
 * does not: the jobs stay queued for the next start. The result lists files in the picked order.
 */
export const runParrotImport = async (input: {
  engine: EngineV2;
  session: ParrotImportSession;
  userId: string;
  importId: string;
  files: readonly string[];
  light: boolean;
  signal?: AbortSignal;
  resumed?: readonly IngestJobRecord[];
}): Promise<ParrotImportResult> => {
  const { engine, session, signal } = input;
  try {
    return await runImportJobs({
      engine,
      follower: followerOf(session),
      jobs: input.resumed ?? input.files.flatMap((file, index) => parrotImportJobs({ userId: input.userId, importId: input.importId, file, index, light: input.light })),
      resumed: Boolean(input.resumed),
      files: input.files,
      signal,
      finish: () => session.finish(signal),
    });
  } finally {
    session.close();
  }
};

/**
 * Imports picked audio files into the account's Parrot library (PAR-UP-01): each song's jobs run on a job engine of
 * their own for this call (the desktop runs the import on its lasting engine instead, so it resumes after a restart).
 */
export const importParrotFiles = async (
  files: readonly string[],
  options: ParrotImportOptions & { engine?: ParrotImportEngineOptions }
): Promise<ParrotImportResult> => {
  options.signal?.throwIfAborted();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "parrot-import-"));
  const sizes = await Promise.all(files.map((file) => fs.stat(file).then((stat) => stat.size, () => 0)));
  const session = createParrotImportSession(files, { ...options, sizes });
  const engine = createEngineV2({
    dbPath: path.join(dir, "jobs.sqlite"),
    validateEvents: false,
    hostCpuCount: options.engine?.hostCpuCount ?? os.availableParallelism(),
    ...(options.engine?.sourceCap ? { sourceCap: options.engine.sourceCap } : {}),
    ...(options.engine?.encodeCap ? { encodeCap: options.engine.encodeCap } : {}),
    ...(options.engine?.uploadCap ? { uploadCap: options.engine.uploadCap } : {}),
  });
  try {
    await session.open();
    registerParrotImportHandlers(engine, async () => session, (job) => path.join(dir, `${job.jobId}.light`));
    await engine.start();
    return await runParrotImport({
      engine,
      session,
      userId: options.userId,
      importId: crypto.randomUUID(),
      files,
      light: Boolean(options.makeLightCopy),
      signal: options.signal,
    });
  } finally {
    session.close();
    await engine.stop();
    await fs.rm(dir, { recursive: true, force: true });
  }
};

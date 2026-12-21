/**
 * INGS-DEDUP-01 / INGS-DEDUP-02 — the tracks the user kept ticked reach the encoder.
 *
 * The import dialog sends, per dropped file, the audio and subtitle tracks left ticked (per-kind index, `0:a:N` /
 * `0:s:N`; absent = all) and the other files of the same drop and edition. These tests follow them from the submit
 * command to the source-job payload, from the payload to `deps.extractSource`, and from the adapter to the encoder
 * (`processMediaJob` / `produceMediaOutputs`), where an empty list means "no track of that kind".
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEngineV2 } from "@space/runtime-jobs-engine/engineV2";
import type { StepHandlerCtx } from "@space/runtime-jobs-engine/engineV2";
import type { IngestJobRecord } from "@space/runtime-jobs";
import type { StoredStepRecord } from "@space/runtime-jobs-engine/stepStore";
import { registerBadgerStepHandlers, extractStepHandler } from "../src/modules/badger/steps";
import { createBadgerIngestSubmitHandler } from "../src/modules/badger/ingestSubmit";
import {
  configureBadgerStepDeps,
  __resetBadgerStepDeps,
  type BadgerStepDeps,
  type ExtractResult,
} from "../src/modules/badger/steps/deps";
import {
  buildBadgerStepDeps,
  __resetBadgerStepDepsAdapter,
  type ProcessMediaJobFn,
  type ProduceMediaOutputsFn,
} from "../src/modules/badger/steps/deps-adapter";

const ts = "2026-12-21T00:00:00.000Z";
const FILE = "/media/drop/Lantern Harbor Extended 4K.mkv";
const SIBLING = "/media/drop/Lantern Harbor Extended 1080p.mkv";

const makeJob = (payload: Record<string, unknown>): IngestJobRecord => ({
  jobId: "job-src-1",
  app: "badger",
  kind: "source",
  lane: "source",
  status: "running",
  stageCode: "running",
  stageLabel: "Running",
  progress: { mode: "fraction", completed: 0, total: 100, unit: "percent" },
  progressPct: 0,
  payload: { userId: "u1", filename: FILE, ...payload },
  outputs: {},
  errorCode: null,
  errorMessage: null,
  retryable: false,
  cancelRequested: false,
  priority: 0,
  dedupeKey: null,
  createdAt: ts,
  updatedAt: ts,
  startedAt: ts,
  finishedAt: null,
  groupId: "media-1",
  mediaId: "media-1",
  variant: null,
  parentJobIds: [],
  dismissedAt: null,
  uploadSpeedBytesPerSec: null,
});

const makeStep = (): StoredStepRecord => ({
  stepId: "job-src-1:extract",
  jobId: "job-src-1",
  ordinal: 2,
  kind: "extract",
  status: "running",
  progressPct: 0,
  errorCode: null,
  errorMessage: null,
  startedAt: ts,
  finishedAt: null,
  app: "badger",
  lane: "source",
  dependsOn: [],
  payload: {},
  outputs: {},
  createdAt: ts,
  updatedAt: ts,
});

const makeCtx = (job: IngestJobRecord, step: StoredStepRecord): StepHandlerCtx => ({
  job,
  step,
  signal: new AbortController().signal,
  reportProgress: () => {},
  emitOutputs: (out) => {
    for (const [k, v] of Object.entries(out)) (step.outputs as Record<string, unknown>)[k] = v;
  },
});

const extractResult = (): ExtractResult => ({
  jobDir: "/tmp/job-src-1",
  state: { version: 1, inputPath: FILE, userId: "u1", createdAt: ts, outputs: [], subtitles: [] },
  segmentCount: 1,
});

const stepDeps = (over: Partial<BadgerStepDeps> = {}): BadgerStepDeps =>
  ({
    probe: vi.fn(),
    identify: vi.fn(),
    extractSource: vi.fn(async () => extractResult()),
    transcodeFormat: vi.fn(),
    uploadOutputs: vi.fn(),
    commit: vi.fn(),
    ...over,
  }) as unknown as BadgerStepDeps;

const libraryDbStub = () =>
  ({ call: vi.fn(async () => null) }) as unknown as Parameters<typeof buildBadgerStepDeps>[0]["libraryDb"];

const dump = (label: string, state: Record<string, unknown>) => {
  console.info(`[import-dedup-plumbing:${label}] state=${JSON.stringify(state, null, 2)}`);
};

beforeEach(() => {
  console.info("[import-dedup-plumbing:setup] resetting badger step deps and adapter");
  __resetBadgerStepDeps();
  __resetBadgerStepDepsAdapter();
});

afterEach(() => {
  __resetBadgerStepDeps();
  __resetBadgerStepDepsAdapter();
});

describe("INGS-DEDUP-01/02 kept-track lists reach the encoder", () => {
  it("@req INGS-DEDUP-01 @req INGS-DEDUP-02 submit writes the kept-track lists and the drop's siblings on the source job", async () => {
    console.info("[import-dedup-plumbing:submit] phase=start engine");
    const engine = createEngineV2({ dbPath: ":memory:", progressThrottleMs: 0 });
    await engine.start();
    registerBadgerStepHandlers(engine);
    try {
      const handler = createBadgerIngestSubmitHandler({ engine });
      const result = await handler({
        userId: "u1",
        sources: [
          {
            filename: FILE,
            sizeMb: 4096,
            desiredFormats: [],
            hints: { mediaId: "media-1" },
            audioTrackIndexes: [1],
            subtitleTrackIndexes: [],
            dedupSiblings: [{ filename: SIBLING, height: 1080 }],
          },
          { filename: SIBLING, sizeMb: 2048, desiredFormats: [], hints: { mediaId: "media-1" } },
        ],
      });
      console.info("[import-dedup-plumbing:submit] phase=submitted, reading payloads");
      const kept = (await engine.get(result.submitted[0].sourceJobId))!.job.payload as Record<string, unknown>;
      const plain = (await engine.get(result.submitted[1].sourceJobId))!.job.payload as Record<string, unknown>;
      dump("submit", { kept, plain });
      expect(kept.audioTrackIndexes).toEqual([1]);
      expect(kept.subtitleTrackIndexes).toEqual([]);
      expect(kept.dedupSiblings).toEqual([{ filename: SIBLING, height: 1080 }]);
      // Absent = every track: the payload must not turn it into an empty list (which would mean none).
      expect(plain.audioTrackIndexes).toBeUndefined();
      expect(plain.subtitleTrackIndexes).toBeUndefined();
      expect(plain.dedupSiblings).toEqual([]);
    } finally {
      await engine.stop();
    }
  });

  it("@req INGS-DEDUP-01 extract passes the kept-track lists to deps.extractSource", async () => {
    const deps = stepDeps();
    configureBadgerStepDeps(deps);
    const step = makeStep();
    console.info("[import-dedup-plumbing:extract] phase=run extract with audio [0,2], subtitles []");
    await extractStepHandler(makeCtx(makeJob({ audioTrackIndexes: [0, 2], subtitleTrackIndexes: [] }), step));
    const arg = (deps.extractSource as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as Record<string, unknown>;
    dump("extract", { arg: { ...arg, signal: undefined }, outputs: step.outputs });
    expect(arg.audioTrackIndexes).toEqual([0, 2]);
    expect(arg.subtitleTrackIndexes).toEqual([]);
  });

  it("@req INGS-DEDUP-01 extract leaves the lists absent when the payload has none (every track)", async () => {
    const deps = stepDeps();
    configureBadgerStepDeps(deps);
    console.info("[import-dedup-plumbing:extract-absent] phase=run extract without lists");
    await extractStepHandler(makeCtx(makeJob({}), makeStep()));
    const arg = (deps.extractSource as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as Record<string, unknown>;
    dump("extract-absent", { audio: arg.audioTrackIndexes, subs: arg.subtitleTrackIndexes });
    expect(arg.audioTrackIndexes).toBeUndefined();
    expect(arg.subtitleTrackIndexes).toBeUndefined();
  });

  it("@req INGS-DEDUP-01 the adapter forwards the lists to processMediaJob; an empty list turns the kind off", async () => {
    const processMediaJob = vi.fn(async () => ({
      produced: { videoFormats: [], audioTracks: [], subtitleTracks: [] },
      encoder: "cpu",
    })) as unknown as ProcessMediaJobFn;
    const deps = buildBadgerStepDeps({
      libraryDb: libraryDbStub(),
      processMediaJob,
      resolveToken: () => "token",
      resolveLibraryKey: () => "key",
    });
    console.info("[import-dedup-plumbing:adapter-legacy] phase=extract audio [1], subtitles []");
    await deps.extractSource({
      userId: "u1",
      jobId: "job-1",
      placementId: "p1",
      inputPath: FILE,
      audioTrackIndexes: [1],
      subtitleTrackIndexes: [],
      signal: new AbortController().signal,
    });
    const arg = (processMediaJob as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as Record<string, unknown>;
    dump("adapter-legacy", {
      includeAudio: arg.includeAudio,
      audioTrackIndexes: arg.audioTrackIndexes,
      includeSubtitles: arg.includeSubtitles,
      subtitleTrackIndexes: arg.subtitleTrackIndexes,
    });
    expect(arg.includeAudio).toBe(true);
    expect(arg.audioTrackIndexes).toEqual([1]);
    expect(arg.includeSubtitles).toBe(false);
  });

  it("@req INGS-DEDUP-01 the split adapter forwards the lists to produceMediaOutputs", async () => {
    const produceMediaOutputs = vi.fn(async () => ({
      jobDir: "/tmp/job-2",
      produced: { videoFormats: [], audioTracks: [], subtitleTracks: [] },
      stateStore: { getState: () => ({ outputs: [] }) },
    })) as unknown as ProduceMediaOutputsFn;
    const deps = buildBadgerStepDeps({
      libraryDb: libraryDbStub(),
      produceMediaOutputs,
      uploadProducedMedia: vi.fn() as unknown as Parameters<typeof buildBadgerStepDeps>[0]["uploadProducedMedia"],
      resolveToken: () => "token",
      resolveLibraryKey: () => "key",
    });
    console.info("[import-dedup-plumbing:adapter-split] phase=extract audio [], subtitles [0]");
    await deps.extractSource({
      userId: "u1",
      jobId: "job-2",
      placementId: "p1",
      inputPath: FILE,
      audioTrackIndexes: [],
      subtitleTrackIndexes: [0],
      signal: new AbortController().signal,
    });
    const arg = (produceMediaOutputs as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as Record<string, unknown>;
    dump("adapter-split", {
      includeAudio: arg.includeAudio,
      includeSubtitles: arg.includeSubtitles,
      subtitleTrackIndexes: arg.subtitleTrackIndexes,
    });
    expect(arg.includeAudio).toBe(false);
    expect(arg.includeSubtitles).toBe(true);
    expect(arg.subtitleTrackIndexes).toEqual([0]);
  });
});

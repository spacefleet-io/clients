/**
 * INGS-DEDUP-01 / INGS-DEDUP-02 / INGS-EDIT-09 — the import itself drops tracks found again.
 *
 * Add to library is never held back by the dialog's check: the extract step checks the file again (same rules as
 * `badger.ingest.check_tracks`) and stores only the tracks not found again; the commit step then removes the stored
 * tracks the import replaces (more channels) and keeps the new tracks' fingerprints on the device.
 *
 * @covers apps/runtime/src/modules/badger/steps/extract.ts, commit.ts, deps-adapter.ts: checkImportTracks, applyTrackDedup
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { runFfmpeg } from "@space/ffmpeg";
import { writeScoreWav } from "@space/media-deps";
import { defaultEditionId } from "@space/shared/mediaEditions";
import type { StepHandlerCtx } from "@space/runtime-jobs-engine/engineV2";
import type { IngestJobRecord } from "@space/runtime-jobs";
import type { StoredStepRecord } from "@space/runtime-jobs-engine/stepStore";
import { commitStepHandler, extractStepHandler } from "../src/modules/badger/steps";
import {
  configureBadgerStepDeps,
  __resetBadgerStepDeps,
  type BadgerStepDeps,
  type CheckImportTracksInput,
  type CommitResult,
  type ExtractInput,
  type ExtractResult,
} from "../src/modules/badger/steps/deps";
import { buildBadgerStepDeps, __resetBadgerStepDepsAdapter } from "../src/modules/badger/steps/deps-adapter";
import { TRACK_FINGERPRINT_ANALYSIS_KIND } from "../src/modules/badger/trackDedupCheck";

const ts = "2026-12-21T00:00:00.000Z";
const MEDIA_ID = "media-lantern";
const FILE = "/media/drop/Lantern Harbor Extended 4K.mkv";
const SIBLING = "/media/drop/Lantern Harbor Extended 1080p.mkv";

type BuildOptions = Parameters<typeof buildBadgerStepDeps>[0];

const makeJob = (kind: "source" | "format", payload: Record<string, unknown>): IngestJobRecord => ({
  jobId: kind === "source" ? "job-src-1" : "job-fmt-1",
  app: "badger",
  kind,
  lane: kind,
  status: "running",
  stageCode: "running",
  stageLabel: "Running",
  progress: { mode: "fraction", completed: 0, total: 100, unit: "percent" },
  progressPct: 0,
  payload:
    kind === "source"
      ? { userId: "u1", filename: FILE, sourceQuality: "2160p", ...payload }
      : { userId: "u1", filename: FILE, variant: "720p", parentSourceJobId: "job-src-1", ...payload },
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
  groupId: MEDIA_ID,
  mediaId: MEDIA_ID,
  variant: kind === "source" ? null : "720p",
  parentJobIds: kind === "source" ? [] : ["job-src-1"],
  dismissedAt: null,
  uploadSpeedBytesPerSec: null,
});

const makeCtx = (job: IngestJobRecord, kind: "extract" | "commit"): { ctx: StepHandlerCtx; step: StoredStepRecord } => {
  const step: StoredStepRecord = {
    stepId: `${job.jobId}:${kind}`,
    jobId: job.jobId,
    ordinal: kind === "extract" ? 2 : 4,
    kind,
    status: "running",
    progressPct: 0,
    errorCode: null,
    errorMessage: null,
    startedAt: ts,
    finishedAt: null,
    app: "badger",
    lane: job.lane,
    dependsOn: [],
    payload: {},
    outputs: kind === "commit" ? { uploadResult: { produced: { videoFormats: [], audioTracks: [], subtitleTracks: [] } } } : {},
    createdAt: ts,
    updatedAt: ts,
  };
  const ctx: StepHandlerCtx = {
    job,
    step,
    signal: new AbortController().signal,
    reportProgress: () => {},
    emitOutputs: (out) => Object.assign(step.outputs, out),
  };
  return { ctx, step };
};

const extractResult = (): ExtractResult => ({
  jobDir: "/tmp/job-src-1",
  state: { version: 1, inputPath: FILE, userId: "u1", createdAt: ts, outputs: [], subtitles: [] },
  segmentCount: 1,
});

const unused = () =>
  vi.fn(async () => {
    throw new Error("not used here");
  });

const dump = (label: string, state: Record<string, unknown>) => {
  console.info(`[test] phase=${label} state=${JSON.stringify(state, null, 2)}`);
};

beforeEach(() => {
  __resetBadgerStepDeps();
  __resetBadgerStepDepsAdapter();
});
afterEach(() => {
  __resetBadgerStepDeps();
  __resetBadgerStepDepsAdapter();
});

describe("the extract step checks the dropped file again", () => {
  const depsWith = (checkImportTracks: BadgerStepDeps["checkImportTracks"]) => {
    const deps = {
      probe: unused(),
      identify: unused(),
      extractSource: vi.fn(async (_input: ExtractInput) => extractResult()),
      transcodeFormat: unused(),
      uploadOutputs: unused(),
      commit: unused(),
      checkImportTracks,
    } satisfies BadgerStepDeps;
    configureBadgerStepDeps(deps);
    return deps;
  };

  it("@req INGS-DEDUP-01 @req INGS-DEDUP-02 stores only the tracks the runtime check did not find again", async () => {
    const checkImportTracks = vi.fn(async (_input: CheckImportTracksInput) => ({
      audioTrackIndexes: [1],
      subtitleTrackIndexes: [],
      replaced: ["audio-old"],
      skippedAudio: [0],
      skippedSubtitles: [0],
    }));
    const deps = depsWith(checkImportTracks);
    const job = makeJob("source", {
      hints: { mediaId: MEDIA_ID, season: 1, episode: 2, editionId: "ed-ext" },
      audioTrackIndexes: [0, 1],
      dedupSiblings: [{ filename: SIBLING, height: 1080, audioTrackIndexes: [1], subtitleTrackIndexes: [] }],
    });
    const { ctx, step } = makeCtx(job, "extract");
    console.info("[test] phase=run extract");
    await extractStepHandler(ctx);
    const checkArg = checkImportTracks.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
    const extractArg = deps.extractSource.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
    dump("extract", { checkArg: { ...checkArg, signal: undefined }, extractArg: { ...extractArg, signal: undefined, onProgress: undefined, onLog: undefined }, outputs: step.outputs });
    expect(checkArg).toMatchObject({
      userId: "u1",
      jobId: "job-src-1",
      inputPath: FILE,
      mediaId: MEDIA_ID,
      season: 1,
      episode: 2,
      editionId: "ed-ext",
      // @req INGS-DEDUP-01: the sibling's ticks ride along, so its unticked tracks are not counted as kept there.
      siblings: [{ filename: SIBLING, height: 1080, audioTrackIndexes: [1], subtitleTrackIndexes: [] }],
      audioTrackIndexes: [0, 1],
      subtitleTrackIndexes: undefined,
    });
    expect(extractArg.audioTrackIndexes).toEqual([1]);
    expect(extractArg.subtitleTrackIndexes).toEqual([]);
    expect(step.outputs.trackDedup).toEqual({ replaced: ["audio-old"], skippedAudio: [0], skippedSubtitles: [0] });
  });

  it("@req INGS-DEDUP-01 a new edition is checked against the drop's other files only", async () => {
    const checkImportTracks = vi.fn(async (_input: CheckImportTracksInput) => ({ replaced: [], skippedAudio: [], skippedSubtitles: [] }));
    depsWith(checkImportTracks);
    const job = makeJob("source", {
      hints: { mediaId: MEDIA_ID, editionId: "ed-new", newEdition: { name: "Extended", durationSeconds: 9000 } },
    });
    await extractStepHandler(makeCtx(job, "extract").ctx);
    const checkArg = checkImportTracks.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
    dump("new-edition", { editionId: checkArg.editionId, season: checkArg.season, siblings: checkArg.siblings });
    expect(checkArg.editionId).toBeNull();
    expect(checkArg.season).toBeNull();
    expect(checkArg.siblings).toEqual([]);
  });

  it("@req INGS-DEDUP-01 a failed check never fails the import: the user's ticks are stored as sent", async () => {
    const warn = vi.spyOn(console, "warn");
    const deps = depsWith(vi.fn(async () => {
      throw new Error("ffprobe exploded");
    }));
    const { ctx, step } = makeCtx(makeJob("source", { hints: { mediaId: MEDIA_ID }, audioTrackIndexes: [0], subtitleTrackIndexes: [1] }), "extract");
    await extractStepHandler(ctx);
    const extractArg = deps.extractSource.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
    dump("check-failed", { audio: extractArg.audioTrackIndexes, subs: extractArg.subtitleTrackIndexes, outputs: step.outputs });
    expect(extractArg.audioTrackIndexes).toEqual([0]);
    expect(extractArg.subtitleTrackIndexes).toEqual([1]);
    expect(step.outputs.trackDedup).toBeUndefined();
    expect(warn.mock.calls.some((args) => String(args[0]).startsWith("[import-dedup] "))).toBe(true);
    warn.mockRestore();
  });
});

describe("the commit step settles the replaced tracks after the file is in", () => {
  const depsFor = (order: string[]) => {
    const deps = {
      probe: unused(),
      identify: unused(),
      extractSource: unused(),
      transcodeFormat: unused(),
      uploadOutputs: unused(),
      commit: vi.fn(async (): Promise<CommitResult> => {
        order.push("commit");
        return { fileId: "file-new", formatIds: ["fmt-new"], episodeId: "ep-2" };
      }),
      markMediaPlayable: vi.fn(async () => {
        order.push("playable");
      }),
      replaceStoredVersion: vi.fn(async (formatId: string) => {
        order.push(`replace:${formatId}`);
      }),
      applyTrackDedup: vi.fn(async () => {
        order.push("dedup");
      }),
      lookupParentSourceFileId: vi.fn(async () => "file-new"),
    } satisfies BadgerStepDeps;
    configureBadgerStepDeps(deps);
    return deps;
  };

  it("@req INGS-DEDUP-01 removes the replaced stored tracks only after the new file is committed", async () => {
    const order: string[] = [];
    const deps = depsFor(order);
    await commitStepHandler(makeCtx(makeJob("source", { hints: { mediaId: MEDIA_ID, replaceFormatId: "fmt-old" } }), "commit").ctx);
    dump("commit", { order, args: deps.applyTrackDedup.mock.calls });
    expect(order).toEqual(["commit", "playable", "replace:fmt-old", "dedup"]);
    expect(deps.applyTrackDedup).toHaveBeenCalledWith({
      userId: "u1",
      jobId: "job-src-1",
      mediaId: MEDIA_ID,
      fileId: "file-new",
      episodeId: "ep-2",
    });
  });

  it("@req INGS-DEDUP-01 a format job settles nothing (its parent did)", async () => {
    const order: string[] = [];
    const deps = depsFor(order);
    await commitStepHandler(makeCtx(makeJob("format", { hints: { mediaId: MEDIA_ID } }), "commit").ctx);
    dump("commit-format", { order });
    expect(deps.applyTrackDedup).not.toHaveBeenCalled();
  });
});

// The shipped bundle (ffmpeg and mpv on PATH, as in CI): the score is written as WAV (the bundle has no audio source
// filter) and the fingerprint decodes with mpv (the bundle's ffmpeg cannot write raw PCM).
const runs = (command: string, flag: string) => spawnSync(command, [flag], { stdio: "ignore" }).status === 0;
const mediaAvailable = runs("ffmpeg", "-version") && runs("mpv", "--version");
const SRT = "1\n00:00:01,000 --> 00:00:03,000\nThe harbor lights are out.\n\n2\n00:00:05,000 --> 00:00:07,500\nThen we sail at dawn.\n";

describe.skipIf(!mediaAvailable)("the runtime's import check and commit settle (shipped ffmpeg and mpv)", () => {
  let root = "";
  const file = (name: string) => join(root, name);
  const objects = new Map<string, Buffer>();
  const STORED_FILE_ID = "file-1080";

  beforeAll(async () => {
    console.info("[test] phase=fixtures start");
    root = mkdtempSync(join(tmpdir(), "sf-import-dedup-steps-"));
    writeFileSync(file("en.srt"), SRT);
    writeScoreWav(file("score1.wav"), { seed: 1, seconds: 40, layout: "stereo" });
    writeScoreWav(file("score1-51.wav"), { seed: 1, seconds: 40, layout: "5.1" });
    writeScoreWav(file("score3.wav"), { seed: 3, seconds: 40, layout: "stereo" });
    const ff = (args: string[]) => runFfmpeg(["-y", "-v", "error", ...args]);
    await ff(["-i", file("score1.wav"), "-ac", "2", "-c:a", "aac", "-b:a", "128k", file("stored-en.mp4")]);
    // Video + English stereo (same score as stored) + French stereo (another score) + English SRT.
    await ff([
      "-f", "lavfi", "-i", "color=c=navy:s=320x240:d=40:r=10",
      "-i", file("score1.wav"),
      "-i", file("score3.wav"),
      "-i", file("en.srt"),
      "-map", "0:v", "-map", "1:a", "-map", "2:a", "-map", "3:s",
      "-c:v", "libx264", "-preset", "ultrafast", "-ac", "2", "-c:a", "aac", "-c:s", "srt",
      "-metadata:s:a:0", "language=eng", "-metadata:s:a:1", "language=fre", "-metadata:s:s:0", "language=eng",
      file("Lantern Harbor 720p.mkv"),
    ]);
    await ff([
      "-f", "lavfi", "-i", "color=c=navy:s=320x240:d=40:r=10",
      "-i", file("score1-51.wav"),
      "-map", "0:v", "-map", "1:a",
      "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", "-b:a", "448k", "-metadata:s:a:0", "language=eng",
      file("Lantern Harbor Surround.mkv"),
    ]);
    // The whole stored .mp4 rides as the init piece; its one chunk is empty (appending it changes nothing).
    objects.set("keys/audio-en-init", readFileSync(file("stored-en.mp4")));
    objects.set("keys/audio-en-c1", Buffer.alloc(0));
    objects.set("keys/sub-en.srt", Buffer.from(SRT));
    process.env.SF_TRANSCODE_DIR = join(root, "transcode");
    console.info("[test] phase=fixtures done", { root });
  }, 120_000);

  afterAll(() => {
    delete process.env.SF_TRANSCODE_DIR;
    if (root) rmSync(root, { recursive: true, force: true });
  });

  const details = (extraAudio: Array<Record<string, unknown>> = []) => ({
    id: MEDIA_ID,
    files: [{ id: STORED_FILE_ID, filename: "Lantern Harbor 1080p.mkv", season: null, episode: null, desiredFormats: [], editionId: null }],
    episodes: [],
    audioTracks: [
      {
        id: "audio-en",
        mediaId: MEDIA_ID,
        fileId: STORED_FILE_ID,
        episodeId: null,
        language: "en",
        label: "English Stereo",
        isDefault: true,
        source: "embedded",
        codec: "aac",
        initKey: "keys/audio-en-init",
        initSize: null,
        durationSeconds: 40,
        totalSize: null,
        chunks: [{ key: "keys/audio-en-c1", size: 10, index: 0 }],
      },
      ...extraAudio,
    ],
    subtitleTracks: [
      {
        id: "sub-en",
        mediaId: MEDIA_ID,
        fileId: STORED_FILE_ID,
        episodeId: null,
        language: "en",
        label: "English",
        objectKey: "keys/sub-en.srt",
        format: "srt",
        isDefault: false,
        source: "embedded",
      },
    ],
  });

  const makeDeps = (current: () => ReturnType<typeof details>) => {
    const calls: Array<[string, unknown[]]> = [];
    const skipRows: Array<{ id: string; mediaId: string; episodeId: string | null; kind: string; payload: unknown }> = [];
    const call = vi.fn(async (method: string, args: unknown[] = []) => {
      calls.push([method, args]);
      if (method === "getMediaDetails") return current();
      if (method === "listSkipAnalysis") return skipRows.filter((row) => row.mediaId === args[0] && (!args[1] || row.kind === args[1]));
      if (method === "upsertSkipAnalysis") {
        const existing = skipRows.find((row) => row.mediaId === args[0] && row.episodeId === args[1] && row.kind === args[2]);
        if (existing) existing.payload = args[3];
        else skipRows.push({ id: `row-${skipRows.length}`, mediaId: String(args[0]), episodeId: (args[1] as string | null) ?? null, kind: String(args[2]), payload: args[3] });
        return null;
      }
      if (method === "removeAudioTrack") return null;
      if (method === "getMediaObjectKeys") return ["keys/audio-new-init"];
      throw new Error(`unexpected libraryDb call ${method}`);
    });
    const deleteStorageKeys = vi.fn(async (_token: string, keys: string[]) => ({ deleted: keys.length, reclaimedBytes: 0 }));
    const deps = buildBadgerStepDeps({
      libraryDb: { call } as unknown as BuildOptions["libraryDb"],
      processMediaJob: vi.fn() as unknown as BuildOptions["processMediaJob"],
      resolveToken: () => "token",
      resolveLibraryKey: () => "library-key",
      resolveActiveUserId: () => "u1",
      downloadAndDecryptObject: vi.fn(async (_token: string, key: string) => {
        const bytes = objects.get(key);
        if (!bytes) throw new Error(`no object ${key}`);
        return bytes;
      }) as unknown as BuildOptions["downloadAndDecryptObject"],
      deleteStorageKeys: deleteStorageKeys as unknown as BuildOptions["deleteStorageKeys"],
    });
    return { deps, calls, skipRows, deleteStorageKeys };
  };

  const checkInput = (jobId: string, inputPath: string) => ({
    userId: "u1",
    jobId,
    inputPath,
    mediaId: MEDIA_ID,
    season: null,
    episode: null,
    editionId: defaultEditionId(MEDIA_ID, null, null),
    siblings: [],
    audioOverrides: [],
    subtitleOverrides: [],
    signal: new AbortController().signal,
  });

  it("@req INGS-DEDUP-01 @req INGS-DEDUP-02 drops the English stereo and the SRT found again, keeps the French track", async () => {
    const { deps } = makeDeps(() => details());
    console.info("[test] phase=check same-stereo");
    const result = await deps.checkImportTracks!(checkInput("job-same", file("Lantern Harbor 720p.mkv")));
    const saved = JSON.parse(readFileSync(join(root, "transcode", "u1", "job-same", "track-dedup.json"), "utf8"));
    dump("same-stereo", { result, saved });
    expect(result.audioTrackIndexes).toEqual([1]);
    expect(result.subtitleTrackIndexes).toEqual([]);
    expect(result.skippedAudio).toEqual([0]);
    expect(result.skippedSubtitles).toEqual([0]);
    expect(result.replaced).toEqual([]);
    expect(saved.keptAudioIndexes).toEqual([1]);
  }, 60_000);

  it("@req INGS-DEDUP-01 a sound the user unticked on the better version of the drop stays with this file", async () => {
    const { deps } = makeDeps(() => details());
    const newTitle = (jobId: string, siblingAudio?: number[]) => ({
      ...checkInput(jobId, file("Lantern Harbor 720p.mkv")),
      mediaId: null,
      editionId: null,
      siblings: [{ filename: file("Lantern Harbor Surround.mkv"), height: 240, ...(siblingAudio ? { audioTrackIndexes: siblingAudio } : {}) }],
    });
    console.info("[test] phase=sibling all ticked");
    const shared = await deps.checkImportTracks!(newTitle("job-sibling-all"));
    console.info("[test] phase=sibling english unticked");
    const own = await deps.checkImportTracks!(newTitle("job-sibling-unticked", []));
    dump("sibling-ticks", { shared, own });
    // The 5.1 version keeps the English sound when it stores it…
    expect(shared.skippedAudio).toEqual([0]);
    expect(shared.audioTrackIndexes).toEqual([1]);
    // …and when the user unticked it there, this file keeps its own copy.
    expect(own.skippedAudio).toEqual([]);
    expect(own.audioTrackIndexes).toBeUndefined();
  }, 60_000);

  it("@req INGS-DEDUP-01 a resumed extract reuses the first check so its outputs stay consistent", async () => {
    const jobDir = join(root, "transcode", "u1", "job-resumed");
    mkdirSync(jobDir, { recursive: true });
    writeFileSync(
      join(jobDir, "track-dedup.json"),
      JSON.stringify({ keptAudioIndexes: [0], keptSubtitleIndexes: null, replacedAudioTrackIds: [], skippedAudio: [1], skippedSubtitles: [], height: 240, audio: {} })
    );
    const { deps, calls } = makeDeps(() => details());
    const result = await deps.checkImportTracks!(checkInput("job-resumed", file("Lantern Harbor 720p.mkv")));
    dump("resumed", { result, calls: calls.map(([m]) => m) });
    expect(result.audioTrackIndexes).toEqual([0]);
    expect(result.subtitleTrackIndexes).toBeUndefined();
    expect(result.skippedAudio).toEqual([1]);
    expect(calls).toEqual([]);
  });

  it("@req INGS-DEDUP-01 a 5.1 track replaces the stored stereo: removed after commit, pieces deleted, fingerprints moved", async () => {
    let afterCommit = false;
    const newTrack = {
      id: "audio-new",
      mediaId: MEDIA_ID,
      fileId: "file-new",
      episodeId: null,
      language: "en",
      label: "English 5.1",
      isDefault: false,
      source: "embedded",
      codec: "aac",
      initKey: "keys/audio-new-init",
      initSize: null,
      durationSeconds: 40,
      totalSize: null,
      chunks: [],
    };
    const { deps, calls, skipRows, deleteStorageKeys } = makeDeps(() => details(afterCommit ? [newTrack] : []));
    console.info("[test] phase=check surround");
    const result = await deps.checkImportTracks!(checkInput("job-surround", file("Lantern Harbor Surround.mkv")));
    dump("surround-check", { result });
    expect(result.replaced).toEqual(["audio-en"]);
    expect(result.audioTrackIndexes).toBeUndefined();
    expect(result.skippedAudio).toEqual([]);

    // The extract would have written its outputs; the commit reads which stored track each one became.
    const jobDir = join(root, "transcode", "u1", "job-surround");
    writeFileSync(
      join(jobDir, "job_state.json"),
      JSON.stringify({
        version: 1,
        inputPath: file("Lantern Harbor Surround.mkv"),
        userId: "u1",
        createdAt: ts,
        outputs: [{ id: "audio-0", kind: "audio", init: { key: "keys/audio-new-init", uploaded: true }, segments: [] }],
        subtitles: [],
      })
    );
    afterCommit = true;
    console.info("[test] phase=apply surround");
    await deps.applyTrackDedup!({ userId: "u1", jobId: "job-surround", mediaId: MEDIA_ID, fileId: "file-new", episodeId: null });
    const row = skipRows.find((r) => r.kind === TRACK_FINGERPRINT_ANALYSIS_KIND);
    dump("surround-apply", { calls: calls.map(([m, a]) => [m, a[0]]), deleted: deleteStorageKeys.mock.calls, row });
    expect(calls).toContainEqual(["removeAudioTrack", ["audio-en"]]);
    expect(deleteStorageKeys).toHaveBeenCalledWith("token", ["keys/audio-en-init", "keys/audio-en-c1"]);
    expect(row?.payload).toMatchObject({ version: 1, tracks: { "audio-new": { channels: 6, height: 240 } } });
    expect(row?.payload).not.toMatchObject({ tracks: { "audio-en": expect.anything() } });
    expect(existsSync(join(jobDir, "track-dedup.json"))).toBe(true);
  }, 60_000);
});

/**
 * @req PLAY-SUBGET-14[badger-desktop]
 * @req LIB-FMT-02[ci]
 *
 * The source video's frame rate (probed at ingest, persisted on the
 * `video-source` output of job_state.json) reaches `linkFileToMedia`, so the
 * library's `media_files.frame_rate` can rank subtitles by fps. Commit reads the
 * produced media it resolved (cache, else disk), not `input.produced`, which the
 * step engine never sets.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as joinPath } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetBadgerStepDepsAdapter,
  buildBadgerStepDeps,
  recoverProducedMediaFromState,
  type ProcessMediaJobFn,
} from "../src/modules/badger/steps/deps-adapter";

const ORIGINAL_TRANSCODE_DIR = process.env.SF_TRANSCODE_DIR;
let scratchDir = "";

const videoSourceOutput = (frameRate: number | null) => ({
  id: "video-source",
  kind: "video",
  segmentSeconds: 12,
  outputDir: "/tmp/jobs/j1/outputs/video-source",
  init: { path: "/tmp/init-0.mp4", key: "shards/dev/init-1080p", uploaded: true, sizeBytes: 2963, checksum: "abcd" },
  segments: [
    { path: "/tmp/seg-00001.m4s", startSeconds: 0, uploaded: true, key: "shards/dev/seg-1", sizeBytes: 6_031_960, checksum: "ef01" },
  ],
  quality: "1080p",
  codec: "h264",
  durationSeconds: 60,
  encodingComplete: true,
  codecString: "avc1.640028",
  frameRate,
});

const recordingLibraryDb = () => {
  const calls: Array<{ method: string; args: unknown }> = [];
  const libraryDb = {
    call: vi.fn(async (method: string, args: unknown) => {
      calls.push({ method, args });
      if (method === "getMediaDetails") return { id: "media-1", title: "Movie", type: "movie" };
      if (method === "linkFileToMedia") return "file-1";
      if (method === "addMediaFormat") return "fmt-1";
      return null;
    }),
  } as unknown as Parameters<typeof buildBadgerStepDeps>[0]["libraryDb"];
  return { libraryDb, calls };
};

const linkOptions = (calls: Array<{ method: string; args: unknown }>) => {
  const link = calls.find((c) => c.method === "linkFileToMedia");
  return (link?.args as unknown[] | undefined)?.[4];
};

beforeEach(() => {
  __resetBadgerStepDepsAdapter();
  scratchDir = mkdtempSync(joinPath(tmpdir(), "commit-frame-rate-"));
  process.env.SF_TRANSCODE_DIR = scratchDir;
});

afterEach(() => {
  __resetBadgerStepDepsAdapter();
  if (ORIGINAL_TRANSCODE_DIR === undefined) delete process.env.SF_TRANSCODE_DIR;
  else process.env.SF_TRANSCODE_DIR = ORIGINAL_TRANSCODE_DIR;
  rmSync(scratchDir, { recursive: true, force: true });
});

describe("commit records the source frame rate on the library file", () => {
  it("disk-recovered job state carries the probed fps into linkFileToMedia", async () => {
    const jobDir = joinPath(scratchDir, "u1", "j1");
    mkdirSync(jobDir, { recursive: true });
    writeFileSync(
      joinPath(jobDir, "job_state.json"),
      JSON.stringify({
        version: 1,
        inputPath: "/tmp/movie.mkv",
        userId: "u1",
        createdAt: "2026-12-09T00:00:00.000Z",
        outputs: [videoSourceOutput(23.976)],
        subtitles: [],
      }),
    );

    const recovered = recoverProducedMediaFromState("u1", "j1");
    const { libraryDb, calls } = recordingLibraryDb();
    const deps = buildBadgerStepDeps({
      libraryDb,
      processMediaJob: vi.fn(async () => {
        throw new Error("processMediaJob must not run on the disk path");
      }) as unknown as ProcessMediaJobFn,
      resolveToken: () => "tok",
      resolveLibraryKey: () => "lk",
    });
    await deps.commit({
      userId: "u1",
      jobId: "j1",
      mediaId: "media-1",
      filename: "movie.mkv",
      scope: "source",
      signal: new AbortController().signal,
    });
    console.info(
      "[commit-frame-rate] phase.disk",
      JSON.stringify({ recoveredFrameRate: recovered?.frameRate, linkOptions: linkOptions(calls) }),
    );

    expect(recovered?.frameRate).toBe(23.976);
    expect(linkOptions(calls)).toEqual({ originalSizeBytes: null, frameRate: 23.976, fileId: "j1", editionId: null, newEdition: null });
  });

  it("cached produced media from extract carries fps and original size into linkFileToMedia", async () => {
    const { libraryDb, calls } = recordingLibraryDb();
    const processMediaJob = vi.fn(async () => ({
      produced: {
        videoFormats: [
          {
            quality: "1080p",
            codec: "h264",
            codecString: "avc1.640028",
            durationSeconds: 60,
            initKey: "shards/dev/init-1080p",
            initSizeBytes: 2963,
            chunks: [{ key: "shards/dev/seg-1", sizeBytes: 6_031_960, startSeconds: 0 }],
          },
        ],
        audioTracks: [],
        subtitleTracks: [],
        chapters: [],
        originalSizeBytes: 7_000_000,
        frameRate: 25,
      },
    })) as unknown as ProcessMediaJobFn;
    const deps = buildBadgerStepDeps({
      libraryDb,
      processMediaJob,
      resolveToken: () => "tok",
      resolveLibraryKey: () => "lk",
    });
    const signal = new AbortController().signal;
    await deps.extractSource({
      userId: "u1",
      jobId: "j1",
      inputPath: "/tmp/movie.mkv",
      placementId: "placement-1",
      signal,
    } as Parameters<typeof deps.extractSource>[0]);
    await deps.commit({ userId: "u1", jobId: "j1", mediaId: "media-1", filename: "movie.mkv", scope: "source", signal });
    console.info("[commit-frame-rate] phase.cache", JSON.stringify({ linkOptions: linkOptions(calls) }));

    expect(linkOptions(calls)).toEqual({ originalSizeBytes: 7_000_000, frameRate: 25, fileId: "j1", editionId: null, newEdition: null });
  });
});

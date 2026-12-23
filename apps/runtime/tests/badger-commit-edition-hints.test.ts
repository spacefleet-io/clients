/**
 * @req INGS-EDIT-01[runtime]
 *
 * The import's edition and Replace choices ride on the source job's hints: the commit files the dropped file in the
 * edition it named (made when new), and removes the stored version it replaces only once the file is committed and
 * playable. A format job, which adds a quality to its parent's file, carries neither.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commitStepHandler } from "../src/modules/badger/steps";
import {
  configureBadgerStepDeps,
  __resetBadgerStepDeps,
  type BadgerStepDeps,
  type CommitResult,
} from "../src/modules/badger/steps/deps";
import { buildBadgerStepDeps } from "../src/modules/badger/steps/deps-adapter";
import type { StepHandlerCtx } from "@space/runtime-jobs-engine/engineV2";
import type { IngestJobRecord } from "@space/runtime-jobs";
import type { StoredStepRecord } from "@space/runtime-jobs-engine/stepStore";
import type { ProducedMedia } from "@space/ingest-core/mediaProcessor";

const ts = "2026-01-01T00:00:00.000Z";

const produced = (quality: string): ProducedMedia => ({
  videoFormats: [
    {
      quality,
      codec: "h264",
      codecString: "avc1.640028",
      initKey: `k:${quality}:init`,
      initSize: 100,
      durationSeconds: 10_680,
      totalSize: 250_000,
      chunks: [{ key: `k:${quality}:1`, sizeBytes: 25_000, startSeconds: 0 }],
      chapters: [],
    },
  ],
  audioTracks: [],
  subtitleTracks: [],
});

const job = (kind: "source" | "format", hints: Record<string, unknown>): IngestJobRecord => ({
  jobId: kind === "source" ? "src-extended" : "fmt-360p",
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
      ? { userId: "u1", filename: "/tmp/Movie.Extended.mkv", sourceQuality: "1080p", hints }
      : { userId: "u1", filename: "/tmp/Movie.Extended.mkv", variant: "360p", parentSourceJobId: "src-extended", hints },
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
  variant: kind === "source" ? null : "360p",
  parentJobIds: kind === "source" ? [] : ["src-extended"],
  dismissedAt: null,
  uploadSpeedBytesPerSec: null,
});

const ctxFor = (record: IngestJobRecord): StepHandlerCtx => {
  const step: StoredStepRecord = {
    stepId: `${record.jobId}:commit`,
    jobId: record.jobId,
    ordinal: 4,
    kind: "commit",
    status: "running",
    progressPct: 0,
    errorCode: null,
    errorMessage: null,
    startedAt: ts,
    finishedAt: null,
    app: "badger",
    lane: record.lane,
    dependsOn: [],
    payload: {},
    outputs: { uploadResult: { produced: produced("1080p") } },
    createdAt: ts,
    updatedAt: ts,
  };
  return {
    job: record,
    step,
    signal: new AbortController().signal,
    reportProgress: () => {},
    emitOutputs: (out) => Object.assign(step.outputs, out),
  };
};

const unused = () => vi.fn(async () => {
  throw new Error("not used by the commit step");
});

const stepDeps = (order: string[]) => {
  const deps = {
    probe: unused(),
    identify: unused(),
    extractSource: unused(),
    transcodeFormat: unused(),
    uploadOutputs: unused(),
    commit: vi.fn(async (): Promise<CommitResult> => {
      order.push("commit");
      return { fileId: "src-extended", formatIds: ["fmt-row"] };
    }),
    markMediaPlayable: vi.fn(async () => {
      order.push("playable");
    }),
    replaceStoredVersion: vi.fn(async (formatId: string) => {
      order.push(`replace:${formatId}`);
    }),
    lookupParentSourceFileId: vi.fn(async () => "src-extended"),
  } satisfies BadgerStepDeps;
  configureBadgerStepDeps(deps);
  return deps;
};

const newEdition = { name: "Extended", durationSeconds: 10_680 };

beforeEach(() => __resetBadgerStepDeps());
afterEach(() => __resetBadgerStepDeps());

describe("the commit step carries the import's edition and Replace choices", () => {
  it("files the source in the edition it named, then removes the replaced version once the file is playable", async () => {
    const order: string[] = [];
    const deps = stepDeps(order);

    await commitStepHandler(ctxFor(job("source", { mediaId: "media-1", editionId: "ed-ext", newEdition, replaceFormatId: "old-1080p" })));

    expect(deps.commit).toHaveBeenCalledWith(expect.objectContaining({ scope: "source", editionId: "ed-ext", newEdition }));
    expect(order).toEqual(["commit", "playable", "replace:old-1080p"]);
  });

  it("files the source in the title's unnamed edition and replaces nothing when the import named neither", async () => {
    const order: string[] = [];
    const deps = stepDeps(order);

    await commitStepHandler(ctxFor(job("source", { mediaId: "media-1" })));

    expect(deps.commit).toHaveBeenCalledWith(expect.objectContaining({ editionId: null, newEdition: null }));
    expect(deps.replaceStoredVersion).not.toHaveBeenCalled();
  });

  it("keeps a format job out of both: its quality joins its parent's file and replaces nothing", async () => {
    const order: string[] = [];
    const deps = stepDeps(order);

    await commitStepHandler(ctxFor(job("format", { mediaId: "media-1", editionId: "ed-ext", newEdition, replaceFormatId: "old-1080p" })));

    expect(deps.commit).toHaveBeenCalledWith(expect.objectContaining({ scope: "format", editionId: null, newEdition: null }));
    expect(deps.replaceStoredVersion).not.toHaveBeenCalled();
  });

  it("does not remove the stored version when the commit fails, so a failed import never costs a version", async () => {
    const order: string[] = [];
    const deps = stepDeps(order);
    deps.commit.mockRejectedValueOnce(new Error("LIBRARY_DB_WRITE_FAILED"));

    await expect(
      commitStepHandler(ctxFor(job("source", { mediaId: "media-1", replaceFormatId: "old-1080p" })))
    ).rejects.toThrow("LIBRARY_DB_WRITE_FAILED");
    expect(deps.replaceStoredVersion).not.toHaveBeenCalled();
  });
});

describe("the runtime's library writes carry the edition and Replace", () => {
  it("links the file into the named edition and replaces through the library", async () => {
    const calls: Array<[string, unknown[]]> = [];
    const libraryDb = {
      call: vi.fn(async (method: string, args: unknown[] = []) => {
        calls.push([method, args]);
        if (method === "getMediaDetails") return { id: "media-1", files: [], formats: [] };
        if (method === "linkFileToMedia") return "src-extended";
        if (method === "addMediaFormat") return "fmt-row";
        return null;
      }),
    } as unknown as Parameters<typeof buildBadgerStepDeps>[0]["libraryDb"];
    const deps = buildBadgerStepDeps({
      libraryDb,
      processMediaJob: vi.fn() as unknown as Parameters<typeof buildBadgerStepDeps>[0]["processMediaJob"],
    });

    await deps.commit({
      userId: "u1",
      jobId: "src-extended",
      mediaId: "media-1",
      filename: "/tmp/Movie.Extended.mkv",
      scope: "source",
      editionId: "ed-ext",
      newEdition,
      produced: produced("1080p"),
      sourceQuality: "1080p",
      signal: new AbortController().signal,
    });
    await deps.replaceStoredVersion?.("old-1080p");

    const link = calls.find(([method]) => method === "linkFileToMedia");
    expect(link?.[1][4]).toEqual(expect.objectContaining({ fileId: "src-extended", editionId: "ed-ext", newEdition }));
    expect(calls).toContainEqual(["replaceStoredVersion", ["old-1080p"]]);
  });

  it("@req STOR-PLACE-10[runtime] @bugfix @regression-proof deletes the replaced version's stored pieces, and a failed delete keeps the import", async () => {
    const order: string[] = [];
    const libraryDb = {
      call: vi.fn(async (method: string) => {
        order.push(method);
        return method === "replaceStoredVersion" ? ["old/init", "old/seg-1"] : null;
      }),
    } as unknown as Parameters<typeof buildBadgerStepDeps>[0]["libraryDb"];
    const deleteStorageKeys = vi.fn(async (_token: string, keys: string[]) => {
      order.push("deleteStorageKeys");
      return { deleted: keys.length, reclaimedBytes: 10 };
    });
    const deps = buildBadgerStepDeps({
      libraryDb,
      processMediaJob: vi.fn() as unknown as Parameters<typeof buildBadgerStepDeps>[0]["processMediaJob"],
      resolveToken: () => "token",
      resolveActiveUserId: () => "u1",
      deleteStorageKeys,
    });

    await deps.replaceStoredVersion?.("old-1080p");
    console.info("[replace-frees-pieces]", JSON.stringify({ order, calls: deleteStorageKeys.mock.calls }));
    expect(order).toEqual(["replaceStoredVersion", "deleteStorageKeys"]);
    expect(deleteStorageKeys).toHaveBeenCalledWith("token", ["old/init", "old/seg-1"]);

    deleteStorageKeys.mockRejectedValueOnce(new Error("storage unreachable"));
    await expect(Promise.resolve(deps.replaceStoredVersion?.("old-1080p"))).resolves.toBeUndefined();
  });
});

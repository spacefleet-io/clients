/**
 * @test-id badger-commit-stale-upload
 * @level unit
 * @req STOR-PLACE-06[runtime]
 * @bugfix @regression-proof
 *
 * Why this exists: a job can sit between its upload and its commit for longer than the leftover grace (paused, or the
 * computer asleep). Another device's clean-up then sees pieces no title uses and deletes them, and the commit would
 * record a film whose pieces are gone. The commit checks an old upload again, and re-sends what is missing, first.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UPLOAD_RECHECK_AFTER_MS } from "@space/shared/storageLeftovers";
import type { StepHandlerCtx } from "@space/runtime-jobs-engine/engineV2";
import { commitStepHandler } from "../src/modules/badger/steps";
import { __resetBadgerStepDeps, configureBadgerStepDeps, type BadgerStepDeps } from "../src/modules/badger/steps/deps";

const PLACEMENT = "11111111-2222-4333-8444-555555555555";
const HOUR = 60 * 60 * 1000;
const produced = (name: string) => ({ videoFormats: [], audioTracks: [], subtitleTracks: [], name });

const ctxWith = (uploadedAt: number | undefined) =>
  ({
    job: {
      jobId: "src-1",
      kind: "source",
      mediaId: "media-1",
      parentJobIds: [],
      payload: { userId: "u1", token: "tok", filename: "/tmp/Coco.mkv", sourceQuality: "1080p", placementId: PLACEMENT },
    },
    step: { outputs: { uploadResult: { produced: produced("first upload"), ...(uploadedAt ? { uploadedAt } : {}) } } },
    signal: new AbortController().signal,
    reportProgress: () => {},
    reportLog: () => {},
    emitOutputs: () => {},
  }) as unknown as StepHandlerCtx;

const wire = () => {
  const deps = {
    uploadOutputs: vi.fn(async () => ({ produced: produced("checked again"), uploadedKeys: [] })),
    commit: vi.fn(async () => ({ fileId: "file-1", formatIds: [] })),
  };
  configureBadgerStepDeps(deps as unknown as BadgerStepDeps);
  return deps;
};

beforeEach(() => __resetBadgerStepDeps());
afterEach(() => __resetBadgerStepDeps());

describe("commit of an upload that waited", () => {
  it("checks an old upload again under the same placement and commits what the check returns", async () => {
    const deps = wire();
    await commitStepHandler(ctxWith(Date.now() - UPLOAD_RECHECK_AFTER_MS - HOUR));
    console.info("[commit-stale-upload] old", JSON.stringify(deps.commit.mock.calls));
    expect(deps.uploadOutputs).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "u1", jobId: "src-1", token: "tok", scope: "source", placementId: PLACEMENT })
    );
    expect(deps.commit).toHaveBeenCalledWith(expect.objectContaining({ produced: produced("checked again") }));
  });

  it.each([
    ["recent", HOUR],
    ["recorded by an older version, without a time", null],
  ])("commits an upload %s as it is", async (_label, age) => {
    const deps = wire();
    await commitStepHandler(ctxWith(age === null ? undefined : Date.now() - age));
    expect(deps.uploadOutputs).not.toHaveBeenCalled();
    expect(deps.commit).toHaveBeenCalledWith(expect.objectContaining({ produced: produced("first upload") }));
  });

  it("commits nothing when the check fails", async () => {
    const deps = wire();
    deps.uploadOutputs.mockRejectedValueOnce(new Error("gateway unreachable"));
    await expect(commitStepHandler(ctxWith(Date.now() - UPLOAD_RECHECK_AFTER_MS - HOUR))).rejects.toThrow("gateway unreachable");
    expect(deps.commit).not.toHaveBeenCalled();
  });
});

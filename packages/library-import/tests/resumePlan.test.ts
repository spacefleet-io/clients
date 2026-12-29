/**
 * @test-id LIBRARY-IMPORT-RESUME-PLAN-001
 * @level unit (which import an app resumes at its start)
 * @covers packages/library-import/src/importJobs.ts
 * @why INGS-RESUME-01 / PAR-UP-13: an import cut short by the app closing resumes at the next start from its jobs; one
 *   started since the app opened is never taken for a leftover.
 */
import type { IngestJobRecord } from "@space/runtime-jobs";
import { describe, expect, it } from "bun:test";
import { resumePlan } from "../src/importJobs";

const SUITE = "[import-resume-plan]";

const job = (patch: Partial<IngestJobRecord> & { index: number; importId?: string; userId?: string }): IngestJobRecord => {
  const { index, importId = "imp-1", userId = "u1", ...rest } = patch;
  return {
    jobId: `${importId}-${rest.kind ?? "source"}-${index}`,
    app: "parrot",
    kind: "source",
    lane: "source",
    status: "queued",
    stageCode: "queued",
    progressPct: 0,
    errorMessage: null,
    createdAt: `2026-11-26T01:00:0${index % 10}.000Z`,
    groupId: importId,
    payload: { userId, importId, file: `/music/${index}.m4a`, index },
    ...rest,
  } as IngestJobRecord;
};

describe("LIBRARY-IMPORT-RESUME-PLAN-001 the import resumed at start", () => {
  // @req PAR-UP-13
  it("resumes the newest unfinished import of this account that has its record, and drops the others", () => {
    const jobs = [
      job({ index: 0, importId: "old", status: "queued", createdAt: "2026-11-25T10:00:00.000Z" }),
      job({ index: 0, importId: "new", status: "succeeded", createdAt: "2026-11-26T10:00:00.000Z" }),
      job({ index: 1, importId: "new", status: "running", createdAt: "2026-11-26T10:00:00.000Z" }),
      job({ index: 0, importId: "done", status: "succeeded" }),
      job({ index: 0, importId: "other", userId: "u2", status: "queued" }),
      job({ index: 0, importId: "badger", app: "badger", status: "queued" }),
    ];
    const plan = resumePlan(jobs, "parrot", "u1", (importId) => importId !== "missing", () => false);
    console.info(SUITE, "plan", { resume: plan.resume?.importId, drop: plan.drop.map((one) => one.jobId) });
    expect(plan.resume?.importId).toBe("new");
    expect(plan.resume?.jobs.map((one) => one.jobId)).toEqual(["new-source-0", "new-source-1"]);
    expect(plan.drop.map((one) => one.jobId)).toEqual(["old-source-0"]);

    const noRecord = resumePlan(jobs, "parrot", "u1", (importId) => importId === "nothing", () => false);
    expect(noRecord.resume).toBeNull();
    expect(noRecord.drop.map((one) => one.jobId).sort()).toEqual(["new-source-1", "old-source-0"]);
  });

  // @req PAR-UP-13
  // @bugfix parrot-desktop-e2e windows run 59146 (window-drop.e2e.test.ts:116): the first library load came 12 s after
  // the sign-in, after the user had confirmed an import; the resume check took that running import for one left by a
  // quit and cancelled its two songs ("0 added · 2 failed").
  it("never resumes or drops the import this run of the app started", () => {
    const jobs = [
      job({ index: 0, importId: "left", status: "queued", createdAt: "2026-11-25T10:00:00.000Z" }),
      job({ index: 0, importId: "live", status: "running", createdAt: "2026-11-26T10:00:00.000Z" }),
      job({ index: 1, importId: "live", status: "queued", createdAt: "2026-11-26T10:00:00.000Z" }),
    ];
    const plan = resumePlan(jobs, "parrot", "u1", () => true, (importId) => importId === "live");
    console.info(SUITE, "plan with a live import", { resume: plan.resume?.importId, drop: plan.drop.map((one) => one.jobId) });
    expect(plan.resume?.importId).toBe("left");
    expect(plan.resume?.jobs.map((one) => one.jobId)).toEqual(["left-source-0"]);
    expect(plan.drop).toEqual([]);

    const onlyLive = resumePlan(jobs.slice(1), "parrot", "u1", () => true, (importId) => importId === "live");
    expect(onlyLive.resume).toBeNull();
    expect(onlyLive.drop).toEqual([]);
  });
});

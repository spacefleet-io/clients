/**
 * @test-id LIBRARY-IMPORT-RUNS-001
 * @level unit (real files in a temporary folder; the job engine's list and cancel are faked)
 * @covers packages/library-import/src/importRuns.ts
 * @why INGS-RESUME-01 / PAR-UP-13: an import the app quit in the middle of resumes at the next start with what its user
 *   had decided, and one that ended or cannot resume leaves no job running and no record behind.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IngestJobRecord } from "@space/runtime-jobs";
import { createImportRuns, type ImportResumeBase } from "../src/importRuns";

type Resume = ImportResumeBase & { files: string[] };

const job = (importId: string, index: number, status: IngestJobRecord["status"]) =>
  ({
    jobId: `${importId}-${index}`,
    app: "dodo",
    status,
    createdAt: `2026-12-29T01:00:0${index}.000Z`,
    groupId: importId,
    payload: { userId: "u1", importId, file: `/books/${index}.epub`, index },
  }) as unknown as IngestJobRecord;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "import-runs-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** One start of the app: the records in `dir` and the engine's jobs are what outlives it. */
const start = (jobs: IngestJobRecord[]) => {
  const cancelled: string[] = [];
  const runs = createImportRuns<string, Resume>({
    engine: {
      list: async () => ({ jobs }) as never,
      cancel: async (jobId: string) => void cancelled.push(jobId) as never,
    },
    app: "dodo",
    dir,
    readRecord: (stored) => (stored && typeof stored === "object" && "files" in stored ? (stored as Resume) : null),
    log: (line) => console.info("[LIBRARY-IMPORT-RUNS-001]", line),
    fail: (line) => console.info("[LIBRARY-IMPORT-RUNS-001] failure:", line),
  });
  const resumed: Array<{ record: Resume; jobs: string[] }> = [];
  const resume = (busy = false) => runs.resume("u1", () => busy, (record, own) => resumed.push({ record, jobs: own.map((entry) => entry.jobId) }));
  return { runs, cancelled, resumed, resume };
};
const record: Resume = { importId: "imp", userId: "u1", files: ["/books/0.epub", "/books/1.epub"] };

describe("LIBRARY-IMPORT-RUNS-001 imports across a quit", () => {
  // @req PAR-UP-13
  it("resumes the import a quit cut short, with its record and all its jobs, once", async () => {
    const before = start([]);
    before.runs.begin("imp");
    before.runs.keepRecord(record);
    before.runs.end("imp", true);

    const after = start([job("imp", 0, "succeeded"), job("imp", 1, "queued")]);
    await after.resume();
    await after.resume();
    expect(after.resumed).toEqual([{ record, jobs: ["imp-0", "imp-1"] }]);
    expect(after.cancelled).toEqual([]);
  });

  it("gives a resumed job its session once it opens, and an error when it does not", async () => {
    const { runs } = start([]);
    const waiting = runs.session("imp");
    runs.opened("imp", "open session");
    expect(await waiting).toBe("open session");
    const refused = runs.session("other");
    runs.failed("other", new Error("offline"));
    expect(refused).rejects.toThrow("offline");
  });

  it("forgets the record of an import that ended", () => {
    const { runs } = start([]);
    runs.keepRecord(record);
    runs.end("imp", false);
    expect(readdirSync(dir)).toEqual([]);
  });

  it("leaves an import started since the app opened alone", async () => {
    const app = start([job("imp", 0, "queued")]);
    app.runs.begin("imp");
    app.runs.keepRecord(record);
    await app.resume();
    expect(app.resumed).toEqual([]);
    expect(app.cancelled).toEqual([]);
  });

  it("drops the waiting jobs of an import it cannot resume: record unreadable, or another import running", async () => {
    writeFileSync(join(dir, "imp.json"), "{ cut");
    const unreadable = start([job("imp", 0, "succeeded"), job("imp", 1, "queued")]);
    const step = unreadable.runs.session("imp");
    await unreadable.resume();
    expect(unreadable.cancelled).toEqual(["imp-1"]);
    expect(step).rejects.toThrow("unreadable");
    expect(readdirSync(dir)).toEqual([]);

    unreadable.runs.keepRecord(record);
    const busy = start([job("imp", 1, "queued")]);
    await busy.resume(true);
    expect(busy.resumed).toEqual([]);
    expect(busy.cancelled).toEqual(["imp-1"]);
  });
});

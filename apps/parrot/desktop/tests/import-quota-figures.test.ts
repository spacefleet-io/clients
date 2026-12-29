/**
 * @test-id PARROT-DESKTOP-IMPORT-QUOTA-FIGURES-001
 * @level unit (main's import quota figures: the jobs engine's records are given)
 * @why A Free 20 GB account imported far more than 20 GB (2026-12-13): the check at the import's confirm must count
 *   what this computer still has to upload from earlier imports (the server does not see it yet).
 */
import { describe, expect, it } from "vitest";
import type { IngestJobRecord } from "@space/runtime-jobs";
import { parrotImportJobs, parrotLightCopyBytes } from "@space/parrot-ingest";
import { pendingImportBytes } from "../src/main/importQuota";

const SUITE = "[parrot-import-quota-figures]";
const USER = "user-1";

const jobsOf = (file: string, index: number, patch: Partial<IngestJobRecord> = {}, userId = USER): IngestJobRecord[] =>
  parrotImportJobs({ userId, importId: "import-1", file, index, light: true, now: "2026-12-13T10:00:00.000Z" }).map((job) => ({ ...job, ...patch }));

const SIZES: Record<string, number> = { "/m/a.flac": 30_000_000, "/m/b.flac": 20_000_000, "/m/c.flac": 10_000_000, "/m/d.flac": 5_000_000 };
const DURATIONS: Record<string, number> = { "/m/a.flac": 200_000, "/m/b.flac": 100_000 };
const deps = {
  userId: USER,
  sizeOf: async (file: string) => SIZES[file] ?? null,
  durationOf: (file: string) => DURATIONS[file] ?? null,
};

describe("Parrot desktop main: the import quota figures", () => {
  it("@req PAR-QUOTA-01 counts the unfinished imports' songs and light copies still to upload, and nothing of finished or other accounts' jobs", async () => {
    const queued = jobsOf("/m/a.flac", 0);
    const [runningSource, runningLight] = jobsOf("/m/b.flac", 1);
    const running = [
      { ...runningSource, status: "running" as const, progress: { mode: "fraction" as const, completed: 25, total: 100, unit: "percent" as const } },
      runningLight,
    ];
    const done = jobsOf("/m/c.flac", 2, { status: "succeeded" });
    const otherAccount = jobsOf("/m/d.flac", 3, {}, "user-2");
    const pending = await pendingImportBytes([...queued, ...running, ...done, ...otherAccount], deps);
    console.info(SUITE, "pending", JSON.stringify(pending));
    const expected = 30_000_000 + parrotLightCopyBytes(200_000) + 20_000_000 * 0.75 + parrotLightCopyBytes(100_000);
    expect(pending.bytes).toBe(Math.round(expected));
    expect(pending.songs).toBe(2);
    expect(pending.lightCopies).toBe(2);
    expect(pending.unknownDurations).toBe(0);
  });

  it("@req PAR-QUOTA-01 a light copy whose song length main no longer knows counts nothing and is reported", async () => {
    const pending = await pendingImportBytes(jobsOf("/m/c.flac", 0), deps);
    console.info(SUITE, "unknown length", JSON.stringify(pending));
    expect(pending.bytes).toBe(10_000_000);
    expect(pending.unknownDurations).toBe(1);
  });
});

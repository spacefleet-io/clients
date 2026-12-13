/**
 * @test-id PARROT-DESKTOP-IMPORT-QUOTA-FIGURES-001
 * @level unit (main's import quota figures: the jobs engine's records and the storage read are given)
 * @why A Free 20 GB account imported far more than 20 GB (2026-12-13): the check at the import's confirm must count
 *   what this computer still has to upload from earlier imports (the server does not see it yet), and read the
 *   account's storage again once when the first read fails.
 */
import { describe, expect, it } from "vitest";
import type { IngestJobRecord } from "@space/runtime-jobs";
import type { AccountStorageSummary } from "@space/shared/api";
import { parrotImportJobs } from "@space/parrot-ingest";
import { pendingImportBytes, readImportStorage } from "../src/main/importQuota";
import { parrotLightCopyBytes } from "../src/shared/importQuota";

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

const STORAGE: AccountStorageSummary = {
  plan: "free",
  storageAddonCount: 0,
  limitBytes: 20_000_000_000,
  usedBytes: 1_000,
  reservedBytes: 0,
  usageRatio: 0,
  warningLevel: "ok",
  apps: [],
  lastReconciledAt: null,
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

  it("@req PAR-QUOTA-01 the light copy is 64 kbps Opus over the song's length, none without a length", () => {
    console.info(SUITE, "light copy of 3 min", parrotLightCopyBytes(180_000));
    expect(parrotLightCopyBytes(180_000)).toBe(1_440_000);
    expect(parrotLightCopyBytes(null)).toBe(0);
  });

  it("@req PAR-QUOTA-01 the storage read is tried once more after a failure, and each failure is reported with its attempt", async () => {
    const failures: Array<{ attempt: number; error: string }> = [];
    let calls = 0;
    const once = await readImportStorage(
      async () => {
        calls += 1;
        if (calls === 1) throw new Error("fetch failed");
        return STORAGE;
      },
      (attempt, error) => failures.push({ attempt, error: String(error) }),
    );
    console.info(SUITE, "second attempt", JSON.stringify({ once, failures }));
    expect(once).toEqual({ ok: true, storage: STORAGE });
    expect(failures).toEqual([{ attempt: 1, error: "Error: fetch failed" }]);

    const twice = await readImportStorage(
      async () => {
        throw new Error("fetch failed");
      },
      (attempt, error) => failures.push({ attempt, error: String(error) }),
    );
    console.info(SUITE, "both attempts", JSON.stringify({ twice, failures }));
    expect(twice.ok).toBe(false);
    expect(failures.map((failure) => failure.attempt)).toEqual([1, 1, 2]);
  });
});

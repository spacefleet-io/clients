/**
 * The runtime jobs file is written by a worker thread behind an in-memory copy
 * (#7661, `packages/runtime-jobs-engine/src/jobsFileWriter.ts`). These tests
 * check what the file holds, with a second plain connection to it.
 *
 * @req RT-JOBS-08
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IngestJobRecord } from "@space/runtime-jobs";
import {
  createSqliteRuntimeJobsStore,
  openRuntimeJobsStore,
  type RuntimeJobsStore,
  type SqliteRuntimeJobsStore,
} from "@space/runtime-jobs-engine/sqliteStore";
import { createSqliteEventLogDeps } from "@space/runtime-jobs-engine/sqliteEventLogDeps";

const job = (jobId: string): IngestJobRecord => ({
  jobId,
  app: "badger",
  kind: "source",
  lane: "source",
  status: "queued",
  stageCode: "queued",
  stageLabel: "Queued",
  progress: { mode: "fraction", completed: 0, total: 100, unit: "percent" },
  progressPct: 0,
  payload: { userId: "u1" },
  outputs: {},
  errorCode: null,
  errorMessage: null,
  retryable: false,
  cancelRequested: false,
  priority: 0,
  dedupeKey: null,
  createdAt: "2026-12-27T10:00:00.000Z",
  updatedAt: "2026-12-27T10:00:00.000Z",
  startedAt: null,
  finishedAt: null,
  groupId: "g1",
  mediaId: jobId,
  variant: null,
  parentJobIds: [],
  dismissedAt: null,
  uploadSpeedBytesPerSec: null,
});

const event = (jobId: string) => ({
  jobId,
  channel: "runtime.jobs",
  event: "runtime.jobs.progress",
  payloadJson: "{}",
  createdAt: "2026-12-27T10:00:00.000Z",
});

let dir = "";
let dbPath = "";
let store: RuntimeJobsStore | null = null;
let disk: SqliteRuntimeJobsStore | null = null;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "jobs-file-writer-"));
  dbPath = join(dir, "runtime_jobs.db");
});

afterEach(async () => {
  disk?.close();
  await store?.close();
  disk = null;
  store = null;
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

describe("runtime jobs file writer", () => {
  it("has a write in the file once flush() resolves, and reads it back after a reopen", async () => {
    store = await openRuntimeJobsStore(dbPath);
    store.upsertJob(job("a"));
    await store.flush();
    disk = createSqliteRuntimeJobsStore(dbPath);
    expect(disk.getJob("a")?.jobId).toBe("a");

    store.upsertJob(job("b"));
    await store.close();
    store = await openRuntimeJobsStore(dbPath);
    expect(store.listJobs().map((j) => j.jobId).sort()).toEqual(["a", "b"]);
  });

  it("gives an event the same id in memory and in the file, and never reuses a trimmed one", async () => {
    store = await openRuntimeJobsStore(dbPath);
    store.upsertJob(job("a"));
    const log = createSqliteEventLogDeps(store.db);
    const first = log.insert(event("a"));
    const second = log.insert(event("a"));
    store.db.prepare("DELETE FROM runtime_job_events;").run();
    await store.close();

    store = await openRuntimeJobsStore(dbPath);
    const third = createSqliteEventLogDeps(store.db).insert(event("a"));
    expect([second.eventId, third.eventId]).toEqual([first.eventId + 1, first.eventId + 2]);
    await store.flush();
    disk = createSqliteRuntimeJobsStore(dbPath);
    expect(disk.db.prepare("SELECT event_id FROM runtime_job_events;").all()).toEqual([
      expect.objectContaining({ event_id: third.eventId }),
    ]);
  });

  it("writes nothing of a rolled-back transaction", async () => {
    store = await openRuntimeJobsStore(dbPath);
    store.upsertJob(job("a"));
    const log = createSqliteEventLogDeps(store.db);
    store.db.exec("BEGIN");
    log.insert({ ...event("a"), event: "rolled-back" });
    store.db.exec("ROLLBACK");
    log.insert({ ...event("a"), event: "kept" });
    await store.flush();
    disk = createSqliteRuntimeJobsStore(dbPath);
    expect(createSqliteEventLogDeps(disk.db).selectAfter(0, 10).map((e) => e.event)).toEqual(["kept"]);
  });

  /** Real waits: another connection holds the lock past SQLite's 5 s busy timeout. */
  it("keeps working while the file refuses writes, and saves them in order afterwards", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const infos = vi.spyOn(console, "info").mockImplementation(() => {});
    store = await openRuntimeJobsStore(dbPath);
    disk = createSqliteRuntimeJobsStore(dbPath);
    disk.db.exec("BEGIN IMMEDIATE");
    store.upsertJob(job("a"));
    await store.flush();
    expect(errors.mock.calls.flat().filter((l) => String(l).includes("write_failing"))).toHaveLength(1);

    // The app still gets answers, and flush() does not hold it up.
    store.upsertJob({ ...job("a"), priority: 7 });
    store.upsertJob(job("b"));
    await store.flush();
    expect(store.getJob("a")?.priority).toBe(7);
    expect(disk.listJobs()).toEqual([]);

    disk.db.exec("ROLLBACK");
    await vi.waitFor(() => expect(disk?.listJobs()).toHaveLength(2), { timeout: 8_000 });
    expect(disk.getJob("a")?.priority).toBe(7);
    expect(infos.mock.calls.flat().some((l) => String(l).includes("write_recovered"))).toBe(true);
  }, 30_000);

  it("rejects when the file cannot be opened", async () => {
    await expect(openRuntimeJobsStore(join(dir, "missing", "runtime_jobs.db"))).rejects.toThrow(/open/i);
  });
});

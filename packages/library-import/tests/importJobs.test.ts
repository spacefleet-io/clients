/**
 * @test-id LIBRARY-IMPORT-JOBS-001
 * @level unit (the job engine is faked)
 * @covers packages/library-import/src/importJobs.ts
 * @why UX-JOBS-02: stopping an import keeps what was sent and ends it as "Cancelled". The files it had not reached did
 *   not fail, so its card never says "1285 failed". STOR-PLACE-06: pieces sent long before their row is added may have been
 *   cleaned away meanwhile, so the file is sent again instead of adding a book that never opens.
 */
import { describe, expect, it } from "bun:test";
import type { IngestJobRecord } from "@space/runtime-jobs";
import type { EngineV2 } from "@space/runtime-jobs-engine/engineV2";
import { createImportCount } from "../src/importCount";
import { importJobPayload, importJobRecord, runImportJobs, storedOutput } from "../src/importJobs";

const files = ["/books/0.epub", "/books/1.epub", "/books/2.epub"];

/** Jobs end only when the test says so, or when they are cancelled. */
const fakeEngine = () => {
  const jobs = new Map<string, IngestJobRecord>();
  const submitted = Promise.withResolvers<void>();
  const listeners = new Set<(event: { event: string; jobId: string }) => void>();
  const end = (jobId: string, status: "succeeded" | "failed" | "cancelled", errorMessage: string | null = null) => {
    const job = jobs.get(jobId)!;
    if (job.status !== "queued") return;
    jobs.set(jobId, { ...job, status, errorMessage });
    for (const listener of listeners) listener({ event: `runtime.jobs.${status}`, jobId });
  };
  const engine = {
    submit: async (job: IngestJobRecord) => {
      if (jobs.set(job.jobId, job).size === files.length) submitted.resolve();
    },
    get: async (jobId: string) => {
      const job = jobs.get(jobId);
      return job && { job, steps: job.status === "succeeded" ? [{ kind: "commit", outputs: { outcome: "imported" } }] : [] };
    },
    cancel: async (jobId: string) => end(jobId, "cancelled"),
    subscribe: (listener: (event: { event: string; jobId: string }) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as unknown as EngineV2;
  return { engine, end, submitted: submitted.promise };
};

const start = (signal: AbortSignal) => {
  const { engine, end, submitted } = fakeEngine();
  const count = createImportCount(files, { sizes: [10, 10, 10] });
  const jobs = files.map((file, index) =>
    importJobRecord({ app: "dodo", variant: null, parentJobIds: [], kind: "source", now: "2026-12-31T08:00:00.000Z", userId: "u1", importId: "imp", file, index })
  );
  let ended = 0;
  const two = Promise.withResolvers<void>();
  const running = runImportJobs({
    engine,
    jobs,
    files,
    resumed: false,
    signal,
    follower: { track: () => undefined, jobEnded: () => void ended++, fileEnded: (file, outcome) => {
      count.ended(file, outcome);
      if (count.progress().done === 2) two.resolve();
    }, fileRetried: count.retried },
    finish: async () => count.result,
  });
  return { count, running, submitted, twoCounted: two.promise, endedJobs: () => ended, end: (index: number, ...how: ["succeeded" | "failed" | "cancelled", string?]) => end(jobs.find((job) => importJobPayload(job).index === index)!.jobId, ...how) };
};

describe("LIBRARY-IMPORT-JOBS-001 counting an import's files", () => {
  // @req UX-JOBS-02
  it("leaves the files a stop never reached out of the failures, and keeps the ones that ended before it", async () => {
    const stop = new AbortController();
    const { count, running, end, endedJobs, submitted, twoCounted } = start(stop.signal);
    await submitted;
    end(0, "succeeded");
    end(1, "failed", "not an EPUB file");
    await twoCounted;
    stop.abort();
    await expect(running).rejects.toThrow();
    expect(count.progress()).toMatchObject({ done: 2, imported: 1, failed: 1, bytesDone: 20 });
    expect(count.result.failed).toEqual([{ file: files[1]!, error: "not an EPUB file" }]);
    expect(endedJobs()).toBe(3);
  });

  it("still counts a job something else cancelled, so the import ends", async () => {
    const { running, end, submitted } = start(new AbortController().signal);
    await submitted;
    end(0, "succeeded");
    end(1, "succeeded");
    end(2, "cancelled");
    expect(await running).toMatchObject({ imported: [files[0], files[1]], failed: [{ file: files[2], error: "cancelled" }] });
  });
});

describe("LIBRARY-IMPORT-JOBS-001 what an upload stored, at the time its row is added", () => {
  const stored = async (hoursAgo: number | null, value: unknown) => {
    const startedAt = hoursAgo === null ? undefined : new Date(Date.now() - hoursAgo * 60 * 60 * 1000).toISOString();
    const engine = { get: async () => ({ steps: [{ kind: "upload", startedAt, outputs: { stored: value } }] }) } as unknown as EngineV2;
    return storedOutput<unknown>(engine, "job", "stored", async () => "sent again");
  };

  it("takes a recent upload as it is, sends an old one again, and never sends what there is nothing to add for", async () => {
    expect(await stored(1, "first")).toBe("first");
    expect(await stored(30, "first")).toBe("sent again");
    expect(await stored(null, "first")).toBe("sent again");
    expect(await stored(30, null)).toBeNull();
  });
});

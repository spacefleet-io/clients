/**
 * @test-id SHARED-ARTWORK-RETRY-001
 * @bugfix
 * @regression-proof
 * @level unit
 * @req UX-WAIT-05
 * @why Chris 2026-12-08, on a train with an unstable connection: some posters (Baron Noir, The Odyssey, Les Choristes)
 *   stayed on their fallback for good on Badger desktop and phone while the others loaded. One failed read was final.
 *   A failed read is now tried again with growing waits, and a picture with none to show is not read again.
 */
import { describe, expect, it } from "vitest";
import {
  ARTWORK_RETRY_BACKOFF_MS,
  artworkRetryWaitMs,
  readArtworkWithRetry,
  type ArtworkRetryMiss,
  type ArtworkRetryTimers,
} from "../src/artworkRetry";

const log = (phase: string, data?: unknown) =>
  console.info(`[artwork-retry] ${phase}${data === undefined ? "" : ` ${JSON.stringify(data)}`}`);

/** Timers the test fires by hand, so no real wait runs. */
const manualTimers = () => {
  const queue: { id: number; ms: number; callback: () => void }[] = [];
  let next = 0;
  const timers: ArtworkRetryTimers = {
    set: (callback, ms) => {
      next += 1;
      queue.push({ id: next, ms, callback });
      return next;
    },
    clear: (handle) => {
      const at = queue.findIndex((entry) => entry.id === handle);
      if (at >= 0) queue.splice(at, 1);
    },
  };
  const flush = async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  };
  const fireNext = async () => {
    await flush();
    const entry = queue.shift();
    if (!entry) throw new Error("no wait pending");
    entry.callback();
    await flush();
    return entry.ms;
  };
  return { timers, queue, fireNext, flush };
};

describe("[@bugfix][@regression-proof] a picture whose read failed is read again (UX-WAIT-05)", () => {
  it("shows the picture once a later read gets through, after telling the tile about the miss", async () => {
    const { timers, fireNext } = manualTimers();
    const misses: ArtworkRetryMiss[] = [];
    let reads = 0;
    const run = readArtworkWithRetry(
      async () => {
        reads += 1;
        if (reads === 1) throw new Error("Failed to fetch");
        return "blob:poster";
      },
      { timers, onMiss: (miss) => misses.push(miss) },
    );
    const waited = await fireNext();
    const url = await run.done;
    log("recovered", { reads, waited, misses: misses.map((m) => ({ attempt: m.attempt, waitMs: m.waitMs })) });
    expect(url).toBe("blob:poster");
    expect(reads).toBe(2);
    expect(waited).toBe(ARTWORK_RETRY_BACKOFF_MS[0]);
    expect(misses).toHaveLength(1);
    expect(misses[0]).toMatchObject({ attempt: 1, waitMs: ARTWORK_RETRY_BACKOFF_MS[0] });
  });

  it("waits longer after each failure, then reads once a minute with no limit on the tries", async () => {
    // A fixed count of tries is rejected by UX-WAIT-05: an outage on a train outlasts it.
    const { timers, fireNext } = manualTimers();
    let reads = 0;
    const run = readArtworkWithRetry(
      async () => {
        reads += 1;
        if (reads <= 30) throw new Error("network down");
        return "blob:poster";
      },
      { timers },
    );
    const waits: number[] = [];
    for (let i = 1; i <= 30; i += 1) waits.push(await fireNext());
    const url = await run.done;
    log("kept-reading", { reads, waits });
    expect(url).toBe("blob:poster");
    expect(reads).toBe(31);
    expect(waits.slice(0, ARTWORK_RETRY_BACKOFF_MS.length)).toEqual([...ARTWORK_RETRY_BACKOFF_MS]);
    expect(new Set(waits.slice(ARTWORK_RETRY_BACKOFF_MS.length))).toEqual(new Set([60_000]));
    expect(waits).toEqual(Array.from({ length: 30 }, (_, i) => artworkRetryWaitMs(i + 1)));
  });

  it("does not read again when there is no picture to show", async () => {
    const { timers, queue, flush } = manualTimers();
    let reads = 0;
    const run = readArtworkWithRetry(
      async () => {
        reads += 1;
        return null;
      },
      { timers },
    );
    expect(await run.done).toBeNull();
    await flush();
    expect(reads).toBe(1);
    expect(queue).toHaveLength(0);
  });

  it("stops at once when cancelled during a wait: no further read, no wait left behind", async () => {
    const { timers, queue, flush } = manualTimers();
    let reads = 0;
    const run = readArtworkWithRetry(
      async () => {
        reads += 1;
        throw new Error("timeout");
      },
      { timers },
    );
    await flush();
    expect(queue).toHaveLength(1);
    run.cancel();
    expect(await run.done).toBeNull();
    log("cancelled", { reads, pendingWaits: queue.length });
    expect(reads).toBe(1);
    expect(queue).toHaveLength(0);
  });
});

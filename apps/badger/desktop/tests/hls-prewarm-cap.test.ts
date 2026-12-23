import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type HlsPrewarmResult, type PrewarmLog, prewarmWithinBudget } from "../src/renderer/src/lib/playbackPrelaunch";

/**
 * @bugfix @regression-proof
 *
 * Commit ede80b62 capped the HLS prewarm at 2 s: uncapped, a slow storage tunnel chunk fetch stalled the launch
 * before mpv spawned (up to ~60 s between "click Resume" and the window hiding behind mpv). Past the budget the launch
 * goes on and mpv fetches the cold chunks itself.
 *
 * @bugfix hls-prewarm-budget-reported-as-fault (Bugsink BADGER-DESKTOP-3, 2026-12-09): the overrun is the designed
 * slow-link path, but it logged at warn, and since REL-LOG-06 (0.1.149) every warning line opens a Bugsink issue and
 * an alert. It logs at info now; a prewarm that throws still warns.
 *
 * These tests run the real `prewarmWithinBudget` the engine's `loadStream` calls.
 */

const PREWARM_BUDGET_MS = 2000;
const TAG = "[hls-prewarm-cap]";

type LogCall = { level: "info" | "warn"; fields: Record<string, unknown>; message: string };

const recordingLog = () => {
  const calls: LogCall[] = [];
  return {
    calls,
    log: {
      info: (fields: Record<string, unknown>, message: string) => calls.push({ level: "info", fields, message }),
      warn: (fields: Record<string, unknown>, message: string) => calls.push({ level: "warn", fields, message }),
    },
    dump: (label: string) => console.error(`${TAG}:${label} log calls=${JSON.stringify(calls)}`),
  };
};

const resolvesAfter = (ms: number, result: HlsPrewarmResult) => {
  const { promise, resolve } = Promise.withResolvers<HlsPrewarmResult>();
  setTimeout(() => resolve(result), ms);
  return promise;
};

const run = (prewarm: () => Promise<HlsPrewarmResult>, log: PrewarmLog, isOfflineSource = false) =>
  prewarmWithinBudget({
    prewarm,
    budgetMs: PREWARM_BUDGET_MS,
    isOfflineSource,
    logFields: { sessionId: "s1", startSeconds: 120 },
    log,
    startedAtMs: Date.now(),
  });

describe("@bugfix @regression-proof HLS prewarm cap (PREWARM_BUDGET_MS = 2000 ms)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("fast prewarm: answers with its result, logged at info", async () => {
    const rec = recordingLog();
    console.info(`${TAG}:fast prewarm answers at 50 ms, budget ${PREWARM_BUDGET_MS} ms`);
    const pending = run(() => resolvesAfter(50, { warmedKeys: ["vi", "vs", "ai", "as"], missedKeys: [], elapsedMs: 50 }), rec.log);
    await vi.advanceTimersByTimeAsync(60);
    const result = await pending;
    try {
      expect(result).toEqual({ sourceUnreachable: false });
      expect(rec.calls).toEqual([
        expect.objectContaining({ level: "info", message: "loadStream: hls prewarm complete", fields: expect.objectContaining({ warmed: 4, missed: 0 }) }),
      ]);
    } catch (err) {
      rec.dump("fast");
      throw err;
    }
  });

  it("slow prewarm: the launch goes on at the budget, and the overrun is an info line, never a warning (BADGER-DESKTOP-3)", async () => {
    const rec = recordingLog();
    console.info(`${TAG}:slow prewarm answers at 60000 ms, budget ${PREWARM_BUDGET_MS} ms`);
    let settled = false;
    const pending = run(() => resolvesAfter(60_000, { warmedKeys: [], missedKeys: ["vi"], elapsedMs: 60_000 }), rec.log).then((r) => {
      settled = true;
      return r;
    });
    await vi.advanceTimersByTimeAsync(PREWARM_BUDGET_MS - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    const result = await pending;
    try {
      // A timeout is not "unreachable": the server may be up but slow, a valid cold launch.
      expect(result).toEqual({ sourceUnreachable: false });
      expect(rec.calls.filter((c) => c.level === "warn")).toEqual([]);
      expect(rec.calls).toEqual([
        expect.objectContaining({
          level: "info",
          message: "loadStream: hls prewarm exceeded budget — proceeding (mpv fetches the cold chunks itself)",
          fields: expect.objectContaining({ sessionId: "s1", startSeconds: 120, budgetMs: PREWARM_BUDGET_MS }),
        }),
      ]);
    } catch (err) {
      rec.dump("slow");
      throw err;
    }
  });

  it("a prewarm that warmed nothing and missed something marks the source unreachable, except an offline source", async () => {
    const rec = recordingLog();
    const nothing = { warmedKeys: [], missedKeys: ["vi"], elapsedMs: 30 };
    const streamed = run(() => resolvesAfter(30, nothing), rec.log, false);
    const offline = run(() => resolvesAfter(30, nothing), rec.log, true);
    await vi.advanceTimersByTimeAsync(40);
    try {
      expect(await streamed).toEqual({ sourceUnreachable: true });
      expect(await offline).toEqual({ sourceUnreachable: false });
    } catch (err) {
      rec.dump("unreachable");
      throw err;
    }
  });

  it("a prewarm that throws is still a warning and the launch goes on cold", async () => {
    const rec = recordingLog();
    console.info(`${TAG}:reject prewarm rejects with tunnel_dead`);
    const result = await run(() => Promise.reject(new Error("tunnel_dead")), rec.log);
    try {
      expect(result).toEqual({ sourceUnreachable: false });
      expect(rec.calls).toEqual([
        expect.objectContaining({ level: "warn", message: "loadStream: hls prewarm failed (proceeding with cold launch)", fields: expect.objectContaining({ error: "tunnel_dead" }) }),
      ]);
    } catch (err) {
      rec.dump("reject");
      throw err;
    }
  });
});

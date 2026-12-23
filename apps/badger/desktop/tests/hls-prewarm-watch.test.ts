import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type HlsPrewarmResult, type PrewarmLog, watchPrewarm } from "../src/renderer/src/lib/playbackPrelaunch";

/**
 * The HLS prewarm runs beside the launch and never holds it (@req PLAY-ABR-05). Uncapped it once stalled the launch up
 * to ~60 s, then it was capped at 2 s; now mpv opens at once and its reads join the same fetches.
 *
 * @bugfix @regression-proof hls-prewarm-budget-reported-as-fault (Bugsink BADGER-DESKTOP-3, 2026-12-09): a slow
 * prewarm is the ordinary slow-link path, but it logged at warn, and every warning line opens a Bugsink issue and an
 * alert (REL-LOG-06). It logs at info; a prewarm that throws still warns.
 */

const SLOW_AFTER_MS = 2000;

type LogCall = { level: "info" | "warn"; fields: Record<string, unknown>; message: string };

const recordingLog = () => {
  const calls: LogCall[] = [];
  const log: PrewarmLog = {
    info: (fields, message) => calls.push({ level: "info", fields, message }),
    warn: (fields, message) => calls.push({ level: "warn", fields, message }),
  };
  return { calls, log };
};

const after = (ms: number, result: HlsPrewarmResult) => () => {
  const { promise, resolve } = Promise.withResolvers<HlsPrewarmResult>();
  setTimeout(() => resolve(result), ms);
  return promise;
};

const NOTHING: HlsPrewarmResult = { warmedKeys: [], missedKeys: ["vi"], elapsedMs: 30 };

const watch = (prewarm: () => Promise<HlsPrewarmResult>, log: PrewarmLog, isOfflineSource = false) => {
  const watched = watchPrewarm({ prewarm, slowAfterMs: SLOW_AFTER_MS, isOfflineSource, logFields: { sessionId: "s1" }, log });
  const seen = { unreachable: false };
  void watched.unreachable.then(() => {
    seen.unreachable = true;
  });
  return { watched, seen };
};

describe("watchPrewarm @req PLAY-ABR-05", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("a prewarm that brought pieces never fails the load", async () => {
    const { calls, log } = recordingLog();
    const { watched, seen } = watch(after(50, { warmedKeys: ["vi", "vs"], missedKeys: ["as"], elapsedMs: 50 }), log);
    await vi.advanceTimersByTimeAsync(5000);
    expect(seen.unreachable).toBe(false);
    expect(await watched.unreachableWithin(10)).toBe(false);
    expect(calls).toEqual([
      expect.objectContaining({ level: "info", message: "loadStream: hls prewarm complete", fields: expect.objectContaining({ warmed: 2, missed: 1 }) }),
    ]);
  });

  it("an answer that comes long after the launch still says the source is unreachable", async () => {
    const { calls, log } = recordingLog();
    const { watched, seen } = watch(after(9000, NOTHING), log);
    await vi.advanceTimersByTimeAsync(SLOW_AFTER_MS + 1);
    expect(watched.isUnreachable()).toBe(false);
    expect(seen.unreachable).toBe(false);
    expect(calls).toEqual([expect.objectContaining({ level: "info", message: expect.stringContaining("still running") })]);
    await vi.advanceTimersByTimeAsync(7000);
    expect(watched.isUnreachable()).toBe(true);
    expect(seen.unreachable).toBe(true);
    expect(calls.filter((c) => c.level === "warn")).toEqual([]);
  });

  it("the same answer after mpv opened the stream is ignored", async () => {
    const { log } = recordingLog();
    const { watched, seen } = watch(after(3000, NOTHING), log);
    await vi.advanceTimersByTimeAsync(1000);
    watched.streamOpened();
    await vi.advanceTimersByTimeAsync(3000);
    expect(seen.unreachable).toBe(false);
    expect(watched.isUnreachable()).toBe(false);
  });

  it("a source saved on this device is never unreachable", async () => {
    const { log } = recordingLog();
    const { watched } = watch(after(30, NOTHING), log, true);
    await vi.advanceTimersByTimeAsync(100);
    expect(watched.isUnreachable()).toBe(false);
  });

  it("a failed load asks the prewarm for its answer, for a bounded time", async () => {
    const { log } = recordingLog();
    const soon = watch(after(500, NOTHING), log).watched.unreachableWithin(2000);
    const never = watch(after(60_000, NOTHING), log).watched.unreachableWithin(2000);
    await vi.advanceTimersByTimeAsync(2001);
    expect(await soon).toBe(true);
    expect(await never).toBe(false);
  });

  it("a prewarm that throws warns and never fails the load", async () => {
    const { calls, log } = recordingLog();
    const { watched, seen } = watch(() => Promise.reject(new Error("tunnel_dead")), log);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await watched.unreachableWithin(10)).toBe(false);
    expect(seen.unreachable).toBe(false);
    expect(calls).toEqual([
      expect.objectContaining({ level: "warn", message: expect.stringContaining("hls prewarm failed"), fields: expect.objectContaining({ error: "tunnel_dead" }) }),
    ]);
  });
});

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { AudioPlaybackState } from "../src/index";
import { createJsKeeper, GRACE_MS } from "../src/keepJsRunning";

/**
 * @test-id AUDIO-PLAYBACK-KEEP-JS-001
 * @level unit
 * @req ACCT-STREAM-08[parrot]
 * @why Android freezes `fetch` answers in the background unless a headless task runs: without one, play pressed on a
 *   headset after a pause stayed silent until the app was opened. A task left running would wake the phone for nothing.
 */
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const playing = { state: "ready", playWhenReady: true } as AudioPlaybackState;
const paused = { state: "ready", playWhenReady: false } as AudioPlaybackState;

/** Android: starting the task runs it, and `running` counts those not over. */
const phone = () => {
  const seen = { started: 0, running: 0 };
  const keeper = createJsKeeper(() => {
    seen.started += 1;
    seen.running += 1;
    void keeper.task().then(() => (seen.running -= 1));
  });
  return { keeper, seen };
};

test("one task runs while it plays and ends a while after a pause", async () => {
  const { keeper, seen } = phone();
  keeper.heard(paused);
  expect(seen).toEqual({ started: 0, running: 0 });
  keeper.heard(playing);
  keeper.heard(playing);
  await vi.advanceTimersByTimeAsync(GRACE_MS * 10);
  expect(seen).toEqual({ started: 1, running: 1 });
  keeper.heard(paused);
  await vi.advanceTimersByTimeAsync(GRACE_MS - 1);
  expect(seen.running).toBe(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(seen.running).toBe(0);
});

test("a play soon after a pause keeps the same task", async () => {
  const { keeper, seen } = phone();
  keeper.heard(playing);
  keeper.heard(paused);
  await vi.advanceTimersByTimeAsync(GRACE_MS - 1);
  keeper.heard(playing);
  await vi.advanceTimersByTimeAsync(GRACE_MS * 2);
  expect(seen).toEqual({ started: 1, running: 1 });
});

test("the end of the last song, or a player that gave up, ends it too", async () => {
  for (const state of ["ended", "idle"] as const) {
    const { keeper, seen } = phone();
    keeper.heard(playing);
    keeper.heard({ ...playing, state });
    await vi.advanceTimersByTimeAsync(GRACE_MS);
    expect(seen.running).toBe(0);
  }
});

test("a task Android starts late, once nothing plays any more, ends at once", async () => {
  const keeper = createJsKeeper(() => undefined);
  keeper.heard(playing);
  keeper.heard(paused);
  await vi.advanceTimersByTimeAsync(GRACE_MS);
  await expect(keeper.task()).resolves.toBeUndefined();
});

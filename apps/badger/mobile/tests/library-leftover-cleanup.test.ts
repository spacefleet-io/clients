/**
 * @test-id MOBILE-LIBRARY-LEFTOVER-CLEANUP-001
 * @level unit
 *
 * Why this exists: the phone's clean-up reads every title, so it must run once a day at most, never before the library
 * is current, and a run that judged nothing must not use up the day.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ saved: new Map<string, string>(), appState: [] as Array<(s: string) => void>, platform: { OS: "ios", isTV: false } }));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: async (key: string) => state.saved.get(key) ?? null,
    setItem: async (key: string, value: string) => void state.saved.set(key, value),
  },
}));
vi.mock("react-native", () => ({
  Platform: state.platform,
  AppState: { addEventListener: (_: string, listener: (s: string) => void) => (state.appState.push(listener), { remove: () => undefined }) },
}));
vi.mock("@space/mobile-shell/logger", () => ({
  scopeLogger: () => ({ info: (...args: unknown[]) => console.info("[leftover-schedule]", ...args), warn: (...args: unknown[]) => console.info("[leftover-schedule]", ...args) }),
}));

import { DAILY_CLEANUP_DELAY_MS, DAILY_CLEANUP_INTERVAL_MS } from "@space/shared/dailyCleanup";
import { startLibraryLeftoverCleanup } from "../src/lib/libraryLeftoverCleanup";

const done = { stored: 1, deleted: 0, protectedCount: 0, missing: 0 };
const foreground = async () => {
  for (const listener of state.appState) listener("active");
  await vi.advanceTimersByTimeAsync(DAILY_CLEANUP_DELAY_MS);
};

beforeEach(() => {
  vi.useFakeTimers();
  state.saved.clear();
  state.appState = [];
  state.platform.isTV = false;
});
afterEach(() => void vi.useRealTimers());

// @req STOR-PLACE-06[badger-mobile]
it("runs once a day, only after the library caught up", async () => {
  const caughtUp = Promise.withResolvers<void>();
  const deleteLeftovers = vi.fn(async () => done);
  startLibraryLeftoverCleanup({ whenCaughtUp: () => caughtUp.promise, deleteLeftovers, deleteVideosAbove1080p: async () => true });
  await foreground();
  expect(deleteLeftovers).toHaveBeenCalledTimes(0);
  caughtUp.resolve();
  await vi.advanceTimersByTimeAsync(DAILY_CLEANUP_DELAY_MS);
  expect(deleteLeftovers).toHaveBeenCalledTimes(1);
  await foreground();
  expect(deleteLeftovers).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(DAILY_CLEANUP_INTERVAL_MS);
  await foreground();
  expect(deleteLeftovers).toHaveBeenCalledTimes(2);
});

// @req STOR-PLACE-06[badger-mobile]
it("tries again at the next opening when the library was not current, and the next day after a failure", async () => {
  const deleteLeftovers = vi.fn<() => Promise<typeof done | null>>().mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("down")).mockResolvedValue(done);
  startLibraryLeftoverCleanup({ whenCaughtUp: async () => undefined, deleteLeftovers, deleteVideosAbove1080p: async () => true });
  await foreground();
  expect(deleteLeftovers).toHaveBeenCalledTimes(1);
  await foreground();
  expect(deleteLeftovers).toHaveBeenCalledTimes(2);
  await foreground();
  expect(deleteLeftovers).toHaveBeenCalledTimes(2);
});

// @req ACCT-PLAN-13[badger-mobile]
it("deletes videos above 1080p only after a finished sweep, and tries again at the next opening when it could not finish", async () => {
  const deleteLeftovers = vi.fn<() => Promise<typeof done | null>>().mockResolvedValueOnce(null).mockResolvedValue(done);
  const deleteVideosAbove1080p = vi.fn<() => Promise<boolean>>().mockResolvedValueOnce(false).mockResolvedValue(true);
  startLibraryLeftoverCleanup({ whenCaughtUp: async () => undefined, deleteLeftovers, deleteVideosAbove1080p });
  for (const runs of [0, 1, 2, 2]) {
    await foreground();
    expect(deleteVideosAbove1080p).toHaveBeenCalledTimes(runs);
  }
});

it("never runs after it was stopped, nor on a TV", async () => {
  const deleteLeftovers = vi.fn(async () => done);
  const db = { whenCaughtUp: async () => undefined, deleteLeftovers, deleteVideosAbove1080p: async () => true };
  startLibraryLeftoverCleanup(db).stop();
  state.platform.isTV = true;
  startLibraryLeftoverCleanup(db);
  await foreground();
  expect(deleteLeftovers).toHaveBeenCalledTimes(0);
});

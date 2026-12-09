// @vitest-environment jsdom
/**
 * @test-id LIBRARY-LOAD-RETRY-001
 * @bugfix
 * @regression-proof
 * @level unit
 * @req UX-WAIT-06
 * @why Chris on a train (2026-12-08): after a network blip the desktop dashboard showed its titles but kept the
 *      "Bibliothèque indisponible / Could not load your library database." card on top of them. The one-shot
 *      library open had hard-failed on the flaky link, main kept pushing snapshots so the titles came back, and
 *      nothing ever re-ran the open: the stale error card stayed for the whole session. Pre-fix
 *      `shouldRetryFailedLibraryLoad`, `libraryLoadRetryWaitMs` and the effects that use them do not exist.
 * @covers apps/badger/desktop/src/renderer/src/lib/libraryContext.tsx
 */
import React, { act } from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as libraryContext from "../src/renderer/src/lib/libraryContext";

const LOAD_FAILED = "Could not load your library database.";

const dump = (label: string, value: unknown) => {
  try {
    console.error(`=== [library-context-load-retry:${label}] snapshot ===`);
    console.error(JSON.stringify(value, null, 2));
  } catch (err) {
    console.error(`(snapshot failed: ${err instanceof Error ? err.message : String(err)})`);
  }
};

const shouldRetry = (input: { error: string | null; hasDb: boolean; loading: boolean; userId: string | null }): boolean => {
  const helper = (libraryContext as Record<string, unknown>).shouldRetryFailedLibraryLoad;
  if (typeof helper !== "function") throw new Error("shouldRetryFailedLibraryLoad is not exported");
  return helper(input) as boolean;
};

const waitMs = (attempt: number): number => {
  const helper = (libraryContext as Record<string, unknown>).libraryLoadRetryWaitMs;
  if (typeof helper !== "function") throw new Error("libraryLoadRetryWaitMs is not exported");
  return helper(attempt) as number;
};

describe("[@bugfix][@regression-proof] a library open that failed on a flaky network is retried (UX-WAIT-06)", () => {
  const base = { error: LOAD_FAILED, hasDb: false, loading: false, userId: "u1" };

  it("@req UX-WAIT-06 retries a generic load failure while the library is not open", () => {
    console.info(`[library-context-load-retry:retry] input=${JSON.stringify(base)}`);
    expect(shouldRetry(base)).toBe(true);
    expect(shouldRetry({ ...base, error: libraryContext.SYNC_UNAVAILABLE_BLOCKING_MESSAGE })).toBe(true);
  });

  it("leaves an open library, a signed-out user and the final errors alone", () => {
    expect(shouldRetry({ ...base, hasDb: true })).toBe(false);
    // An open still running set the blocking copy mid-open: a try armed now would join it and never fire again.
    expect(shouldRetry({ ...base, loading: true })).toBe(false);
    expect(shouldRetry({ ...base, error: libraryContext.SYNC_UNAVAILABLE_BLOCKING_MESSAGE, loading: true })).toBe(false);
    expect(shouldRetry({ ...base, userId: null })).toBe(false);
    expect(shouldRetry({ ...base, error: null })).toBe(false);
    expect(shouldRetry({ ...base, error: "Could not decrypt your library. Double-check your encryption key." })).toBe(
      false,
    );
    expect(shouldRetry({ ...base, error: "This library was created by a newer version of Badger Desktop." })).toBe(
      false,
    );
    expect(shouldRetry({ ...base, error: libraryContext.OFFLINE_MODE_FALLBACK_MESSAGE })).toBe(false);
  });

  it("waits longer after each failed try, capped at a minute", () => {
    const waits = [1, 2, 3, 6, 7, 50].map(waitMs);
    console.info(`[library-context-load-retry:waits] ${JSON.stringify(waits)}`);
    expect(waits).toEqual([2000, 5000, 10000, 60000, 60000, 60000]);
  });

  it("@req UX-WAIT-06 LibraryProvider re-runs the open as soon as a snapshot arrives while it failed", () => {
    const src = readFileSync(resolve(import.meta.dirname, "../src/renderer/src/lib/libraryContext.tsx"), "utf8");
    const snapIdx = src.indexOf("window.sf.libraryDb.onSnapshot(");
    const snapRegion = src.slice(snapIdx, snapIdx + 1200);
    const checks = {
      snapshotFound: snapIdx > -1,
      snapshotChecksHelper: snapRegion.includes("shouldRetryFailedLibraryLoad("),
      snapshotGatesOnRunningOpen: snapRegion.includes("loading: Boolean(loadInFlightRef.current)"),
      snapshotReloads: snapRegion.includes("reload();"),
      providerUsesRetryHook: src.includes("useFailedLibraryLoadRetry({ db, error, loading,"),
    };
    console.info(`[library-context-load-retry:wiring] checks=${JSON.stringify(checks)}`);
    try {
      expect(Object.values(checks).every(Boolean)).toBe(true);
    } catch (err) {
      dump("wiring", { checks });
      throw err;
    }
  });
});

describe("[@bugfix][@regression-proof] the failed-open retry keeps going on a flaky network (UX-WAIT-06)", () => {
  type State = { db: unknown; error: string | null; loading: boolean; userId: string | null };
  let root: Root;
  let container: HTMLDivElement;
  const reload = vi.fn();
  const Probe = (props: State) => {
    libraryContext.useFailedLibraryLoadRetry({ ...props, reload });
    return null;
  };
  const render = async (state: State) => {
    await act(async () => {
      root.render(React.createElement(Probe, state));
    });
  };
  const wait = async (ms: number) => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  };
  const failed: State = { db: null, error: LOAD_FAILED, loading: false, userId: "u1" };

  beforeEach(() => {
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers();
    reload.mockReset();
    container = document.createElement("div");
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    vi.useRealTimers();
  });

  it("@req UX-WAIT-06 a retried open that fails with the same message is tried again, later each time, until it opens", async () => {
    await render(failed);
    await wait(1_999);
    expect(reload, "no try before the first wait is over").not.toHaveBeenCalled();
    await wait(1);
    expect(reload).toHaveBeenCalledTimes(1);

    // The retried open runs and sets the blocking copy mid-open, then fails on that same message.
    await render({ ...failed, error: null, loading: true });
    await render({ ...failed, loading: true, error: libraryContext.SYNC_UNAVAILABLE_BLOCKING_MESSAGE });
    await wait(60_000);
    expect(reload, "no try joins an open still running").toHaveBeenCalledTimes(1);
    await render({ ...failed, error: libraryContext.SYNC_UNAVAILABLE_BLOCKING_MESSAGE });
    await wait(4_999);
    expect(reload).toHaveBeenCalledTimes(1);
    await wait(1);
    console.info(`[library-context-load-retry:behaviour] reloads=${reload.mock.calls.length}`);
    expect(reload, "the second failure re-arms a 5s wait").toHaveBeenCalledTimes(2);

    // The third open succeeds: no more tries.
    await render({ ...failed, error: null, loading: true });
    await render({ db: {}, error: null, loading: false, userId: "u1" });
    await wait(10 * 60_000);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("starts counting again from 2s after the library opened once", async () => {
    await render(failed);
    await wait(2_000);
    await render({ db: {}, error: null, loading: false, userId: "u1" });
    await render(failed);
    await wait(2_000);
    expect(reload).toHaveBeenCalledTimes(2);
  });
});

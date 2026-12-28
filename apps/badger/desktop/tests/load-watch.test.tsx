// @vitest-environment jsdom
// @bugfix @regression-proof mpv-picture-watch-outlives-player (Bugsink BADGER-DESKTOP-64, 2026-12-28): the viewer closed
// a slow start; the engine unmounted about 100 ms before mpv's idle event, never heard it, and 7 s later the picture
// watch reported a missing picture for a player that was gone.
import { StrictMode, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import type { LifecycleState } from "@space/mpv-protocol";
import { waitForPicture } from "../src/renderer/src/lib/pictureGate";
import { useLoadWatch } from "../src/renderer/src/lib/useLoadWatch";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const LIVE = { kind: "socket-ready", launchId: 1 } as LifecycleState;
let root: Root | null = null;

const mount = () => {
  const lifecycleRef = { current: LIVE };
  const playersGoneRef = { current: 0 };
  const watch = { begin: (): (() => boolean) => () => false };
  function Engine() {
    watch.begin = useLoadWatch(lifecycleRef, playersGoneRef);
    return null;
  }
  root = createRoot(document.createElement("div"));
  act(() => root?.render(<StrictMode><Engine /></StrictMode>));
  return { lifecycleRef, playersGoneRef, begin: () => watch.begin() };
};

const unmount = () => {
  act(() => root?.unmount());
  root = null;
};

afterEach(unmount);

/** A picture that never comes; the player closes 23 s in when `closeAt23s` is given. */
const lateWatch = async (active: () => boolean, closeAt23s?: () => void) => {
  let clock = 0;
  const warnings: string[] = [];
  const { late } = await waitForPicture({
    wait: async (budgetMs) => {
      const end = clock + budgetMs;
      if (end > 23_000) closeAt23s?.();
      clock = end;
      return false;
    },
    active,
    log: { info: () => undefined, warn: (_fields, message) => void warnings.push(message) },
    path: "launch",
    startedAtMs: 0,
    now: () => clock,
  });
  return { outcome: await late, warnings };
};

describe("useLoadWatch", () => {
  it("an engine unmounted before mpv's exit is heard ends the watch without a report", async () => {
    const engine = mount();
    // The refs stay at a live mpv, as they did in the field.
    expect(await lateWatch(engine.begin(), unmount)).toEqual({ outcome: "superseded", warnings: [] });
  });

  // @bugfix @regression-proof mpv-picture-watch-begun-after-close (issue #8467): the viewer closes while the launch
  // still waits for mpv's tracks; the launch goes on and begins its watch after the engine is gone.
  it("a watch begun after the engine unmounted reports nothing", async () => {
    const engine = mount();
    unmount();
    expect(await lateWatch(engine.begin())).toEqual({ outcome: "superseded", warnings: [] });
  });

  it("an open player with no picture is still reported", async () => {
    const engine = mount();
    const result = await lateWatch(engine.begin());
    expect(result.outcome).toBe("not-shown");
    expect(result.warnings).toHaveLength(1);
  });

  it("a newer load and a closed mpv each end the older watch", () => {
    const engine = mount();
    const first = engine.begin();
    const second = engine.begin();
    expect([first(), second()]).toEqual([false, true]);
    // mpv closed and a newer one is already alive.
    engine.playersGoneRef.current += 1;
    expect(second()).toBe(false);
    const third = engine.begin();
    expect(third()).toBe(true);
    engine.lifecycleRef.current = { kind: "idle" };
    expect(third()).toBe(false);
  });
});

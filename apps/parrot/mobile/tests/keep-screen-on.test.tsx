/**
 * @test-id PARROT-MOBILE-KEEP-SCREEN-ON-001
 * @level unit
 * @req PAR-LYR-12[parrot]
 * @req PAR-TV-12[parrot-tv]
 * @why Chris 2026-12-19: while the lyrics are open the phone's screen must not go to sleep. The phone's lyrics sheet and
 *   the TV's Now playing share one hook that asks the native player to hold the screen on while wanted and to let it go
 *   when the lyrics close or the screen unmounts; a hold left behind would keep the phone awake for good.
 * @covers apps/parrot/mobile/src/state/useKeepScreenOn.ts
 */
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

const TEST_ID = "PARROT-MOBILE-KEEP-SCREEN-ON-001";
const log = (phase: string, detail: unknown = {}) => console.info(`[${TEST_ID}] phase=${phase}`, JSON.stringify(detail));

const calls = vi.hoisted(() => [] as boolean[]);

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof React>("react");
  return { ...actual, default: actual };
});
vi.mock("@space/mobile-audio-playback", () => ({
  AudioPlayback: {
    setKeepScreenOn: async (on: boolean) => {
      calls.push(on);
      return true;
    },
  },
}));
vi.mock("@space/mobile-shell/logger", () => ({ scopeLogger: () => ({ info: () => undefined, warn: () => undefined }) }));

import { useKeepScreenOn } from "../src/state/useKeepScreenOn";

const Probe = ({ on }: { on: boolean }) => {
  useKeepScreenOn("test.awake", on);
  return null;
};

let tree: ReactTestRenderer | null = null;
const render = async (on: boolean) => {
  await act(async () => {
    if (tree) tree.update(<Probe on={on} />);
    else tree = create(<Probe on={on} />);
  });
};

afterEach(() => {
  tree = null;
  calls.length = 0;
});

describe(TEST_ID, () => {
  it("holds the screen on while the lyrics are open and lets it go when they close", async () => {
    await render(false);
    log("closed", { calls });
    expect(calls).toEqual([]);
    await render(true);
    log("opened", { calls });
    expect(calls).toEqual([true]);
    await render(true);
    expect(calls).toEqual([true]);
    await render(false);
    log("closed_again", { calls });
    expect(calls).toEqual([true, false]);
  });

  it("lets the screen go when the player closes with the lyrics open", async () => {
    await render(true);
    await act(async () => tree?.unmount());
    log("unmounted", { calls });
    expect(calls).toEqual([true, false]);
  });
});

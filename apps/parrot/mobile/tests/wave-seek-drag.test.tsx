/**
 * @test-id PARROT-MOBILE-WAVE-SEEK-DRAG-001
 * @level unit
 * @req PAR-PLAY-13
 * @bugfix @regression-proof Chris (2026-11-30): the progress bar could not be pressed, held, dragged back and forth and
 *   let go where the song should resume. On the phone the wave only seeked on a tap. Now a finger held on the wave
 *   moves the green part with it (even off the wave), lifting it seeks once there, a tap still seeks to the tapped
 *   spot, and a drag the system takes away seeks nowhere. `WaveSeek` is called as a function against a mocked React
 *   Native with a tiny hook store, and its responder props are fired as React Native would.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const hooks = vi.hoisted(() => ({ slot: 0, state: [] as unknown[], refs: [] as Array<{ current: unknown }>, effects: [] as Array<() => void | (() => void)> }));
const log = (step: string, detail?: unknown) => console.info(`[PARROT-MOBILE-WAVE-SEEK-DRAG-001] ${step}`, JSON.stringify(detail ?? ""));

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  // State and refs kept by call order across "renders" (reset `slot` before each); effects are collected, not run.
  const useState = <T,>(initial: T | (() => T)) => {
    const index = hooks.slot++;
    if (!(index in hooks.state)) hooks.state[index] = typeof initial === "function" ? (initial as () => T)() : initial;
    const set = (next: T | ((prev: T) => T)) =>
      void (hooks.state[index] = typeof next === "function" ? (next as (prev: T) => T)(hooks.state[index] as T) : next);
    return [hooks.state[index] as T, set];
  };
  const useRef = <T,>(initial: T) => {
    const index = hooks.slot++;
    hooks.refs[index] ??= { current: initial };
    return hooks.refs[index];
  };
  const useEffect = (fn: () => void | (() => void)) => void hooks.effects.push(fn);
  const useMemo = <T,>(fn: () => T) => fn();
  return { ...actual, default: { ...actual, useState, useEffect, useRef, useMemo }, useState, useEffect, useRef, useMemo };
});
vi.mock("react-native", () => ({
  Animated: { Value: class {}, Image: "AnimatedImage", timing: () => ({ start: () => undefined }) },
  Image: "Image",
  Pressable: "Pressable",
  StyleSheet: { create: <T extends Record<string, unknown>>(styles: T) => styles, absoluteFill: { position: "absolute" } },
  Text: "Text",
  View: "View",
}));
vi.mock("react-native-svg", () => ({ default: "Svg", Circle: "Circle", Defs: "Defs", LinearGradient: "LinearGradient", Rect: "Rect", Stop: "Stop" }));
vi.mock("@space/mobile-shell/components", () => ({ MobileSkeletonPulse: "MobileSkeletonPulse" }));

import { SeekScrub } from "@space/parrot-core/seekScrub";
import { WaveBars, WaveSeek } from "../src/screens/art";

type Element = { type: unknown; props: Record<string, any> };
type Props = Parameters<typeof WaveSeek>[0];

const WIDTH = 300;
// The wave sits 40 px from the screen's left edge.
const LEFT = 40;

function mount(over: Partial<Props> = {}) {
  hooks.slot = 0;
  hooks.state = [];
  hooks.refs = [];
  hooks.effects = [];
  const onSeek = vi.fn((fraction: number) => log("onSeek", fraction));
  const onStep = vi.fn();
  let progress = over.progress ?? 0.3;
  const props = (): Props => ({
    seed: "trk-1",
    progress,
    onSeek,
    onStep,
    accessibilityLabel: "Position",
    accessibilityValue: { min: 0, max: 200, now: 60 },
    ...over,
    ...(over.progress === undefined ? { progress } : {}),
  });
  const render = () => {
    hooks.slot = 0;
    return WaveSeek(props()) as unknown as Element;
  };
  let tree = render();
  const fire = (name: string, nativeEvent?: Record<string, unknown>) => {
    const result = tree.props[name]?.({ nativeEvent });
    tree = render();
    return result;
  };
  fire("onLayout", { layout: { width: WIDTH, height: 44, x: 0, y: 0 } });
  const shown = () => {
    const bars = tree.props.children as Element;
    expect(bars.type).toBe(WaveBars);
    log("wave shows", bars.props.progress);
    return bars.props.progress as number;
  };
  /** A touch at `x` px from the wave's left edge, reported as React Native would while the finger is on the wave. */
  const at = (x: number) => ({ locationX: x, pageX: LEFT + x });
  return {
    onSeek,
    onStep,
    shown,
    fire,
    tick: (next: number) => {
      progress = next;
      tree = render();
    },
    grant: (x: number) => {
      expect(fire("onStartShouldSetResponder")).toBe(true);
      fire("onResponderGrant", at(x));
    },
    // Off the wave, locationX is relative to whatever view is under the finger: only pageX can be trusted.
    move: (x: number) => fire("onResponderMove", { locationX: 7, pageX: LEFT + x }),
    release: (x: number) => fire("onResponderRelease", { locationX: 7, pageX: LEFT + x }),
  };
}

beforeEach(() => vi.clearAllMocks());

describe("phone seek wave drag (PAR-PLAY-13)", () => {
  it("a held finger moves the green part with it and seeks once where it lifts", () => {
    const wave = mount();
    expect(wave.shown()).toBe(0.3);
    wave.grant(150);
    expect(wave.shown()).toBe(0.5);
    wave.move(270);
    expect(wave.shown()).toBe(0.9);
    wave.move(30);
    expect(wave.shown()).toBe(0.1);
    expect(wave.onSeek).not.toHaveBeenCalled();
    wave.release(75);
    expect(wave.onSeek).toHaveBeenCalledTimes(1);
    expect(wave.onSeek).toHaveBeenCalledWith(0.25);
    // The player has not caught up yet: the wave stays where the finger lifted, then follows the player once it arrives.
    wave.tick(0.31);
    expect(wave.shown()).toBe(0.25);
    wave.tick(0.252);
    expect(wave.shown()).toBe(0.252);
  });

  it("follows the finger off the wave, clamped to the start and the end", () => {
    const wave = mount();
    wave.grant(150);
    wave.move(WIDTH + 500);
    expect(wave.shown()).toBe(1);
    wave.move(-200);
    expect(wave.shown()).toBe(0);
    wave.release(-200);
    expect(wave.onSeek).toHaveBeenCalledWith(0);
  });

  it("player ticks during a drag do not pull the wave back", () => {
    const wave = mount();
    wave.grant(240);
    wave.tick(0.31);
    wave.tick(0.32);
    expect(wave.shown()).toBe(0.8);
  });

  it("holds on to the finger: a scroll or a sheet drag cannot take it mid-drag", () => {
    const wave = mount();
    wave.grant(150);
    expect(wave.fire("onResponderTerminationRequest")).toBe(false);
  });

  it("a drag the system takes away seeks nowhere and shows the playing position again", () => {
    const wave = mount();
    wave.grant(150);
    wave.move(270);
    wave.fire("onResponderTerminate");
    expect(wave.onSeek).not.toHaveBeenCalled();
    expect(wave.shown()).toBe(0.3);
  });

  it("a tap seeks once, to the tapped spot", () => {
    const wave = mount();
    wave.grant(225);
    wave.release(225);
    expect(wave.onSeek).toHaveBeenCalledTimes(1);
    expect(wave.onSeek).toHaveBeenCalledWith(0.75);
  });

  it("before the wave is laid out, it does not take the finger", () => {
    hooks.slot = 0;
    hooks.state = [];
    hooks.refs = [];
    const tree = WaveSeek({ seed: "trk-1", progress: 0.3, onSeek: vi.fn(), onStep: vi.fn(), accessibilityLabel: "Position", accessibilityValue: { min: 0, max: 1, now: 0 } }) as unknown as Element;
    expect(tree.props.onStartShouldSetResponder()).toBe(false);
  });

  it("TalkBack steps still step, and drop a release still settling", () => {
    const wave = mount();
    wave.grant(240);
    wave.release(240);
    expect(wave.shown()).toBe(0.8);
    wave.fire("onAccessibilityAction", { actionName: "decrement" });
    expect(wave.onStep).toHaveBeenCalledWith(-1);
    expect(wave.shown()).toBe(0.3);
  });

  it("a screen-owned drag state (the player screen's time label) is the one the wave moves", () => {
    // The player screen keeps its own (useWaveSeekScrub) so the time under the wave follows the finger too.
    const screenSeek = vi.fn();
    const scrub = new SeekScrub({ onSeek: screenSeek, onChange: () => undefined });
    const wave = mount({ scrub });
    wave.grant(60);
    expect(scrub.active).toBe(true);
    expect(scrub.shown(0.3)).toBe(0.2);
    wave.release(90);
    expect(screenSeek).toHaveBeenCalledWith(0.3);
  });

  it("a new song or the wave going away mid-drag drops the screen's drag without seeking", () => {
    // The player screen keeps the drag state, so the wave's cleanup (song change on `seed`, or unmount when the
    // queue empties) must drop it: no release or terminate reaches an unmounted wave.
    const screenSeek = vi.fn();
    const scrub = new SeekScrub({ onSeek: screenSeek, onChange: () => undefined, log: (event, detail) => log(`scrub ${event}`, detail) });
    const wave = mount({ scrub });
    wave.grant(60);
    wave.move(270);
    expect(scrub.shown(0.3)).toBe(0.9);
    // React runs the last render's effects, then their cleanups when `seed` changes or the wave unmounts.
    hooks.effects = [];
    wave.tick(0.3);
    const cleanups = hooks.effects.map((effect) => effect()).filter((cleanup): cleanup is () => void => typeof cleanup === "function");
    expect(scrub.active).toBe(true);
    cleanups.forEach((cleanup) => cleanup());
    expect(scrub.active).toBe(false);
    expect(scrub.shown(0.01)).toBe(0.01);
    expect(scrub.release(0.9)).toBe(false);
    expect(screenSeek).not.toHaveBeenCalled();
  });
});

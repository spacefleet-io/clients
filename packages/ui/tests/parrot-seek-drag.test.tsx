// @vitest-environment jsdom
/**
 * @test-id PARROT-UI-SEEK-DRAG-001
 * @level component
 * @req PAR-PLAY-13
 * @bugfix @regression-proof Chris (2026-11-30): on the desktop app he could not press the progress bar, hold, drag
 * back and forth and let go where the song should resume; only a click seeked. The player bar is the desktop and web
 * player's bar, so this covers both.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ParrotPlayerBar } from "../src/parrot/screens";

const log = (msg: string, payload?: unknown) => console.info(`[PARROT-UI-SEEK-DRAG-001] ${msg}`, payload ?? "");

const labels = {
  play: "Play",
  pause: "Pause",
  previous: "Previous",
  next: "Next",
  shuffle: "Shuffle",
  repeatOff: "Repeat off",
  repeatAll: "Repeat all",
  repeatOne: "Repeat one",
  seek: "Seek",
  lyrics: "Lyrics",
  queue: "Queue",
  openNowPlaying: "Open now playing",
  error: "Error",
};

const DURATION = 200_000;

function bar(positionMs: number, onSeek: (fraction: number) => void, { trackId = "trk-1", error = false } = {}) {
  return (
    <ParrotPlayerBar
      track={{ id: trackId, title: "Harbour Lights", artistName: "Test Band", albumTitle: "First Light", albumId: "alb-1" }}
      playing
      positionMs={positionMs}
      durationMs={DURATION}
      error={error}
      shuffle={false}
      repeat="off"
      canPrevious
      canNext
      labels={labels}
      onToggle={vi.fn()}
      onPrevious={vi.fn()}
      onNext={vi.fn()}
      onShuffle={vi.fn()}
      onRepeat={vi.fn()}
      onSeek={onSeek}
      onOpen={vi.fn()}
      volume={null}
    />
  );
}

/** The bar laid out 200 px wide from x=100, as a browser would; jsdom lays out nothing. */
function renderBar(positionMs = 60_000) {
  const onSeek = vi.fn((fraction: number) => log("onSeek", fraction));
  const view = render(bar(positionMs, onSeek));
  const seek = screen.getByTestId("player-seek");
  seek.getBoundingClientRect = () => ({ left: 100, right: 300, top: 0, bottom: 18, width: 200, height: 18, x: 100, y: 0, toJSON: () => ({}) }) as DOMRect;
  const captured: number[] = [];
  seek.setPointerCapture = (id: number) => void captured.push(id);
  return { onSeek, seek, captured, rerender: (ms: number, over: { trackId?: string; error?: boolean } = {}) => view.rerender(bar(ms, onSeek, over)) };
}

const state = (seek: HTMLElement) => {
  // The time on the left of the bar.
  const now = { valuenow: seek.getAttribute("aria-valuenow"), time: screen.getByTestId("player-time").querySelector("span")?.textContent ?? null, scrubbing: seek.dataset.scrubbing ?? null };
  log("bar shows", now);
  return now;
};

const down = (el: HTMLElement, clientX: number) => fireEvent.pointerDown(el, { clientX, pointerId: 7, button: 0 });
const move = (el: HTMLElement, clientX: number) => fireEvent.pointerMove(el, { clientX, pointerId: 7 });
const up = (el: HTMLElement, clientX: number) => fireEvent.pointerUp(el, { clientX, pointerId: 7, button: 0 });

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("player bar seek drag (PAR-PLAY-13)", () => {
  it("a held drag moves the bar and the time with the pointer, and seeks once where it is let go", () => {
    const { onSeek, seek, captured } = renderBar();
    expect(state(seek)).toEqual({ valuenow: "30", time: "1:00", scrubbing: null });

    down(seek, 200); // half way
    expect(captured).toEqual([7]);
    expect(state(seek)).toEqual({ valuenow: "50", time: "1:40", scrubbing: "true" });

    move(seek, 280); // 90 %
    expect(state(seek)).toMatchObject({ valuenow: "90", time: "3:00" });
    move(seek, 120); // back to 10 %
    expect(state(seek)).toMatchObject({ valuenow: "10", time: "0:20" });
    expect(onSeek).not.toHaveBeenCalled();

    up(seek, 150); // 25 %
    expect(onSeek).toHaveBeenCalledTimes(1);
    expect(onSeek).toHaveBeenCalledWith(0.25);
    // The player has not caught up yet: the bar stays where it was let go.
    expect(state(seek)).toEqual({ valuenow: "25", time: "0:50", scrubbing: null });
    // The capture is let go after the release; that is not a cancel.
    fireEvent.lostPointerCapture(seek, { pointerId: 7 });
    expect(onSeek).toHaveBeenCalledTimes(1);
    expect(state(seek)).toMatchObject({ valuenow: "25" });
  });

  it("follows the pointer outside the bar, clamped to the start and the end", () => {
    const { onSeek, seek } = renderBar();
    down(seek, 200);
    move(seek, 900);
    expect(state(seek)).toMatchObject({ valuenow: "100", time: "3:20" });
    move(seek, -400);
    expect(state(seek)).toMatchObject({ valuenow: "0", time: "0:00" });
    up(seek, -400);
    expect(onSeek).toHaveBeenCalledWith(0);
  });

  it("player ticks during a drag do not pull the bar back", () => {
    const { onSeek, seek, rerender } = renderBar();
    down(seek, 200);
    move(seek, 260); // 80 %
    rerender(61_000);
    rerender(62_000);
    expect(state(seek)).toMatchObject({ valuenow: "80", time: "2:40", scrubbing: "true" });
    up(seek, 260);
    rerender(63_000); // the old position, one more tick
    expect(state(seek)).toMatchObject({ valuenow: "80", time: "2:40" });
    rerender(160_500); // the player arrived
    expect(state(seek)).toMatchObject({ valuenow: "80", time: "2:40" });
    rerender(170_000);
    expect(state(seek)).toMatchObject({ valuenow: "85", time: "2:50" });
    expect(onSeek).toHaveBeenCalledTimes(1);
  });

  it("shows the playing position again when the player never reaches the spot", () => {
    vi.useFakeTimers();
    const { seek } = renderBar();
    down(seek, 260);
    up(seek, 260);
    expect(state(seek)).toMatchObject({ valuenow: "80" });
    act(() => {
      vi.advanceTimersByTime(1_600);
    });
    expect(state(seek)).toMatchObject({ valuenow: "30", time: "1:00" });
  });

  it.each(["pointercancel", "lostpointercapture"] as const)("a drag ended by %s seeks nowhere and shows the playing position", (how) => {
    const { onSeek, seek } = renderBar();
    down(seek, 200);
    move(seek, 280);
    expect(state(seek)).toMatchObject({ valuenow: "90" });
    if (how === "pointercancel") fireEvent.pointerCancel(seek, { pointerId: 7 });
    else fireEvent.lostPointerCapture(seek, { pointerId: 7 });
    expect(onSeek).not.toHaveBeenCalled();
    expect(state(seek)).toEqual({ valuenow: "30", time: "1:00", scrubbing: null });
    // A late pointer up after the cancel seeks nothing either.
    up(seek, 280);
    expect(onSeek).not.toHaveBeenCalled();
  });

  it("a plain click seeks once, to the clicked spot", () => {
    const { onSeek, seek } = renderBar();
    down(seek, 250);
    up(seek, 250);
    expect(onSeek).toHaveBeenCalledTimes(1);
    expect(onSeek).toHaveBeenCalledWith(0.75);
  });

  it("a right press does not start a drag", () => {
    const { onSeek, seek } = renderBar();
    fireEvent.pointerDown(seek, { clientX: 250, pointerId: 7, button: 2 });
    up(seek, 250);
    expect(onSeek).not.toHaveBeenCalled();
    expect(state(seek)).toMatchObject({ valuenow: "30", scrubbing: null });
  });

  it("arrow keys still seek by a step, and override a release still settling", () => {
    const { onSeek, seek } = renderBar();
    down(seek, 260);
    up(seek, 260); // 80 %, still settling
    fireEvent.keyDown(seek, { key: "ArrowLeft" });
    expect(onSeek).toHaveBeenLastCalledWith(0.75);
    expect(state(seek)).toMatchObject({ valuenow: "30" });
    fireEvent.keyDown(seek, { key: "End" });
    expect(onSeek).toHaveBeenLastCalledWith(1);
  });

  it("a release still settling does not hold the next song's bar at the old spot", () => {
    const { onSeek, seek, rerender } = renderBar();
    down(seek, 280);
    up(seek, 280); // 90 %, still settling
    expect(state(seek)).toMatchObject({ valuenow: "90" });
    act(() => rerender(0, { trackId: "trk-2" })); // Next: the new song starts at 0:00
    expect(state(seek)).toMatchObject({ valuenow: "0", time: "0:00", scrubbing: null });
    expect(onSeek).toHaveBeenCalledTimes(1);
  });

  it("a drag across a song change is dropped: letting go does not seek the new song", () => {
    const { onSeek, seek, rerender } = renderBar();
    down(seek, 240);
    move(seek, 290);
    act(() => rerender(1_000, { trackId: "trk-2" })); // the song ended on its own, the next one plays
    expect(state(seek)).toMatchObject({ valuenow: "1", scrubbing: null });
    up(seek, 290);
    expect(onSeek).not.toHaveBeenCalled();
    expect(state(seek)).toMatchObject({ valuenow: "1" });
  });

  it("the bar going away mid-drag (playback error) leaves no drag behind", () => {
    const { onSeek, seek, rerender } = renderBar();
    down(seek, 240);
    move(seek, 260);
    act(() => rerender(60_000, { error: true }));
    expect(screen.queryByTestId("player-seek")).toBeNull();
    act(() => rerender(80_000));
    const back = screen.getByTestId("player-seek");
    back.getBoundingClientRect = seek.getBoundingClientRect;
    expect(state(back)).toMatchObject({ valuenow: "40", time: "1:20", scrubbing: null });
    // Hovering with no button down moves nothing.
    move(back, 120);
    expect(state(back)).toMatchObject({ valuenow: "40" });
    expect(onSeek).not.toHaveBeenCalled();
  });
});

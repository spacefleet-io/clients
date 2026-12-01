/**
 * @test-id PARROT-CORE-SEEK-SCRUB-001
 * @level unit
 * @req PAR-PLAY-13
 * @why Chris (2026-11-30): on desktop he could not press the progress bar, hold, drag back and forth and let go where
 *   the song should resume. The drag rules live here, shared by the desktop, web player and phone bars: the bar follows
 *   the press, the player is asked to seek once, on release, and a cancelled drag seeks nowhere.
 * @covers packages/parrot-core/src/seekScrub.ts
 */
import { describe, expect, it } from "bun:test";
import { SEEK_SETTLE_MS, SeekScrub, clampSeekFraction, seekFractionAt } from "../src/seekScrub";

const log = (msg: string, payload?: unknown) => console.info(`[PARROT-CORE-SEEK-SCRUB-001] ${msg}`, payload ?? "");

function setup() {
  let clock = 1_000;
  const seeks: number[] = [];
  const events: string[] = [];
  let changes = 0;
  const scrub = new SeekScrub({
    onSeek: (fraction) => seeks.push(fraction),
    onChange: () => (changes += 1),
    now: () => clock,
    log: (event, detail) => {
      events.push(event);
      log(event, detail);
    },
  });
  return {
    scrub,
    seeks,
    events,
    changes: () => changes,
    advance: (ms: number) => (clock += ms),
  };
}

describe("seekFractionAt", () => {
  it("is the share of the bar, clamped, and null while the bar has no width", () => {
    expect(seekFractionAt(50, 200)).toBe(0.25);
    expect(seekFractionAt(-40, 200)).toBe(0);
    expect(seekFractionAt(900, 200)).toBe(1);
    expect(seekFractionAt(50, 0)).toBeNull();
    expect(seekFractionAt(Number.NaN, 200)).toBeNull();
    expect(clampSeekFraction(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe("SeekScrub", () => {
  it("follows the press and the moves without seeking", () => {
    const t = setup();
    t.scrub.press(0.4);
    expect(t.scrub.active).toBe(true);
    expect(t.scrub.shown(0.3)).toBe(0.4);
    t.scrub.move(0.7);
    expect(t.scrub.shown(0.3)).toBe(0.7);
    t.scrub.move(0.1);
    expect(t.scrub.shown(0.31)).toBe(0.1);
    t.scrub.move(1.8);
    expect(t.scrub.shown(0.32)).toBe(1);
    expect(t.seeks).toEqual([]);
    expect(t.changes()).toBe(4);
  });

  it("seeks once on release, to the release spot", () => {
    const t = setup();
    t.scrub.press(0.4);
    t.scrub.move(0.6);
    t.scrub.move(0.2);
    expect(t.scrub.release(0.25)).toBe(true);
    expect(t.seeks).toEqual([0.25]);
    expect(t.scrub.active).toBe(false);
    // A second release (lost capture after pointer up) does nothing.
    expect(t.scrub.release(0.9)).toBe(false);
    expect(t.scrub.cancel("lostpointercapture")).toBe(false);
    expect(t.seeks).toEqual([0.25]);
    expect(t.events).toEqual(["press", "release"]);
  });

  it("a release with no spot seeks to the last spot the drag reached", () => {
    const t = setup();
    t.scrub.press(0.4);
    t.scrub.move(0.8);
    t.scrub.release(null);
    expect(t.seeks).toEqual([0.8]);
  });

  it("a plain click seeks to the clicked spot", () => {
    const t = setup();
    t.scrub.press(0.65);
    t.scrub.release(0.65);
    expect(t.seeks).toEqual([0.65]);
  });

  it("moves before a press are ignored", () => {
    const t = setup();
    t.scrub.move(0.5);
    expect(t.scrub.active).toBe(false);
    expect(t.scrub.shown(0.2)).toBe(0.2);
    expect(t.changes()).toBe(0);
  });

  it("a cancelled drag seeks nowhere and shows the playing position again", () => {
    const t = setup();
    t.scrub.press(0.4);
    t.scrub.move(0.9);
    expect(t.scrub.cancel("pointercancel")).toBe(true);
    expect(t.seeks).toEqual([]);
    expect(t.scrub.shown(0.3)).toBe(0.3);
    expect(t.events).toEqual(["press", "cancel"]);
  });

  it("after a release, holds the chosen spot until the player gets near it", () => {
    const t = setup();
    t.scrub.press(0.8);
    t.scrub.release(0.8);
    // The player still reports the old position for a tick.
    expect(t.scrub.shown(0.3)).toBe(0.8);
    t.advance(200);
    expect(t.scrub.shown(0.3)).toBe(0.8);
    expect(t.scrub.settling).toBe(0.8);
    // It arrived.
    expect(t.scrub.shown(0.805)).toBe(0.805);
    expect(t.scrub.settling).toBeNull();
    expect(t.scrub.shown(0.3)).toBe(0.3);
    expect(t.events).toEqual(["press", "release", "settled"]);
  });

  it("lets go of the chosen spot after the settle wait when the player never gets there", () => {
    const t = setup();
    t.scrub.press(0.8);
    t.scrub.release(0.8);
    t.advance(SEEK_SETTLE_MS - 1);
    expect(t.scrub.shown(0.3)).toBe(0.8);
    t.advance(1);
    expect(t.scrub.shown(0.3)).toBe(0.3);
  });

  it("forget drops a release still settling (a keyboard seek came after)", () => {
    const t = setup();
    t.scrub.press(0.8);
    t.scrub.release(0.8);
    t.scrub.forget();
    expect(t.scrub.shown(0.35)).toBe(0.35);
  });

  it("a new press drops a release still settling", () => {
    const t = setup();
    t.scrub.press(0.8);
    t.scrub.release(0.8);
    t.scrub.press(0.1);
    expect(t.scrub.settling).toBeNull();
    t.scrub.cancel("pointercancel");
    expect(t.scrub.shown(0.3)).toBe(0.3);
    expect(t.seeks).toEqual([0.8]);
  });

  it("reset drops a drag without seeking (the song changed or the bar went away mid-drag)", () => {
    const t = setup();
    t.scrub.press(0.4);
    t.scrub.move(0.9);
    t.scrub.reset("song changed");
    expect(t.scrub.active).toBe(false);
    expect(t.scrub.shown(0.02)).toBe(0.02);
    // The release that never came cannot seek later.
    expect(t.scrub.release(0.9)).toBe(false);
    expect(t.seeks).toEqual([]);
    expect(t.events).toEqual(["press", "reset"]);
  });

  it("reset drops a release still settling, so the next song shows its own position", () => {
    const t = setup();
    t.scrub.press(0.9);
    t.scrub.release(0.9);
    t.scrub.reset("song changed");
    expect(t.scrub.settling).toBeNull();
    expect(t.scrub.shown(0)).toBe(0);
    expect(t.seeks).toEqual([0.9]);
  });

  it("reset does nothing when nothing is held or settling", () => {
    const t = setup();
    t.scrub.reset("unmount");
    expect(t.changes()).toBe(0);
    expect(t.events).toEqual([]);
  });
});

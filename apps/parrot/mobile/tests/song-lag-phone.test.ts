// PLAY-LAG-01 (Chris, 2026-12-10): "a laggy playback on any client that has error reporting turned on should send an
// alert to bugsink". The phone's native player tells only changes; the lag reads them (plus a clock) as song edges.
/**
 * @test-id PARROT-MOBILE-SONG-LAG-001
 * @level unit
 * @req PLAY-LAG-01[parrot]
 * @why The phone player has no "waiting" event or seek callback of its own: a song key change is a new song, a
 *   position that jumped is a seek (the slider, the lock screen, the lyrics), and buffering counts only while the
 *   music is meant to play (a call's hold or a pause is not lag).
 */
import { describe, expect, it, vi } from "vitest";
import type { PlaybackLagReport } from "@space/shared/playbackLag";
import type { SongLagSource } from "@space/parrot-core/songLag";
import { createSongStartHold } from "@space/parrot-core/songStartHold";
import { createPhoneSongLag, type PhoneLagState } from "../src/lib/songLagPhone";

vi.mock("react-native", () => ({ Platform: { OS: "ios" }, NativeModules: {}, DeviceEventEmitter: { addListener: () => ({ remove: () => undefined }) } }));

const SUITE = "[PARROT-MOBILE-SONG-LAG-001]";

const setup = () => {
  const lines: string[] = [];
  const reports: PlaybackLagReport[] = [];
  const lag = createPhoneSongLag({
    info: (line) => {
      lines.push(line);
      console.info(SUITE, line);
    },
    report: (report) => reports.push(report),
  });
  return { lag, lines, reports };
};

const base: PhoneLagState = { state: "ready", playing: true, playWhenReady: true, suppressed: false, positionMs: 0, durationMs: 200_000, key: "a", index: 0 };
const at = (over: Partial<PhoneLagState>): PhoneLagState => ({ ...base, ...over });

describe("Parrot phone song lag (PLAY-LAG-01)", () => {
  it("reports rebuffering once at the third wait for data while playing", () => {
    const t = setup();
    t.lag.state(at({ state: "buffering", playing: false }), 0);
    t.lag.state(at({}), 400);
    let now = 400;
    for (const stall of [1, 2, 3, 4]) {
      now += 10_000;
      t.lag.state(at({ state: "buffering", playing: false, positionMs: now - 400 }), now);
      t.lag.state(at({ playing: true, positionMs: now - 400 }), now + 300);
      now += 300;
      console.info(SUITE, `stall ${stall}`, t.reports.length);
    }
    expect(t.reports.map((r) => r.fields)).toEqual([{ event: "playback-lagged", code: "rebuffering" }]);
    expect(t.lines.some((line) => line.startsWith("playback lag detail: cause=rebuffering"))).toBe(true);
    expect(t.lag.wantsClock).toBe(true);
  });

  it("takes a position jump as a seek: the refill after it is not lag", () => {
    const t = setup();
    t.lag.state(at({}), 0);
    let now = 0;
    let position = 0;
    for (const seek of [1, 2, 3, 4]) {
      now += 10_000;
      position += 60_000;
      t.lag.state(at({ state: "buffering", playing: false, positionMs: position }), now);
      t.lag.state(at({ positionMs: position }), now + 500);
      now += 500;
      console.info(SUITE, `seek ${seek}`, t.reports.length);
    }
    expect(t.reports).toEqual([]);
  });

  it("reports a slow start from the clock when the first sound takes 10 s", () => {
    const t = setup();
    t.lag.state(at({ state: "buffering", playing: false }), 0);
    for (let now = 1_000; now <= 9_000; now += 1_000) t.lag.tick(now);
    expect(t.reports).toEqual([]);
    t.lag.tick(10_000);
    expect(t.reports.map((r) => r.fields.code)).toEqual(["slow-start"]);
  });

  it("lets the next song report again", () => {
    const t = setup();
    t.lag.state(at({ state: "buffering", playing: false }), 0);
    t.lag.tick(11_000);
    t.lag.state(at({ key: "b", index: 1, state: "buffering", playing: false }), 12_000);
    t.lag.tick(23_000);
    expect(t.reports.map((r) => r.fields.code)).toEqual(["slow-start", "slow-start"]);
  });

  it("counts no stall while held by a call or paused, and stops the clock", () => {
    const t = setup();
    t.lag.state(at({}), 0);
    let now = 0;
    for (const hold of [1, 2, 3, 4]) {
      now += 10_000;
      t.lag.state(at({ state: "buffering", playing: false, suppressed: hold % 2 === 0, playWhenReady: hold % 2 === 1 ? false : true, positionMs: 400 }), now);
      t.lag.state(at({ playing: false, playWhenReady: false, positionMs: 400 }), now + 8_000);
      now += 8_000;
    }
    expect(t.reports).toEqual([]);
    expect(t.lag.wantsClock).toBe(false);
  });
});

// Incident #6902 (2026-12-17): every phone lag report said `source=unknown`, and the library save upload ran while a
// restored song waited for its first sound. The phone passes the copy the player chose, and holds its background
// transfers until the song sounds.
/**
 * @test-id PARROT-MOBILE-SONG-LAG-002
 * @level unit
 * @req PLAY-LAG-01[parrot]
 * @req PAR-PLAY-17
 */
describe("Parrot phone song lag: source and song start hold (PLAY-LAG-01, PAR-PLAY-17)", () => {
  const sources: Record<string, SongLagSource> = { a: "stream", b: "local" };

  const withHold = () => {
    const lines: string[] = [];
    const log = (line: string) => {
      lines.push(line);
      console.info(SUITE, line);
    };
    const hold = createSongStartHold({ log });
    const lag = createPhoneSongLag({ info: log, report: () => undefined }, { sourceOf: (key) => sources[key], hold });
    return { lag, hold, lines };
  };

  it("names where each song plays from: the stream or a copy on the phone", () => {
    const t = withHold();
    t.lag.state(at({}), 0);
    t.lag.state(at({ key: "b", index: 1 }), 5_000);
    t.lag.state(at({ key: "c", index: 2 }), 9_000);
    expect(t.lines.filter((line) => line.startsWith("playback lag: new song"))).toEqual([
      "playback lag: new song source=stream playing=true",
      "playback lag: new song source=local playing=true",
      "playback lag: new song source=unknown playing=true",
    ]);
  });

  it("a song start with a concurrent library save does not wait on it: the save waits for the first sound", async () => {
    const t = withHold();
    const went: string[] = [];
    t.lag.state(at({ state: "buffering", playing: false }), 0);
    expect(t.lag.waitingForFirstSound).toBe(true);
    const save = t.hold.whenFree("library_chunk").then(() => void went.push("library_chunk"));
    t.lag.state(at({ state: "buffering", playing: false, positionMs: 0 }), 3_000);
    for (let turn = 0; turn < 10; turn++) await Promise.resolve();
    expect(went).toEqual([]);
    t.lag.state(at({ playing: true }), 6_000);
    expect(t.lag.waitingForFirstSound).toBe(false);
    await save;
    expect(went).toEqual(["library_chunk"]);
    // A wait for data later in the same song is not a start: nothing is held.
    t.lag.state(at({ state: "buffering", playing: false, positionMs: 30_000 }), 36_000);
    expect(t.hold.holding).toBe(false);
    // The next song holds again until it sounds; pausing it before that lets the save go.
    t.lag.state(at({ key: "b", index: 1, state: "buffering", playing: false }), 40_000);
    expect(t.hold.holding).toBe(true);
    t.lag.state(at({ key: "b", index: 1, state: "buffering", playing: false, playWhenReady: false }), 41_000);
    expect(t.hold.holding).toBe(false);
  });
});

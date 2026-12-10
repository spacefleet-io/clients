// PLAY-LAG-01 (Chris, 2026-12-10): "a laggy playback on any client that has error reporting turned on should send an
// alert to bugsink". Every Parrot player feeds the same song-level edges; Parrot tells rebuffering and a slow start,
// once per song, and the report never names the song.
/**
 * @test-id PARROT-CORE-SONG-LAG-001
 * @level unit
 * @req PLAY-LAG-01[parrot]
 */
import { describe, expect, it } from "bun:test";
import type { PlaybackLagReport } from "@space/shared/playbackLag";
import { createSongLag } from "../src/songLag";

const SUITE = "[song-lag]";

const setup = () => {
  const lines: string[] = [];
  const reports: PlaybackLagReport[] = [];
  const lag = createSongLag({
    info: (line) => {
      lines.push(line);
      console.info(SUITE, line);
    },
    report: (report) => reports.push(report),
  });
  return { lag, lines, reports };
};

describe("Parrot song lag (PLAY-LAG-01)", () => {
  it("reports rebuffering once at the third wait for data, with an anonymous detail line", () => {
    const t = setup();
    t.lag.song(0, true, "stream");
    t.lag.started(500);
    for (const at of [10_000, 20_000, 30_000, 40_000]) {
      t.lag.buffering(true, at);
      t.lag.buffering(false, at + 300);
    }
    expect(t.reports.map((r) => r.fields)).toEqual([{ event: "playback-lagged", code: "rebuffering" }]);
    const detail = t.lines.find((line) => line.startsWith("playback lag detail:"));
    expect(detail).toBe("playback lag detail: cause=rebuffering source=stream stalls=3 stalled=0-5s");
  });

  it("reports one long wait still going, from the clock", () => {
    const t = setup();
    t.lag.song(0, true, "local");
    t.lag.started(200);
    t.lag.buffering(true, 10_000);
    t.lag.tick(14_000, 60, 240);
    expect(t.reports).toHaveLength(0);
    t.lag.tick(15_100, 60, 240);
    expect(t.reports.map((r) => r.cause)).toEqual(["rebuffering"]);
  });

  it("a wait right after a seek or a resume is the refill, not lag", () => {
    const t = setup();
    t.lag.song(0, true, "stream");
    t.lag.started(300);
    t.lag.seeked(10_000);
    t.lag.buffering(true, 10_100);
    t.lag.tick(20_000, 30, 200);
    t.lag.buffering(false, 20_000);
    t.lag.playing(false, 30_000);
    t.lag.playing(true, 40_000);
    t.lag.buffering(true, 40_200);
    t.lag.buffering(false, 48_000);
    expect(t.reports).toHaveLength(0);
  });

  it("reports a slow start, holding the clock while the song is loaded paused", () => {
    const t = setup();
    t.lag.song(0, false, "stream");
    t.lag.tick(60_000, null, null);
    expect(t.reports).toHaveLength(0);
    t.lag.playing(true, 60_000);
    t.lag.started(72_000);
    expect(t.reports.map((r) => r.cause)).toEqual(["slow-start"]);
    expect(t.lines).toContain("playback lag detail: cause=slow-start startup=10-20s source=stream stalls=0 stalled=0-5s");
  });

  it("a new song forgets the last one and may report again", () => {
    const t = setup();
    t.lag.song(0, true, "stream");
    t.lag.tick(11_000, null, null);
    t.lag.song(11_000, true, "stream");
    t.lag.started(11_200);
    t.lag.tick(30_000, null, null);
    t.lag.song(30_000, true, "local");
    t.lag.tick(41_000, null, null);
    expect(t.reports.map((r) => r.cause)).toEqual(["slow-start", "slow-start"]);
  });
});

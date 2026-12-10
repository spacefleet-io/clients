/**
 * @test-id SHARED-PLAYBACK-LAG-001
 * @level unit
 * @req PLAY-LAG-01
 *
 * Laggy playback is reported once per playback, under one fingerprint per cause (the warn line carries only
 * `event=playback-lagged code=<cause>`), with a detail line of fixed words and buckets. Start-up buffering, buffering
 * right after a seek / quality switch / resume, a paused player and software decoding alone are never lag.
 */
import { describe, expect, it } from "vitest";
import {
  codecWord,
  hwdecWord,
  PLAYBACK_LAG_EVENT,
  PLAYBACK_LAG_MESSAGE,
  playbackLagWarnText,
  PlaybackLagOnce,
  rungWord,
  type PlaybackLagReport,
} from "../src/playbackLag";

const make = () => {
  const reports: PlaybackLagReport[] = [];
  const lines: string[] = [];
  const lag = new PlaybackLagOnce({ report: (r) => reports.push(r), log: (line) => lines.push(line) });
  return { lag, reports, lines };
};

/** A playback asked at 0 that showed its first frame at 1 s. */
const started = () => {
  const m = make();
  m.lag.playRequested(0);
  m.lag.started(1_000);
  m.lag.position(600, 2400);
  return m;
};

describe("rebuffering", () => {
  it("reports at the third mid-play stall", () => {
    const { lag, reports } = started();
    for (const at of [20_000, 40_000]) {
      lag.buffering(true, at);
      lag.buffering(false, at + 500);
    }
    expect(reports).toHaveLength(0);
    lag.buffering(true, 60_000);
    expect(reports).toHaveLength(1);
    expect(reports[0].cause).toBe("rebuffering");
    expect(reports[0].fields).toEqual({ event: PLAYBACK_LAG_EVENT, code: "rebuffering" });
    expect(reports[0].message).toBe(PLAYBACK_LAG_MESSAGE);
    expect(reports[0].detail).toContain("cause=rebuffering");
    expect(reports[0].detail).toContain("stalls=3");
    expect(reports[0].detail).toContain("at=25-50%");
  });

  it("reports one stall once it has lasted 5 s, while it still goes on", () => {
    const { lag, reports } = started();
    lag.buffering(true, 20_000);
    lag.tick(24_900);
    expect(reports).toHaveLength(0);
    lag.tick(25_000);
    expect(reports).toHaveLength(1);
    expect(reports[0].detail).toContain("stalls=1");
    expect(reports[0].detail).toContain("stalled=5-30s");
  });

  it("adds up shorter stalls to 5 s", () => {
    const { lag, reports } = started();
    lag.buffering(true, 10_000);
    lag.buffering(false, 12_500);
    lag.buffering(true, 30_000);
    lag.buffering(false, 32_400);
    expect(reports).toHaveLength(0);
    lag.buffering(true, 50_000);
    expect(reports).toHaveLength(1); // third stall
    expect(reports[0].detail).toContain("stalled=0-5s");
  });

  it("never counts the start-up buffering", () => {
    const m = make();
    m.lag.playRequested(0);
    m.lag.buffering(true, 100);
    m.lag.tick(8_000);
    m.lag.buffering(false, 8_000);
    m.lag.started(8_000);
    m.lag.buffering(true, 20_000);
    m.lag.buffering(false, 20_200);
    expect(m.reports).toHaveLength(0);
  });

  it("ignores a stall that begins within 3 s of a seek, quality switch or resume", () => {
    const { lag, reports, lines } = started();
    for (const at of [20_000, 40_000, 60_000]) {
      lag.settle(at);
      lag.buffering(true, at + 2_900);
      lag.tick(at + 9_000);
      lag.buffering(false, at + 9_000);
    }
    expect(reports).toHaveLength(0);
    expect(lines.some((line) => line.includes("ignored"))).toBe(true);
    // 3 s after a settle, a stall counts again.
    lag.settle(80_000);
    lag.buffering(true, 83_000);
    lag.tick(88_000);
    expect(reports).toHaveLength(1);
  });

  it("logs each counted stall's start and end", () => {
    const { lag, lines } = started();
    lag.buffering(true, 20_000);
    lag.buffering(false, 21_000);
    expect(lines.some((line) => line.includes("stall began"))).toBe(true);
    expect(lines.some((line) => line.includes("stall ended"))).toBe(true);
  });
});

describe("decode lag", () => {
  it("reports the first real verdict, with how it lagged", () => {
    const { lag, reports } = started();
    lag.context({ codec: codecWord("hevc"), rung: rungWord(1080), hwdec: hwdecWord("mediacodec"), source: "stream" });
    lag.decodeVerdict("frame-drops", 30_000);
    expect(reports).toHaveLength(1);
    expect(reports[0].cause).toBe("decode-lag");
    expect(reports[0].detail).toBe(
      "playback lag detail: cause=decode-lag how=frame-drops codec=hevc rung=fhd hwdec=hw source=stream stalls=0 stalled=0-5s at=25-50%",
    );
  });

  it("software decoding alone is not lag", () => {
    const { lag, reports } = started();
    lag.decodeVerdict("software-decode", 30_000);
    expect(reports).toHaveLength(0);
  });
});

describe("frames out of order", () => {
  it("reports 10 timestamp warnings within 10 s", () => {
    const { lag, reports } = started();
    lag.timestampWarnings(0, 10_000);
    lag.timestampWarnings(4, 12_000);
    lag.timestampWarnings(9, 15_000);
    expect(reports).toHaveLength(0);
    lag.timestampWarnings(10, 19_000);
    expect(reports).toHaveLength(1);
    expect(reports[0].cause).toBe("frames-out-of-order");
    expect(reports[0].detail).toContain("how=timestamps");
  });

  it("does not report warnings spread wider than 10 s", () => {
    const { lag, reports } = started();
    lag.timestampWarnings(0, 0);
    for (let i = 1; i <= 30; i += 1) lag.timestampWarnings(i, i * 1_200);
    expect(reports).toHaveLength(0);
  });

  it("takes a counter that went back to 0 (a new player) as a fresh start", () => {
    const { lag, reports } = started();
    lag.timestampWarnings(50, 1_000);
    lag.timestampWarnings(0, 2_000);
    lag.timestampWarnings(5, 3_000);
    expect(reports).toHaveLength(0);
    lag.timestampWarnings(10, 4_000);
    expect(reports).toHaveLength(1);
  });
});

describe("slow start", () => {
  it("reports a first frame 10 s or more after play", () => {
    const m = make();
    m.lag.playRequested(0);
    m.lag.started(12_000);
    expect(m.reports).toHaveLength(1);
    expect(m.reports[0].cause).toBe("slow-start");
    expect(m.reports[0].detail).toContain("startup=10-20s");
  });

  it("reports a start still missing 10 s after play", () => {
    const m = make();
    m.lag.playRequested(0);
    m.lag.tick(9_999);
    expect(m.reports).toHaveLength(0);
    m.lag.tick(10_000);
    expect(m.reports).toHaveLength(1);
    expect(m.reports[0].cause).toBe("slow-start");
  });

  it("a quick start is not lag", () => {
    const m = make();
    m.lag.playRequested(0);
    m.lag.started(2_000);
    m.lag.tick(60_000);
    expect(m.reports).toHaveLength(0);
  });
});

describe("once per playback", () => {
  it("reports the first cause only, until reset", () => {
    const { lag, reports } = started();
    lag.decodeVerdict("avsync", 20_000);
    lag.decodeVerdict("frame-drops", 21_000);
    lag.buffering(true, 30_000);
    lag.tick(40_000);
    expect(reports.map((r) => r.cause)).toEqual(["decode-lag"]);
    lag.reset();
    lag.playRequested(50_000);
    lag.started(51_000);
    lag.decodeVerdict("stall", 60_000);
    expect(reports.map((r) => r.cause)).toEqual(["decode-lag", "decode-lag"]);
  });

  it("reset clears the context and the stall count", () => {
    const { lag, reports } = started();
    lag.context({ codec: "hevc" });
    lag.buffering(true, 10_000);
    lag.buffering(false, 10_500);
    lag.buffering(true, 20_000);
    lag.buffering(false, 20_500);
    lag.reset();
    lag.playRequested(30_000);
    lag.started(31_000);
    lag.buffering(true, 40_000);
    lag.buffering(false, 40_500);
    expect(reports).toHaveLength(0);
    lag.decodeVerdict("stall", 50_000);
    expect(reports[0].detail).not.toContain("codec=");
  });
});

describe("observe (polling players)", () => {
  const base = { started: true, buffering: false, seeking: false, paused: false, position: 100, duration: 1000 };

  it("finds the first frame, stall edges and resumes from samples", () => {
    const { lag, reports } = make();
    lag.playRequested(0);
    lag.observe({ ...base, started: false, nowMs: 500 });
    lag.observe({ ...base, nowMs: 1_000 });
    // A user pause, then a resume: buffering right after it is the resume's.
    lag.observe({ ...base, paused: true, nowMs: 10_000 });
    lag.observe({ ...base, nowMs: 20_000 });
    lag.observe({ ...base, buffering: true, nowMs: 21_000 });
    lag.observe({ ...base, buffering: true, nowMs: 29_000 });
    lag.observe({ ...base, nowMs: 29_250 });
    expect(reports).toHaveLength(0);
    // A seek: the same.
    lag.observe({ ...base, seeking: true, nowMs: 40_000 });
    lag.observe({ ...base, buffering: true, nowMs: 41_000 });
    lag.observe({ ...base, buffering: true, nowMs: 49_000 });
    lag.observe({ ...base, nowMs: 49_250 });
    expect(reports).toHaveLength(0);
    // A real mid-play stall.
    lag.observe({ ...base, buffering: true, nowMs: 60_000 });
    lag.observe({ ...base, buffering: true, nowMs: 65_000 });
    expect(reports).toHaveLength(1);
    expect(reports[0].cause).toBe("rebuffering");
    expect(reports[0].detail).toContain("at=0-25%");
  });

  it("a buffering flag while paused is not a stall", () => {
    const { lag, reports } = make();
    lag.playRequested(0);
    lag.observe({ ...base, nowMs: 1_000 });
    lag.observe({ ...base, paused: true, buffering: true, nowMs: 5_000 });
    lag.observe({ ...base, paused: true, buffering: true, nowMs: 60_000 });
    expect(reports).toHaveLength(0);
  });

  it("a player paused before its first frame holds the start clock until play", () => {
    const { lag, reports } = make();
    lag.playRequested(0);
    lag.observe({ ...base, started: false, paused: true, nowMs: 500 });
    lag.observe({ ...base, started: false, paused: true, nowMs: 30_000 });
    expect(reports).toHaveLength(0);
    lag.observe({ ...base, started: false, nowMs: 40_000 });
    lag.observe({ ...base, started: false, nowMs: 49_000 });
    expect(reports).toHaveLength(0);
    lag.observe({ ...base, started: false, nowMs: 50_000 });
    expect(reports.map((r) => r.cause)).toEqual(["slow-start"]);
  });
});

describe("anonymous", () => {
  it("never prints a context value that could name the media", () => {
    const { lag, reports } = started();
    lag.context({ codec: "Baron Noir S01E03.mkv", rung: "1080p", hwdec: "hw", source: "https://silo.example/obj/abc" });
    lag.decodeVerdict("stall", 30_000);
    expect(reports[0].detail).toBe("playback lag detail: cause=decode-lag how=stall hwdec=hw stalls=0 stalled=0-5s at=25-50%");
  });
});

describe("words", () => {
  it("names codecs, rungs and decoders in words only", () => {
    expect(codecWord("h264")).toBe("h264");
    expect(codecWord("avc1.640028")).toBe("h264");
    expect(codecWord("HEVC")).toBe("hevc");
    expect(codecWord("hvc1")).toBe("hevc");
    expect(codecWord("av01")).toBe("av1");
    expect(codecWord("vp09")).toBe("vp9");
    expect(codecWord("flac")).toBe("flac");
    expect(codecWord("mp4a.40.2")).toBe("aac");
    expect(codecWord("mpeg2video")).toBe("other");
    expect(codecWord(null)).toBe("unknown");
    expect(rungWord(2160)).toBe("uhd");
    expect(rungWord(1080)).toBe("fhd");
    expect(rungWord(800)).toBe("hd");
    expect(rungWord(480)).toBe("sd");
    expect(rungWord(360)).toBe("low");
    expect(rungWord(null)).toBe("unknown");
    expect(hwdecWord("no")).toBe("sw");
    expect(hwdecWord("")).toBe("sw");
    expect(hwdecWord("vaapi")).toBe("hw");
    expect(hwdecWord(null)).toBe("unknown");
  });

  it("gives the warn line as one text for consoles that keep only text", () => {
    expect(playbackLagWarnText("rebuffering")).toBe("playback lagged event=playback-lagged code=rebuffering");
  });
});

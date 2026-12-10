// PLAY-LAG-01 (Chris, 2026-12-10): "a laggy playback on any client that has error reporting turned on should send an
// alert to bugsink". Badger phone and TV feed the shared detector from the player's snapshot poll: rebuffering, slow
// start, dropped frames / desync, and mpv's "Invalid video timestamp" warnings; the report never names the media.
/**
 * @test-id BADGER-MOBILE-PLAYBACK-LAG-001
 * @level unit
 * @req PLAY-LAG-01[badger-mobile]
 * @req PLAY-LAG-01[badger-tv]
 */
import { describe, expect, it } from "vitest";
import { createMobileLag, type MobileLag, type MobileLagScreen, type MobileLagSnapshot } from "../src/lib/playback/playbackLagMobile";

const recorder = () => {
  const infos: string[] = [];
  const warns: Array<{ message: string; fields: Record<string, unknown> }> = [];
  return { infos, warns, out: { info: (line: string) => infos.push(line), warn: (message: string, fields: Record<string, unknown>) => warns.push({ message, fields }) } };
};

const snap = (nowMs: number, over: Partial<MobileLagSnapshot> = {}): MobileLagSnapshot => ({
  position: 600 + nowMs / 1000,
  duration: 5400,
  paused: false,
  pausedForCache: false,
  seeking: false,
  cacheDuration: 30,
  hwdec: "mediacodec",
  videoCodec: "hevc",
  videoHeight: 1080,
  frameDrops: 0,
  decoderFrameDrops: 0,
  avsync: 0,
  invalidVideoTimestamps: 0,
  ...over,
});

const screen = (nowMs: number, over: Partial<MobileLagScreen> = {}): MobileLagScreen => ({
  nowMs,
  started: true,
  seekPending: false,
  switching: false,
  fromDownload: false,
  ...over,
});

/** Polls every 500 ms from `from` to `to`. */
const run = (lag: MobileLag, from: number, to: number, s: (t: number) => Partial<MobileLagSnapshot>, sc: (t: number) => Partial<MobileLagScreen> = () => ({})) => {
  for (let t = from; t <= to; t += 500) lag.sample(snap(t, s(t)), screen(t, sc(t)));
};

describe("Badger phone / TV laggy playback", () => {
  it("mpv's timestamp warnings growing fast with drop counters at 0 are frames out of order (Pixel 10 Pro HEVC)", () => {
    const r = recorder();
    const lag = createMobileLag(0, r.out);
    // The counter is process-wide: an earlier episode's 40 warnings are the baseline, not lag.
    run(lag, 0, 10_000, (t) => ({ invalidVideoTimestamps: 40 + Math.max(0, Math.floor((t - 6_000) / 500) * 7) }));
    expect(r.warns).toEqual([{ message: "playback lagged", fields: { event: "playback-lagged", code: "frames-out-of-order" } }]);
    const detail = r.infos.find((l) => l.startsWith("playback lag detail:")) ?? "";
    expect(detail).toContain("cause=frames-out-of-order");
    expect(detail).toContain("codec=hevc");
    expect(detail).toContain("rung=fhd");
    expect(detail).toContain("hwdec=hw");
    expect(detail).toContain("source=stream");
    expect(detail).not.toContain("1080");
  });

  it("three mid-episode waits for data send one rebuffering report", () => {
    const r = recorder();
    const lag = createMobileLag(0, r.out);
    run(lag, 0, 60_000, (t) => ({ pausedForCache: [10_000, 25_000, 40_000].some((s) => t >= s && t < s + 1_000) }));
    expect(r.warns.map((w) => w.fields.code)).toEqual(["rebuffering"]);
  });

  it("a seek's refill, a quality switch's reload and the viewer's pause are not lag", () => {
    const r = recorder();
    const lag = createMobileLag(0, r.out);
    run(lag, 0, 5_000, () => ({}));
    lag.seeked(5_500);
    run(lag, 5_500, 12_000, () => ({ pausedForCache: true }), () => ({ seekPending: true }));
    run(lag, 12_500, 20_000, () => ({ pausedForCache: true, decoderFrameDrops: 0 }), () => ({ switching: true }));
    run(lag, 20_500, 40_000, () => ({ paused: true }));
    expect(r.warns).toEqual([]);
  });

  it("nothing shown 10 s after play was asked is a slow start; a download says so", () => {
    const r = recorder();
    const lag = createMobileLag(0, r.out);
    run(lag, 0, 12_000, () => ({ position: 0 }), () => ({ started: false, fromDownload: true }));
    expect(r.warns.map((w) => w.fields.code)).toEqual(["slow-start"]);
    expect(r.infos.find((l) => l.startsWith("playback lag detail:"))).toContain("source=download");
  });

  it("dropped frames with a healthy buffer are decode lag; software decoding alone is not", () => {
    const quiet = recorder();
    const sw = createMobileLag(0, quiet.out);
    run(sw, 0, 30_000, () => ({ hwdec: "no" }));
    expect(quiet.warns).toEqual([]);

    const r = recorder();
    const lag = createMobileLag(0, r.out);
    run(lag, 0, 30_000, (t) => ({ hwdec: "no", decoderFrameDrops: Math.max(0, Math.floor((t - 5_000) / 500)) * 20 }));
    expect(r.warns.map((w) => w.fields.code)).toEqual(["decode-lag"]);
  });
});

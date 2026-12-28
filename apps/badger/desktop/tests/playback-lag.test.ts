// PLAY-LAG-01 (Chris, 2026-12-10): "a laggy playback on any client that has error reporting turned on should send an
// alert to bugsink". Badger desktop feeds the shared detector from its mpv poll (rebuffering, slow start) and its ABR
// tick (dropped frames / desync); the report never names the media.
/**
 * @test-id BADGER-DESKTOP-PLAYBACK-LAG-001
 * @level unit
 * @req PLAY-LAG-01[badger-desktop]
 */
import { describe, expect, it } from "vitest";
import { createDesktopLag, type DesktopLag, type DesktopLagDecode, type DesktopLagPoll } from "../src/renderer/src/lib/playbackLagDesktop";

const recorder = () => {
  const infos: string[] = [];
  const warns: Array<{ fields: Record<string, unknown>; message: string }> = [];
  return { infos, warns, out: { info: (line: string) => infos.push(line), warn: (fields: Record<string, unknown>, message: string) => warns.push({ fields, message }) } };
};

const playing = (nowMs: number, over: Partial<DesktopLagPoll> = {}): DesktopLagPoll => ({
  nowMs,
  started: true,
  pausedForCache: false,
  paused: false,
  userPaused: false,
  seekPending: false,
  waitingForViewer: false,
  position: 600 + nowMs / 1000,
  duration: 5400,
  ...over,
});

/** Polls every 250 ms from `from` to `to`, waiting for data when `buffering(t)` says so. */
const run = (lag: DesktopLag, from: number, to: number, buffering: (t: number) => boolean) => {
  for (let t = from; t <= to; t += 250) lag.poll(playing(t, { pausedForCache: buffering(t) }));
};

describe("Badger desktop laggy playback", () => {
  it("three mid-movie waits for data send one rebuffering report with only event and code", () => {
    const r = recorder();
    const lag = createDesktopLag(0, r.out);
    run(lag, 0, 60_000, (t) => [10_000, 25_000, 40_000].some((s) => t >= s && t < s + 1_000));
    expect(r.warns).toEqual([{ fields: { event: "playback-lagged", code: "rebuffering" }, message: "playback lagged" }]);
    expect(r.infos.some((l) => l.startsWith("playback lag detail: cause=rebuffering"))).toBe(true);
  });

  it("the detail line says what the app's own uploads were doing, in words", () => {
    const r = recorder();
    const lag = createDesktopLag(0, r.out);
    lag.uploads({ mode: "full", uploadsInFlight: 8 });
    for (let t = 0; t <= 11_000; t += 250) lag.poll(playing(t, { started: false, position: null }));
    expect(r.infos.at(-1)).toContain("cause=slow-start");
    expect(r.infos.at(-1)).toContain("uploads=full inflight=many");
    expect(r.warns).toEqual([{ fields: { event: "playback-lagged", code: "slow-start" }, message: "playback lagged" }]);
  });

  it("a wait the user caused (their pause) or a seek's refill is not lag", () => {
    const r = recorder();
    const lag = createDesktopLag(0, r.out);
    for (let t = 0; t <= 30_000; t += 250) lag.poll(playing(t, { pausedForCache: true, paused: true, userPaused: true }));
    lag.seeked(31_000);
    run(lag, 31_000, 33_000, () => true);
    for (let t = 34_000; t <= 40_000; t += 250) lag.poll(playing(t, { pausedForCache: true, seekPending: true }));
    expect(r.warns).toEqual([]);
  });

  it("no first frame 10 s after play was asked is a slow start", () => {
    const r = recorder();
    const lag = createDesktopLag(0, r.out);
    for (let t = 0; t <= 12_000; t += 250) lag.poll(playing(t, { started: false, position: null }));
    expect(r.warns.map((w) => w.fields.code)).toEqual(["slow-start"]);
  });

  it("the time the viewer spends on the resume prompt is not a slow start; the clock starts at their answer", () => {
    // BADGER-DESKTOP-30: the prompt stayed open 8 s with no mpv, then "start over" was still loading 2 s later and the
    // report fired; the 10 s count starts at the answer.
    const r = recorder();
    const lag = createDesktopLag(0, r.out);
    for (let t = 0; t < 8_000; t += 250) lag.poll(playing(t, { started: false, paused: null, pausedForCache: null, position: null, waitingForViewer: true }));
    for (let t = 8_000; t < 11_000; t += 250) lag.poll(playing(t, { started: false, position: null }));
    expect(r.warns).toEqual([]);
    for (let t = 11_000; t <= 20_000; t += 250) lag.poll(playing(t, { started: false, position: null }));
    expect(r.warns.map((w) => w.fields.code)).toEqual(["slow-start"]);
  });

  it("dropped frames with a healthy buffer are decode lag, with codec / rung / hwdec words and no label", () => {
    const r = recorder();
    const lag = createDesktopLag(0, r.out);
    run(lag, 0, 2_000, () => false);
    const decode = (nowMs: number, droppedFrames: number): DesktopLagDecode => ({
      nowMs,
      timePos: nowMs / 1000,
      paused: false,
      seeking: false,
      pausedForCache: false,
      droppedFrames,
      avsyncSeconds: 0,
      bufferSeconds: 30,
      hwdec: "no",
      codec: "hevc",
      quality: "1080p",
    });
    for (let i = 0; i <= 20; i += 1) lag.decode(decode(5_000 + i * 1_000, i * 40));
    expect(r.warns.map((w) => w.fields.code)).toEqual(["decode-lag"]);
    const detail = r.infos.find((l) => l.startsWith("playback lag detail:")) ?? "";
    expect(detail).toContain("codec=hevc");
    expect(detail).toContain("rung=fhd");
    expect(detail).toContain("hwdec=sw");
    expect(detail).not.toContain("1080");
  });
});

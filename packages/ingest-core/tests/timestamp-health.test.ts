/**
 * @test-id INGEST-TS-HEALTH-001
 * @req INGS-SOURCE-04
 * @level unit + integration
 * @why A file whose video timestamps collapse (runs of frames sharing one
 *      timestamp, the Baron Noir case) judders on every player while drop
 *      counters stay at 0, and copying it as the original keeps the damage
 *      forever. The import window must flag it, and must NOT flag healthy
 *      files whose timestamps merely look odd: B-frame reordering (packets out
 *      of display order) and variable frame rate (uneven gaps).
 * @covers packages/ingest-core/src/timestampHealth.ts: assessPacketTimestamps, probeVideoTimestampHealth,
 *         estimateSourceReencode
 * @risk Integration cases need ffmpeg (libx264 + libx265) and ffprobe — skipped when unavailable; the fixtures use only what the shipped bundle has.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runFfmpeg } from "@space/ffmpeg";
import { requireMediaBinary, syntheticYuvInput, writeSyntheticYuv, writeToneWav } from "@space/media-deps";
import {
  DAMAGED_COLLAPSED_RATIO,
  assessPacketTimestamps,
  estimateSourceReencode,
  probeVideoTimestampHealth,
} from "../src/timestampHealth";

const SUITE = "INGEST-TS-HEALTH-001";

const ffmpegAvailable = requireMediaBinary(
  "ffmpeg",
  await runFfmpeg(["-version"]).then(
    () => true,
    () => false,
  ),
);

const cfr = (count: number, fps = 25, start = 0) => Array.from({ length: count }, (_, n) => start + n / fps);

/** Decode order of a 3-B-frame GOP: I P B B B P B B B … (display order shuffled per mini-GOP). */
const bframeOrder = (pts: number[]) => {
  const out: number[] = [];
  for (let index = 0; index < pts.length; index += 4) {
    const group = pts.slice(index, index + 4);
    out.push(group[group.length - 1]!, ...group.slice(0, -1));
  }
  return out;
};

describe("assessPacketTimestamps (pure)", () => {
  it("passes a constant frame rate", () => {
    const verdict = assessPacketTimestamps([cfr(500)]);
    console.info(`[${SUITE}:cfr] ratio=${verdict.collapsedRatio} collapsed=${verdict.collapsedGaps}`);
    expect(verdict.damaged).toBe(false);
    expect(verdict.collapsedGaps).toBe(0);
  });

  it("passes B-frame packet order (order is not damage)", () => {
    const verdict = assessPacketTimestamps([bframeOrder(cfr(500, 23.976))]);
    console.info(`[${SUITE}:bframes] ratio=${verdict.collapsedRatio}`);
    expect(verdict.damaged).toBe(false);
  });

  it("passes variable frame rate (uneven gaps are not damage)", () => {
    // Drop every 7th frame and every 13th: gaps of 1x and 2x the frame time.
    const pts = cfr(700).filter((_, n) => n % 7 !== 3 && n % 13 !== 5);
    const verdict = assessPacketTimestamps([pts]);
    console.info(`[${SUITE}:vfr] packets=${verdict.packets} ratio=${verdict.collapsedRatio}`);
    expect(verdict.damaged).toBe(false);
  });

  it("flags runs of frames sharing one timestamp (Baron Noir pattern)", () => {
    const pts = cfr(500).map((_, n) => Math.floor(n / 8) * (8 / 25));
    const verdict = assessPacketTimestamps([pts]);
    console.info(`[${SUITE}:collapsed] ratio=${verdict.collapsedRatio} collapsed=${verdict.collapsedGaps}`);
    expect(verdict.damaged).toBe(true);
    expect(verdict.collapsedRatio).toBeGreaterThan(0.8);
  });

  it("flags timestamps ffmpeg guessed 1 ms apart (not exact duplicates)", () => {
    const pts = cfr(500).map((_, n) => Math.floor(n / 8) * (8 / 25) + (n % 8) * 0.001);
    const verdict = assessPacketTimestamps([pts]);
    console.info(`[${SUITE}:guessed] ratio=${verdict.collapsedRatio}`);
    expect(verdict.damaged).toBe(true);
  });

  it("flags a file whose damage is only in the middle window", () => {
    const head = cfr(1500);
    const middle = cfr(750, 25, 1800).map((_, n) => 1800 + Math.floor(n / 5) * (5 / 25));
    const verdict = assessPacketTimestamps([head, middle]);
    console.info(`[${SUITE}:middle] ratio=${verdict.collapsedRatio} windows=${JSON.stringify(verdict.windows)}`);
    expect(verdict.damaged).toBe(true);
  });

  it("passes a stray duplicate below the threshold", () => {
    const pts = cfr(500);
    pts[100] = pts[99]!; // one collapsed gap out of 499
    const verdict = assessPacketTimestamps([pts]);
    console.info(`[${SUITE}:stray] ratio=${verdict.collapsedRatio}`);
    expect(verdict.collapsedRatio).toBeLessThan(DAMAGED_COLLAPSED_RATIO);
    expect(verdict.damaged).toBe(false);
  });

  it("does not judge a window with too few packets", () => {
    const verdict = assessPacketTimestamps([[0, 0, 0, 0, 0]]);
    console.info(`[${SUITE}:short] packets=${verdict.packets} damaged=${verdict.damaged}`);
    expect(verdict.damaged).toBe(false);
  });

  it("flags a window where every packet shares one timestamp", () => {
    const verdict = assessPacketTimestamps([Array.from({ length: 100 }, () => 3)]);
    expect(verdict.damaged).toBe(true);
  });
});

describe("probeVideoTimestampHealth (real ffmpeg fixtures)", () => {
  let root = "";
  const fixture = (name: string) => join(root, name);

  beforeAll(async () => {
    if (!ffmpegAvailable) return;
    root = mkdtempSync(join(tmpdir(), "sf-ts-health-"));
    console.info(`[${SUITE}:setup] root=${root}`);
    // CI runs the shipped ffmpeg bundle: no testsrc2 source, no select filter, no setts bitstream filter, and an
    // 8-bit-only libx265. The clip is raw block noise read with the rawvideo demuxer (@space/media-deps syntheticMedia).
    // Every encode is `-preset ultrafast`: the verdicts read packet timestamps only, and ultrafast gives the same packet
    // counts, B-frame reordering and collapsed timestamps for a quarter of the CPU (13 s instead of 52 s on 2 idle cores);
    // at the default presets this hook ran past its 120 s on a loaded quick-checks runner (run 76365).
    const yuv = fixture("source.yuv");
    writeSyntheticYuv(yuv, { width: 320, height: 240, frames: 50 });
    const input = (rate: number) => ["-y", "-v", "error", ...syntheticYuvInput(yuv, { width: 320, height: 240, rate, seconds: 20 })];
    await runFfmpeg(
      [...input(25), "-c:v", "libx264", "-preset", "ultrafast", "-bf", "3", "-g", "50", "-pix_fmt", "yuv420p", fixture("healthy-h264.mkv")],
      { progress: { enabled: false } },
    );
    await runFfmpeg(
      [
        ...input(25),
        "-c:v", "libx265", "-preset", "ultrafast", "-x265-params", "log-level=error:bframes=4", "-pix_fmt", "yuv420p",
        fixture("healthy-hevc.mkv"),
      ],
      { progress: { enabled: false } },
    );
    // Variable frame rate: 22 fps frames placed on a 1/25 s grid keep their own slot, so the gaps are 1x and 2x the
    // frame time (no frame shares a slot, none is duplicated).
    await runFfmpeg(
      [
        ...input(22),
        "-fps_mode", "vfr", "-enc_time_base", "1/25",
        "-c:v", "libx264", "-preset", "ultrafast", "-bf", "3", "-pix_fmt", "yuv420p", fixture("vfr.mkv"),
      ],
      { progress: { enabled: false } },
    );
    // Collapsed timestamps: every frame keeps its demuxed timestamp on an 8/25 s time base, so frames 0-7 share one
    // timestamp, 8-15 the next…
    await runFfmpeg(
      [
        ...input(25),
        "-fps_mode", "passthrough", "-enc_time_base", "8/25",
        "-c:v", "libx265", "-preset", "ultrafast", "-x265-params", "log-level=error:bframes=4", "-pix_fmt", "yuv420p", fixture("broken.mkv"),
      ],
      { progress: { enabled: false } },
    );
    // The same damaged video with a PCM track: the audio pass after the re-encode encodes it to AAC. The shipped bundle
    // has no lavfi audio source, no s16le demuxer and no PCM encoder, so the tone is a .wav file (wav demuxer) whose
    // PCM stream is copied into the mkv as is.
    const wav = fixture("tone.wav");
    writeToneWav(wav, { hz: 440, seconds: 20 });
    await runFfmpeg(
      [
        "-y", "-v", "error", "-i", fixture("broken.mkv"), "-i", wav,
        "-map", "0:v", "-map", "1:a", "-c", "copy", fixture("broken-audio.mkv"),
      ],
      { progress: { enabled: false } },
    );
    console.info(`[${SUITE}:setup] broken-audio.mkv = broken.mkv video + ${wav} (pcm_s16le, copied)`);
    console.info(`[${SUITE}:setup] fixtures ready`);
  }, 120_000);

  afterAll(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  it.skipIf(!ffmpegAvailable).each([
    ["healthy-h264.mkv", false],
    ["healthy-hevc.mkv", false],
    ["vfr.mkv", false],
    ["broken.mkv", true],
  ] as const)("%s → damaged=%s", async (name, expected) => {
    const verdict = await probeVideoTimestampHealth(fixture(name));
    console.info(
      `[${SUITE}:probe] fixture=${name} packets=${verdict.packets} collapsed=${verdict.collapsedGaps} ` +
        `ratio=${verdict.collapsedRatio.toFixed(4)} duration=${verdict.durationSeconds} damaged=${verdict.damaged}`,
    );
    expect(verdict.packets).toBeGreaterThanOrEqual(400);
    expect(verdict.damaged).toBe(expected);
  });

  it.skipIf(!ffmpegAvailable)("measures the re-encode under the real concurrency, video then audio", async () => {
    const estimate = await estimateSourceReencode(fixture("broken-audio.mkv"), {
      durationSeconds: 20,
      sourceQuality: "240p",
      frameRate: 25,
      concurrency: 2,
      audioStreams: [0],
    });
    console.info(`[${SUITE}:estimate] ${JSON.stringify(estimate)}`);
    expect(estimate.codec).toBe("h264");
    expect(estimate.sampleSeconds).toBe(10);
    // One measured speed per number of encodes running at once, 1..concurrency.
    expect(estimate.videoSpeeds).toHaveLength(2);
    for (const speed of estimate.videoSpeeds) expect(speed).toBeGreaterThan(0);
    expect(estimate.audioSpeed).toBeGreaterThan(0);
  });

  it.skipIf(!ffmpegAvailable)("a file with no audio to encode has no audio pass", async () => {
    const estimate = await estimateSourceReencode(fixture("broken.mkv"), {
      durationSeconds: 20,
      sourceQuality: "240p",
      frameRate: 25,
      concurrency: 1,
      audioStreams: [],
    });
    console.info(`[${SUITE}:estimate-no-audio] ${JSON.stringify(estimate)}`);
    expect(estimate.videoSpeeds).toHaveLength(1);
    expect(estimate.audioSpeed).toBeNull();
  });
});

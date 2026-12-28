/**
 * @test-id INGEST-1080P-ESTIMATE-001
 * @level integration
 * @why The import window tells the user how long the 1080p version takes and how much
 *      it stores, from short pieces of the file. The size must match what encoding the
 *      whole file gives, and nothing may be left behind on the disk.
 * @covers packages/ingest-core/src/above1080pEstimate.ts: estimate1080pVersion
 * @risk Requires ffmpeg (libx264) and ffprobe — skipped when unavailable.
 */

import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getDesktopPlatform } from "@space/desktop-platform";
import { runFfmpeg } from "@space/ffmpeg";
import { requireMediaBinary, syntheticYuvInput, WAV_CHANNEL_MASKS, writeSyntheticYuv, writeToneWav } from "@space/media-deps";
import { estimate1080pVersion } from "../src/above1080pEstimate";
import { buildVideoEncoderArgs } from "../src/mediaProcessor";

const ffmpegAvailable = requireMediaBinary(
  "ffmpeg",
  await runFfmpeg(["-version"]).then(
    () => true,
    () => false,
  ),
);

const run = async (args: string[]) => {
  const { code } = await runFfmpeg(["-y", "-v", "error", ...args], { progress: { enabled: false } });
  expect(code).toBe(0);
};

describe("estimating the 1080p version (real ffmpeg)", () => {
  let root = "";
  let scratch = "";
  let input = "";

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "sf-1080p-estimate-test-"));
    scratch = join(root, "tmp");
    mkdirSync(scratch);
    input = join(root, "film.mkv");
    if (!ffmpegAvailable) return;
    const yuv = join(root, "film.yuv");
    const wav = join(root, "film.wav");
    // 12 frames a second in large blocks: the test encodes about 90 s of this film, on runners that are often busy.
    writeSyntheticYuv(yuv, { width: 2560, height: 1070, frames: 12, blockSize: 64 });
    writeToneWav(wav, { hz: 440, seconds: 40, channelMask: WAV_CHANNEL_MASKS.stereo });
    await run([
      ...syntheticYuvInput(yuv, { width: 2560, height: 1070, rate: 12, seconds: 40 }), "-i", wav,
      // Before the second -i, the helper's own -t bounds the sound, not the looped picture. MP3 because the estimate
      // times the sound only when it is not AAC already, and the shipped ffmpeg has no AC-3 encoder.
      "-t", "40", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "libmp3lame", input,
    ]);
  }, 120_000);

  afterAll(() => {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  it.skipIf(!ffmpegAvailable)(
    "gives the size of the whole version, a speed per load level, and leaves no file",
    async () => {
      vi.stubEnv("TMPDIR", scratch);
      const estimate = await estimate1080pVersion(input, { concurrency: 2 });
      console.info("[INGEST-1080P-ESTIMATE-001]", estimate);
      expect(readdirSync(scratch)).toEqual([]);
      expect(estimate.durationSeconds).toBeCloseTo(40, 0);
      expect(estimate.videoSpeeds).toHaveLength(2);
      for (const speed of [...estimate.videoSpeeds, estimate.audioSpeed!]) expect(speed).toBeGreaterThan(0);

      const whole = join(root, "whole.mkv");
      const vaapiDevice = estimate.encoder === "vaapi" ? getDesktopPlatform().hardware.deviceFor("vaapi") : null;
      const { preArgs, encoderArgs } = buildVideoEncoderArgs(estimate.encoder, vaapiDevice, "1080p", 802);
      await run([...preArgs, "-i", input, "-map", "0:v:0", ...encoderArgs, whole]);
      const expected = statSync(whole).size + (128_000 * 40) / 8;
      console.info("[INGEST-1080P-ESTIMATE-001] whole version", { expected, ratio: estimate.sizeBytes / expected });
      expect(Math.abs(estimate.sizeBytes / expected - 1)).toBeLessThan(0.15);

      // Beside the original, only the picture is made and stored.
      const beside = await estimate1080pVersion(input, { concurrency: 1, pictureOnly: true });
      expect(beside.audioSpeed).toBeNull();
      expect(Math.abs(beside.sizeBytes / statSync(whole).size - 1)).toBeLessThan(0.15);
    },
    180_000,
  );
});

/**
 * @test-id INGEST-CAP-1080P-001
 * @req INGS-QUAL-06[runtime]
 * @level integration
 * @why On a plan without 2K/4K the user may import a 1080p version instead. The
 *      file stored as the title's main version must then really be 1080p (by its
 *      width too: a 3840x1600 film is 1920x800), and the original never stored.
 * @covers packages/ingest-core/src/mediaProcessor.ts: produceMediaOutputs (cap1080p)
 * @risk Requires ffmpeg (libx264) and ffprobe — skipped when unavailable.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runFfmpeg, runFfprobe } from "@space/ffmpeg";
import { requireMediaBinary, syntheticYuvInput, WAV_CHANNEL_MASKS, writeSyntheticYuv, writeToneWav } from "@space/media-deps";
import { configureMediaIngestRuntime, produceMediaOutputs } from "../src/mediaProcessor";

const SUITE = "INGEST-CAP-1080P-001";

const ffmpegAvailable = requireMediaBinary(
  "ffmpeg",
  await runFfmpeg(["-version"]).then(
    () => true,
    () => false,
  ),
);

describe("importing a 1080p version of a video above 1080p (real ffmpeg)", () => {
  let root = "";

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "sf-cap-1080p-"));
    configureMediaIngestRuntime({
      resolveJobDir: (userId, jobId) => join(root, "jobs", userId, jobId),
      encryptMediaObject: () => {
        throw new Error("produceMediaOutputs must not encrypt");
      },
      uploadStorageObject: async () => {
        throw new Error("produceMediaOutputs must not upload");
      },
    });
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  const importCapped = async (width: number, height: number, reencodeSource: boolean) => {
    const jobId = `j-${width}x${height}-${reencodeSource}`;
    const yuv = join(root, `${jobId}.yuv`);
    const wav = join(root, `${jobId}.wav`);
    const input = join(root, `${jobId}.mkv`);
    writeSyntheticYuv(yuv, { width, height, frames: 10 });
    writeToneWav(wav, { hz: 440, seconds: 2, channelMask: WAV_CHANNEL_MASKS.stereo });
    await runFfmpeg(
      [
        "-y", "-v", "error", ...syntheticYuvInput(yuv, { width, height, rate: 10, seconds: 2 }),
        "-i", wav,
        // Before the second -i, the helper's own -t bounds the sound, not the looped picture.
        "-t", "2", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", input,
      ],
      { progress: { enabled: false } },
    );
    const logs: string[] = [];
    const { stateStore } = await produceMediaOutputs({
      userId: "u1",
      jobId,
      inputPath: input,
      includeSource: true,
      cap1080p: true,
      reencodeSource,
      includeFallback: false,
      targetVariants: [],
      includeAudio: true,
      includeSubtitles: false,
      includeChapters: false,
      onLog: (line) => logs.push(line),
    });
    const { outputs } = stateStore.getState();
    const videos = outputs.filter((output) => output.id.startsWith("video-"));
    expect(videos.map((output) => output.id)).toEqual(["video-source"]);
    const stored = videos[0]!;
    const joined = join(root, `${jobId}.mp4`);
    writeFileSync(
      joined,
      Buffer.concat([readFileSync(stored.init!.path), ...stored.segments.map((segment) => readFileSync(segment.path))]),
    );
    const probe = await runFfprobe<{
      streams?: Array<{ codec_name?: string; width?: number; height?: number; nb_read_packets?: string }>;
    }>([
      "-v", "error", "-count_packets", "-select_streams", "v:0",
      "-show_entries", "stream=codec_name,width,height,nb_read_packets", "-of", "json", joined,
    ]);
    const picture = probe.data.streams![0]!;
    console.info(`[${SUITE}:${jobId}]`, { picture, outputs: outputs.map((output) => output.id), logs: logs.slice(0, 5) });
    return { stored, picture, outputs };
  };

  it.skipIf(!ffmpegAvailable).each([
    { width: 3840, height: 1600, reencodeSource: false, expected: [1920, 800] },
    // 802 lines high makes 1918.8 wide, which the scaler rounds down to an even width.
    { width: 2560, height: 1070, reencodeSource: false, expected: [1918, 802] },
    { width: 2560, height: 1440, reencodeSource: true, expected: [1920, 1080] },
  ])(
    "stores $width x $height as 1080p, with its sound (damaged timestamps: $reencodeSource)",
    async ({ width, height, reencodeSource, expected }) => {
      const { stored, picture, outputs } = await importCapped(width, height, reencodeSource);
      expect([picture.width, picture.height]).toEqual(expected);
      expect(picture.codec_name).toBe("h264");
      expect(Number(picture.nb_read_packets)).toBe(20);
      expect(stored).toMatchObject({ quality: "1080p", codec: "h264" });
      expect(outputs.some((output) => output.id.startsWith("audio"))).toBe(true);
    },
    120_000,
  );
});

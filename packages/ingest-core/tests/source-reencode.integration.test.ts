/**
 * @test-id INGEST-SOURCE-REENCODE-001
 * @req INGS-SOURCE-04
 * @level integration
 * @why A source whose video timestamps collapse (runs of frames sharing one
 *      timestamp) keeps the damage when copied as the original, and every
 *      player judders on it. When the user picks "Re-encode to fix" at import,
 *      the original must be encoded from its decoded frames with fresh
 *      timestamps: every frame its own timestamp, evenly spaced, none lost.
 * @covers packages/ingest-core/src/mediaProcessor.ts: produceMediaOutputs (reencodeSource),
 *         packages/ingest-core/src/timestampHealth.ts: buildSourceReencodeArgs
 * @risk Requires ffmpeg (libx264 + libx265) and ffprobe — skipped when unavailable.
 */

import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runFfmpeg, runFfprobe } from "@space/ffmpeg";
import { requireMediaBinary, syntheticYuvInput, writeSyntheticYuv } from "@space/media-deps";
import { configureMediaIngestRuntime, produceMediaOutputs } from "../src/mediaProcessor";
import { assessPacketTimestamps, probeVideoTimestampHealth } from "../src/timestampHealth";
import type { QualityPreset } from "../src/quality";

const SUITE = "INGEST-SOURCE-REENCODE-001";

const ffmpegAvailable = requireMediaBinary(
  "ffmpeg",
  await runFfmpeg(["-version"]).then(
    () => true,
    () => false,
  ),
);

describe("re-encoding a source with damaged timestamps (real ffmpeg)", () => {
  let root = "";
  let broken = "";

  beforeAll(async () => {
    if (!ffmpegAvailable) return;
    root = mkdtempSync(join(tmpdir(), "sf-source-reencode-"));
    console.info(`[${SUITE}:setup] root=${root}`);
    const yuv = join(root, "source.yuv");
    broken = join(root, "broken.mkv");
    // CI runs the shipped ffmpeg bundle: no testsrc2 source, no setts bitstream filter, an 8-bit-only libx265. The clip
    // is raw block noise (@space/media-deps syntheticMedia); every frame keeps its demuxed timestamp on an 8/25 s time
    // base, so frames 0-7 share one timestamp, 8-15 the next…
    writeSyntheticYuv(yuv, { width: 320, height: 240, frames: 50 });
    await runFfmpeg(
      [
        "-y", "-v", "error", ...syntheticYuvInput(yuv, { width: 320, height: 240, rate: 25, seconds: 20 }),
        "-fps_mode", "passthrough", "-enc_time_base", "8/25",
        "-c:v", "libx265", "-x265-params", "log-level=error:bframes=4", "-pix_fmt", "yuv420p", broken,
      ],
      { progress: { enabled: false } },
    );
    const before = await probeVideoTimestampHealth(broken);
    console.info(`[${SUITE}:fixture] broken packets=${before.packets} ratio=${before.collapsedRatio.toFixed(4)}`);
    expect(before.damaged).toBe(true);
    configureMediaIngestRuntime({
      resolveJobDir: (userId, jobId) => join(root, "jobs", userId, jobId),
      encryptMediaObject: () => {
        throw new Error("produceMediaOutputs must not encrypt");
      },
      uploadStorageObject: async () => {
        throw new Error("produceMediaOutputs must not upload");
      },
    });
  }, 120_000);

  afterAll(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  /** Produce one DASH rendition (the original by default), join init + segments into one file, read back its video packet timestamps. */
  const produceSource = async (
    jobId: string,
    reencodeSource: boolean,
    rendition: { outputId: string; targetVariants: QualityPreset[] } = { outputId: "video-source", targetVariants: [] },
  ) => {
    const logs: string[] = [];
    const result = await produceMediaOutputs({
      userId: "u1",
      jobId,
      inputPath: broken,
      includeSource: true,
      reencodeSource,
      includeFallback: false,
      targetVariants: rendition.targetVariants,
      includeAudio: false,
      includeSubtitles: false,
      includeChapters: false,
      onLog: (line) => logs.push(line),
    });
    const source = result.stateStore.getState().outputs.find((output) => output.id === rendition.outputId);
    expect(source?.init?.path).toBeTruthy();
    const joined = join(root, `${jobId}.mp4`);
    writeFileSync(
      joined,
      Buffer.concat([readFileSync(source!.init!.path), ...source!.segments.map((segment) => readFileSync(segment.path))]),
    );
    const probe = await runFfprobe<{ packets?: Array<{ pts_time?: string }>; format?: { duration?: string } }>([
      "-v", "error", "-select_streams", "v:0", "-show_entries", "packet=pts_time", "-of", "json", joined,
    ]);
    const pts = (probe.data.packets ?? []).map((packet) => Number(packet.pts_time)).filter(Number.isFinite);
    const sorted = [...pts].sort((a, b) => a - b);
    const distinct = new Set(pts.map((value) => value.toFixed(6))).size;
    console.info(
      `[${SUITE}:${jobId}] codec=${source!.codec} codecString=${source!.codecString} segments=${source!.segments.length} ` +
        `packets=${pts.length} distinct=${distinct} first=${sorted[0]} last=${sorted[sorted.length - 1]} ` +
        `dir=${readdirSync(source!.outputDir).length} files`,
    );
    return { source: source!, pts, sorted, distinct, logs };
  };

  it.skipIf(!ffmpegAvailable)(
    "re-encodes the original with one distinct, evenly spaced timestamp per frame",
    async () => {
      const { source, pts, sorted, distinct, logs } = await produceSource("j-reencode", true);
      expect(logs.some((line) => line.includes("re-encoding the original with fresh timestamps"))).toBe(true);
      expect(source.codec).toBe("h264");
      expect(source.codecString).toMatch(/^avc1/);
      // No frame lost or duplicated: 20 s at 25 fps.
      expect(pts.length).toBe(500);
      expect(distinct).toBe(pts.length);
      const gaps = sorted.slice(1).map((value, index) => value - sorted[index]!);
      const minGap = Math.min(...gaps);
      const maxGap = Math.max(...gaps);
      console.info(`[${SUITE}:gaps] min=${minGap.toFixed(6)} max=${maxGap.toFixed(6)}`);
      expect(minGap).toBeCloseTo(0.04, 3);
      expect(maxGap).toBeCloseTo(0.04, 3);
      expect(assessPacketTimestamps([pts]).damaged).toBe(false);
    },
    120_000,
  );

  it.skipIf(!ffmpegAvailable)(
    "encodes the smaller renditions made at import with the same fresh timestamps",
    async () => {
      const { source, pts, sorted, distinct } = await produceSource("j-variant", true, {
        outputId: "video-360p-h264",
        targetVariants: ["360p"],
      });
      expect(source.quality).toBe("360p");
      expect(pts.length).toBe(500);
      expect(distinct).toBe(pts.length);
      const gaps = sorted.slice(1).map((value, index) => value - sorted[index]!);
      console.info(`[${SUITE}:variant-gaps] min=${Math.min(...gaps).toFixed(6)} max=${Math.max(...gaps).toFixed(6)}`);
      expect(Math.min(...gaps)).toBeCloseTo(0.04, 3);
      expect(Math.max(...gaps)).toBeCloseTo(0.04, 3);
    },
    120_000,
  );

  it.skipIf(!ffmpegAvailable)(
    "copies the original as-is (damage included) when the user did not ask for the fix",
    async () => {
      const { source, pts, logs } = await produceSource("j-copy", false);
      expect(logs.some((line) => line.includes("re-encoding the original"))).toBe(false);
      expect(source.codec).toBe("hevc");
      expect(assessPacketTimestamps([pts]).damaged).toBe(true);
    },
    120_000,
  );
});

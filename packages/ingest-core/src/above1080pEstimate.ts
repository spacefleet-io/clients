/**
 * INGS-QUAL-06: how long the 1080p version of a video above 1080p takes on this computer, and how much it stores.
 *
 * A few short pieces spread through the file are encoded with the settings the import uses (`buildVideoEncoderArgs`,
 * on the encoder it picks), then scaled to the full length. Runs in the desktop main process, which owns the encoder
 * detection.
 */
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getDesktopPlatform } from "@space/desktop-platform";
import { runFfprobe } from "@space/ffmpeg";
import { buildFfmpegThreadArgs } from "@space/ffmpeg/resourcePolicy";
import { heightFitting1080p } from "@space/shared/above1080p";
import { aacBitrateKbps, buildVideoEncoderArgs, detectEncoder, type VideoEncoder } from "./mediaProcessor";
import { ESTIMATE_SAMPLE_SECONDS, sampleStarts, timeAudioSample, timeSample } from "./timestampHealth";

/** Pieces encoded one after another, for the size and the speed of a lone encode. */
const LONE_PIECES = 3;
/** ffmpeg's default AAC bitrate, for one channel and for two. */
const DEFAULT_AAC_KBPS = { mono: 69, stereo: 128 };

export type Above1080pEstimate = {
  encoder: Exclude<VideoEncoder, "copy">;
  durationSeconds: number;
  /** Picture and sound of the 1080p version; the picture alone with `pictureOnly`. */
  sizeBytes: number;
  /** Source seconds per wall second of one encode while `c` run at once, at index `c - 1` (see `scheduleReencodes`). */
  videoSpeeds: number[];
  /** Speed of the AAC pass that follows the picture; null when no track needs encoding. */
  audioSpeed: number | null;
};

type ProbeStream = {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  channels?: number;
  channel_layout?: string;
};

export const estimate1080pVersion = async (
  inputPath: string,
  options: {
    /** Encodes the import runs at once: the cap of their lane on this computer. */
    concurrency: number;
    /** The version is stored beside the original, whose sound it shares. */
    pictureOnly?: boolean;
    ffmpegPath?: string;
    ffprobePath?: string;
  }
): Promise<Above1080pEstimate> => {
  const { data } = await runFfprobe<{ streams?: ProbeStream[]; format?: { duration?: string } }>(
    ["-v", "error", "-show_streams", "-show_format", "-of", "json", inputPath],
    options.ffprobePath ? { ffprobePath: options.ffprobePath } : undefined
  );
  const streams = data.streams ?? [];
  const picture = streams.find((stream) => stream.codec_type === "video");
  const duration = Number(data.format?.duration);
  if (!picture || !(duration > 0)) throw new Error("ABOVE_1080P_ESTIMATE_NO_VIDEO");
  const sounds = options.pictureOnly ? [] : streams.filter((stream) => stream.codec_type === "audio");
  // An AAC track is copied: it costs no time.
  const audioStreams = sounds.flatMap((stream, index) => (stream.codec_name === "aac" ? [] : [index]));
  const height = heightFitting1080p(picture.width ?? 0, picture.height ?? 0);
  const sampleSeconds = Math.min(ESTIMATE_SAMPLE_SECONDS, duration);
  const concurrency = Math.max(1, Math.trunc(options.concurrency));
  const scratch = await mkdtemp(join(tmpdir(), "sf-1080p-estimate-"));

  const measure = async (encoder: Exclude<VideoEncoder, "copy">) => {
    const vaapiDevice = encoder === "vaapi" ? getDesktopPlatform().hardware.deviceFor("vaapi") : null;
    const { preArgs, encoderArgs } = buildVideoEncoderArgs(encoder, vaapiDevice, "1080p", height);
    const threads = buildFfmpegThreadArgs({ softwareEncoder: encoder === "cpu", x265: false });
    const encodePiece = async (start: number, index: number) => {
      const output = join(scratch, `${index}.mkv`);
      const speed = await timeSample(
        [
          "-y", ...preArgs, ...threads.input, "-ss", start.toFixed(3), "-i", inputPath, "-t", String(sampleSeconds),
          "-map", "0:v:0", "-an", "-sn", "-dn", ...encoderArgs, ...threads.output,
        ],
        sampleSeconds,
        options.ffmpegPath,
        ["-f", "matroska", output]
      );
      return { speed, bytes: (await stat(output)).size };
    };
    const lone: Array<{ speed: number; bytes: number }> = [];
    for (const start of sampleStarts(LONE_PIECES, duration, sampleSeconds)) lone.push(await encodePiece(start, 0));
    const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
    const videoSpeeds = [mean(lone.map(({ speed }) => speed))];
    for (let count = 2; count <= concurrency; count += 1) {
      const pieces = await Promise.all(sampleStarts(count, duration, sampleSeconds).map(encodePiece));
      videoSpeeds.push(mean(pieces.map(({ speed }) => speed)));
    }
    return { encoder, videoSpeeds, videoBytes: (mean(lone.map(({ bytes }) => bytes)) / sampleSeconds) * duration };
  };

  try {
    const encoder = await detectEncoder();
    // The import falls back to the processor when the graphics card refuses a file: so does its estimate.
    const video = await measure(encoder).catch((error: unknown) => {
      if (encoder === "cpu") throw error;
      console.warn(`[above-1080p] estimate failed on ${encoder}, measuring on the processor: ${String(error)}`);
      return measure("cpu");
    });
    const audioSpeed =
      audioStreams.length > 0
        ? await timeAudioSample(inputPath, { durationSeconds: duration, audioStreams, ffmpegPath: options.ffmpegPath })
        : null;
    const audioKbps = sounds.reduce(
      (sum, { channels, channel_layout }) =>
        sum +
        (aacBitrateKbps(channels ?? null, channel_layout ?? null) ??
          (channels === 1 ? DEFAULT_AAC_KBPS.mono : DEFAULT_AAC_KBPS.stereo)),
      0
    );
    return {
      encoder: video.encoder,
      durationSeconds: duration,
      sizeBytes: Math.round(video.videoBytes + (audioKbps * 1000 * duration) / 8),
      videoSpeeds: video.videoSpeeds,
      audioSpeed,
    };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
};

/**
 * INGS-SOURCE-04: a video whose timestamps are damaged is caught at import.
 *
 * Some files (seen on a 2020 Lavf HEVC mkv) carry video packets whose
 * presentation timestamps collapse: runs of up to 10 consecutive frames share
 * one timestamp. Every player then judders (mpv: hundreds of "Invalid video
 * timestamp" lines) while its drop counters stay at 0, and a remux cannot fix
 * it because the timestamps are wrong in the source itself. The import window
 * checks each video when it is added and, for a damaged one, offers to drop it
 * or to re-encode its original from the decoded frames (`buildSourceReencodeArgs`),
 * which writes fresh, evenly spaced timestamps.
 *
 * Lightweight on purpose (only `@space/ffmpeg` + the quality helpers): the
 * desktop preload imports it without pulling in the encode pipeline.
 */
import { buildFfmpegThreadArgs, runFfmpeg, runFfprobe } from "@space/ffmpeg";
import { defaultCodecForQuality, type CodecPreset, type QualityPreset } from "./quality";

/** A gap between two consecutive timestamps (display order) below this share of the average frame time is "collapsed". */
export const COLLAPSED_GAP_FRACTION = 0.25;
/** A file is damaged when at least this share of its frame gaps are collapsed. Healthy files (B-frames, VFR) have none. */
export const DAMAGED_COLLAPSED_RATIO = 0.02;
/** Below this many timestamped packets in a window there is too little to judge; the window is ignored. */
export const MIN_PACKETS_PER_WINDOW = 50;
/** Seconds read from the start of the file, then from its middle. ffprobe only demuxes: no decode. */
export const HEAD_WINDOW_SECONDS = 60;
export const MIDDLE_WINDOW_SECONDS = 30;

export type TimestampWindowStats = {
  packets: number;
  collapsedGaps: number;
  /** Average frame time of the window, seconds (span / gaps). */
  averageFrameSeconds: number | null;
};

export type TimestampHealth = {
  damaged: boolean;
  /** Timestamped packets looked at, across windows. */
  packets: number;
  /** Gaps (display order) shorter than COLLAPSED_GAP_FRACTION of the window's average frame time. */
  collapsedGaps: number;
  /** collapsedGaps / judged gaps, 0 when nothing could be judged. */
  collapsedRatio: number;
  windows: TimestampWindowStats[];
};

const assessWindow = (ptsSeconds: readonly number[]): TimestampWindowStats & { gaps: number } => {
  const sorted = ptsSeconds.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  const packets = sorted.length;
  if (packets < MIN_PACKETS_PER_WINDOW) {
    return { packets, collapsedGaps: 0, averageFrameSeconds: null, gaps: 0 };
  }
  const gaps = packets - 1;
  const averageFrameSeconds = (sorted[packets - 1]! - sorted[0]!) / gaps;
  if (!(averageFrameSeconds > 0)) {
    // Every packet on one timestamp: as damaged as it gets.
    return { packets, collapsedGaps: gaps, averageFrameSeconds: 0, gaps };
  }
  const floor = averageFrameSeconds * COLLAPSED_GAP_FRACTION;
  let collapsedGaps = 0;
  for (let index = 1; index < packets; index += 1) {
    if (sorted[index]! - sorted[index - 1]! < floor) collapsedGaps += 1;
  }
  return { packets, collapsedGaps, averageFrameSeconds, gaps };
};

/**
 * Pure verdict over the video packet timestamps (seconds) of one or more
 * contiguous windows of a file. Packet order does not matter: B-frame
 * reordering only changes order, and VFR only changes gap lengths; neither
 * collapses gaps. Missing timestamps are dropped before calling.
 */
export const assessPacketTimestamps = (windows: ReadonlyArray<readonly number[]>): TimestampHealth => {
  let packets = 0;
  let collapsedGaps = 0;
  let judgedGaps = 0;
  const stats: TimestampWindowStats[] = [];
  for (const window of windows) {
    const { gaps, ...entry } = assessWindow(window);
    stats.push(entry);
    packets += entry.packets;
    collapsedGaps += entry.collapsedGaps;
    judgedGaps += gaps;
  }
  const collapsedRatio = judgedGaps > 0 ? collapsedGaps / judgedGaps : 0;
  return {
    damaged: judgedGaps > 0 && collapsedRatio >= DAMAGED_COLLAPSED_RATIO,
    packets,
    collapsedGaps,
    collapsedRatio,
    windows: stats,
  };
};

type PacketProbe = {
  packets?: Array<{ pts_time?: string }>;
  format?: { duration?: string };
};

const readWindow = async (inputPath: string, interval: string, ffprobePath?: string) => {
  const probe = await runFfprobe<PacketProbe>(
    [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-read_intervals",
      interval,
      "-show_entries",
      "packet=pts_time:format=duration",
      "-of",
      "json",
      inputPath,
    ],
    ffprobePath ? { ffprobePath } : undefined
  );
  const pts = (probe.data.packets ?? [])
    .map((packet) => Number(packet.pts_time))
    .filter((value) => Number.isFinite(value));
  const duration = Number(probe.data.format?.duration);
  return { pts, durationSeconds: Number.isFinite(duration) && duration > 0 ? duration : null };
};

/**
 * Read the video packet timestamps of the first HEAD_WINDOW_SECONDS and, for a
 * longer file, MIDDLE_WINDOW_SECONDS from its middle, and judge them.
 */
export const probeVideoTimestampHealth = async (
  inputPath: string,
  options: { ffprobePath?: string } = {}
): Promise<TimestampHealth & { durationSeconds: number | null }> => {
  const head = await readWindow(inputPath, `%+${HEAD_WINDOW_SECONDS}`, options.ffprobePath);
  const windows: number[][] = [head.pts];
  const durationSeconds = head.durationSeconds;
  if (durationSeconds !== null && durationSeconds > HEAD_WINDOW_SECONDS * 2) {
    const start = Math.floor(durationSeconds / 2);
    const middle = await readWindow(inputPath, `${start}%+${MIDDLE_WINDOW_SECONDS}`, options.ffprobePath);
    windows.push(middle.pts);
  }
  return { ...assessPacketTimestamps(windows), durationSeconds };
};

/** Codec of a re-encoded original: the app's own codec for its quality (h264 up to 1080p, hevc above). */
export const sourceReencodeCodec = (sourceQuality: QualityPreset): CodecPreset => defaultCodecForQuality(sourceQuality);

/** NTSC rates (k·1000/1001) that ffprobe frame rates arrive rounded to 3 decimals. */
const NTSC_RATE_BASES = [24, 30, 48, 60, 120];

/**
 * The exact rate ffmpeg should number frames at: an NTSC rate is restored to
 * its fraction (23.976 → 24000/1001), since the 3-decimal rounding would put
 * the video 0.3 s off its sound by the end of a two-hour film.
 */
export const sourceFrameRateArg = (frameRate: number): string => {
  const ntsc = NTSC_RATE_BASES.find((base) => Math.abs(frameRate - (base * 1000) / 1001) < 0.002);
  return ntsc ? `${ntsc * 1000}/1001` : String(frameRate);
};

/**
 * ffmpeg args that number a video's frames afresh: frame N is shown at
 * N / fps, whatever timestamp the file carried. The input `-r` makes ffmpeg
 * drop the file's timestamps and count frames (the app's bundled ffmpeg has
 * no `setpts` filter); `-fps_mode passthrough` keeps every frame. Any encoder
 * works with it, but not a stream copy, which keeps the packets' timestamps.
 */
export const buildFreshTimestampArgs = (frameRate: number | null): { input: string[]; output: string[] } => {
  // Without a frame rate there is nothing to number the frames by.
  if (!frameRate || frameRate <= 0) throw new Error("FRESH_TIMESTAMPS_FRAME_RATE_UNKNOWN");
  return { input: ["-r:v", sourceFrameRateArg(frameRate)], output: ["-fps_mode", "passthrough"] };
};

/**
 * ffmpeg args that re-encode an original from its decoded frames at its own
 * resolution with fresh timestamps (`buildFreshTimestampArgs`). CPU encoders
 * only (libx264 / libx265): the original is the copy kept forever, so it gets
 * the CPU's quality-tuned encode, and it is only ever run for a file the user
 * chose to fix.
 */
export const buildSourceReencodeArgs = (options: {
  codec: CodecPreset;
  /** Average frame rate of the source. */
  frameRate: number | null;
  /** Worker-thread cap (`0` = none). Defaults to the host policy. */
  threads?: number;
}): { input: string[]; output: string[] } => {
  const { codec, frameRate } = options;
  const fresh = buildFreshTimestampArgs(frameRate);
  const keyframeInterval = String(Math.max(1, Math.round(frameRate! * 4)));
  const threadArgs = buildFfmpegThreadArgs({ threads: options.threads, softwareEncoder: true, x265: codec === "hevc" });
  return {
    input: [...threadArgs.input, ...fresh.input],
    output: [
      ...fresh.output,
      "-c:v",
      codec === "hevc" ? "libx265" : "libx264",
      "-preset",
      "veryfast",
      "-crf",
      codec === "hevc" ? "20" : "18",
      "-g",
      keyframeInterval,
      "-keyint_min",
      keyframeInterval,
      "-sc_threshold",
      "0",
      ...(codec === "hevc" ? ["-tag:v", "hvc1"] : ["-profile:v", "high"]),
      "-pix_fmt",
      "yuv420p",
      ...threadArgs.output,
    ],
  };
};

/** Seconds of the file encoded to time the machine. */
export const ESTIMATE_SAMPLE_SECONDS = 10;

export type SourceReencodeEstimate = {
  /** Seconds the whole re-encode should take on this computer. */
  estimatedSeconds: number;
  /** Source seconds encoded per wall-clock second in the sample. */
  speed: number;
  sampleSeconds: number;
  sampleElapsedMs: number;
  codec: CodecPreset;
};

/**
 * Time the re-encode by running it for ESTIMATE_SAMPLE_SECONDS from a third
 * into the file (output discarded), and scale to the whole duration. Measured
 * on the user's own computer and file, so decode cost (10-bit HEVC …) and the
 * CPU are both in it.
 */
export const estimateSourceReencode = async (
  inputPath: string,
  options: {
    durationSeconds: number;
    sourceQuality: QualityPreset;
    frameRate: number | null;
    ffmpegPath?: string;
  }
): Promise<SourceReencodeEstimate> => {
  const codec = sourceReencodeCodec(options.sourceQuality);
  const sampleSeconds = Math.min(ESTIMATE_SAMPLE_SECONDS, options.durationSeconds);
  const start = Math.max(0, Math.min(options.durationSeconds / 3, options.durationSeconds - sampleSeconds));
  const args = buildSourceReencodeArgs({ codec, frameRate: options.frameRate });
  const startedAt = performance.now();
  const result = await runFfmpeg(
    [
      "-v",
      "error",
      ...args.input,
      "-ss",
      start.toFixed(3),
      "-i",
      inputPath,
      "-t",
      String(sampleSeconds),
      "-map",
      "0:v:0",
      "-an",
      "-sn",
      "-dn",
      ...args.output,
      "-f",
      "null",
      "-",
    ],
    { progress: { enabled: false }, ...(options.ffmpegPath ? { ffmpegPath: options.ffmpegPath } : {}) }
  );
  // A failed sample would time nothing: the caller shows the time as unknown.
  if (result.code !== 0) throw new Error("SOURCE_REENCODE_ESTIMATE_FAILED");
  const sampleElapsedMs = Math.max(1, performance.now() - startedAt);
  const speed = sampleSeconds / (sampleElapsedMs / 1000);
  return {
    estimatedSeconds: Math.ceil(options.durationSeconds / speed),
    speed,
    sampleSeconds,
    sampleElapsedMs: Math.round(sampleElapsedMs),
    codec,
  };
};

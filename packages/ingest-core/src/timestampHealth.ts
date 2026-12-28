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

/** Seconds of the file encoded per video sample to time the machine. */
export const ESTIMATE_SAMPLE_SECONDS = 10;
/** Seconds of the audio tracks encoded to time the audio pass (it runs ~20x realtime: a shorter sample is mostly startup). */
export const ESTIMATE_AUDIO_SAMPLE_SECONDS = 60;

export type SourceReencodeEstimate = {
  codec: CodecPreset;
  /** Source seconds per video sample. */
  sampleSeconds: number;
  /**
   * Speed (source seconds per wall second) of one video re-encode while `c` of them run at once,
   * at index `c - 1`, for c = 1..concurrency. Each level is the mean of its `c` concurrent samples.
   */
  videoSpeeds: number[];
  /** Speed of the AAC audio pass that follows the video in the same step; null when no track needs encoding. */
  audioSpeed: number | null;
  audioSampleSeconds: number;
  /** Wall time of the whole measurement. */
  sampleElapsedMs: number;
};

/** Run one sample encode and return its speed (source seconds per wall second). `output`: the muxer and file, none by default. */
export const timeSample = async (
  args: string[],
  sampleSeconds: number,
  ffmpegPath: string | undefined,
  output: readonly string[] = ["-f", "null", "-"]
): Promise<number> => {
  const startedAt = performance.now();
  const result = await runFfmpeg(["-v", "error", ...args, ...output], {
    progress: { enabled: false },
    ...(ffmpegPath ? { ffmpegPath } : {}),
  });
  // A failed sample would time nothing: the caller shows the time as unknown.
  if (result.code !== 0) throw new Error("SOURCE_REENCODE_ESTIMATE_FAILED");
  return sampleSeconds / (Math.max(1, performance.now() - startedAt) / 1000);
};

/** Speed of the AAC pass over `audioStreams` (audio-relative indexes), timed in the middle of the file. */
export const timeAudioSample = (
  inputPath: string,
  options: { durationSeconds: number; audioStreams: readonly number[]; ffmpegPath?: string }
): Promise<number> => {
  const duration = options.durationSeconds;
  const sampleSeconds = Math.min(ESTIMATE_AUDIO_SAMPLE_SECONDS, duration);
  return timeSample(
    [
      "-ss",
      Math.max(0, Math.min(duration / 2, duration - sampleSeconds)).toFixed(3),
      "-i",
      inputPath,
      "-t",
      String(sampleSeconds),
      "-vn",
      "-sn",
      "-dn",
      ...options.audioStreams.flatMap((index) => ["-map", `0:a:${index}`]),
      "-c:a",
      "aac",
    ],
    sampleSeconds,
    options.ffmpegPath
  );
};

/** Where `count` samples start: sample i at (i + 1) / (count + 1) of the file. */
export const sampleStarts = (count: number, durationSeconds: number, sampleSeconds: number): number[] =>
  Array.from({ length: count }, (_, index) =>
    Math.max(0, Math.min((durationSeconds * (index + 1)) / (count + 1), durationSeconds - sampleSeconds))
  );

/**
 * Measure the re-encode on the user's own computer and file, as the import will run it.
 *
 * The import runs up to `concurrency` re-encodes at once (the `source` lane cap), each with the
 * host thread cap, so a solo sample overstates the speed (~1.9x on a 32-thread host running 3).
 * For each c in 1..concurrency, c samples of ESTIMATE_SAMPLE_SECONDS run at once, at c different
 * points of the file (which also averages out a quiet or busy scene), and give the per-encode
 * speed at that load. The AAC pass over `audioStreams` (audio-relative indexes of the tracks that
 * are not AAC already) follows the video in the same job; it is timed on
 * ESTIMATE_AUDIO_SAMPLE_SECONDS while the last round's video samples run, the load it meets in the
 * import. `scheduleReencodes` (`./reencodeSchedule`) turns the speeds into times.
 */
export const estimateSourceReencode = async (
  inputPath: string,
  options: {
    durationSeconds: number;
    sourceQuality: QualityPreset;
    frameRate: number | null;
    /** Re-encodes the import runs at once: the source lane cap on this computer. */
    concurrency: number;
    audioStreams: readonly number[];
    ffmpegPath?: string;
  }
): Promise<SourceReencodeEstimate> => {
  const codec = sourceReencodeCodec(options.sourceQuality);
  const duration = options.durationSeconds;
  const sampleSeconds = Math.min(ESTIMATE_SAMPLE_SECONDS, duration);
  const audioSampleSeconds = Math.min(ESTIMATE_AUDIO_SAMPLE_SECONDS, duration);
  const args = buildSourceReencodeArgs({ codec, frameRate: options.frameRate });
  const concurrency = Math.max(1, Math.trunc(options.concurrency));
  const videoSample = (start: number) =>
    timeSample(
      [...args.input, "-ss", start.toFixed(3), "-i", inputPath, "-t", String(sampleSeconds), "-map", "0:v:0", "-an", "-sn", "-dn", ...args.output],
      sampleSeconds,
      options.ffmpegPath
    );
  const startedAt = performance.now();
  const videoSpeeds: number[] = [];
  let audioSpeed: number | null = null;
  for (let count = 1; count <= concurrency; count += 1) {
    const withAudio = count === concurrency && options.audioStreams.length > 0;
    const [speeds, roundAudioSpeed] = await Promise.all([
      Promise.all(sampleStarts(count, duration, sampleSeconds).map(videoSample)),
      withAudio ? timeAudioSample(inputPath, options) : Promise.resolve(null),
    ]);
    videoSpeeds.push(speeds.reduce((sum, speed) => sum + speed, 0) / speeds.length);
    if (withAudio) audioSpeed = roundAudioSpeed;
  }
  return {
    codec,
    sampleSeconds,
    videoSpeeds,
    audioSpeed,
    audioSampleSeconds,
    sampleElapsedMs: Math.round(performance.now() - startedAt),
  };
};

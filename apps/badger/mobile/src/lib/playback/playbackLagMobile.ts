/**
 * Laggy playback on Badger phone and TV (PLAY-LAG-01): one anonymous "playback lagged" warning per episode/movie,
 * carrying only `event` and `code` (the cause), after an info line with what the lag looked like in words and buckets.
 * With error reports on, the `playback` scope's warn line is the Bugsink report and the info line rides in its trail
 * (REL-LOG-06). Nothing logged here names the media: no id, title, file, url or exact time.
 *
 * Fed by the player screen's snapshot poll (`MpvControl.getPlaybackSnapshot`):
 *  - rebuffering mid-playback (`paused-for-cache` while the viewer did not pause) and a slow start (nothing shown 10 s
 *    after play was asked), through the shared `PlaybackLagOnce`;
 *  - decode lag: the shared decode detector (`@space/playback-abr`) over mpv's dropped frames and A/V desync with a
 *    healthy buffer, run on its own so a file with a single version is judged too; software decoding alone never is;
 *  - frames out of order: how fast mpv's "Invalid video timestamp" warnings grow (`invalidVideoTimestamps`, counted
 *    natively from mpv's log) — the Pixel 10 Pro HEVC case, where mpv's drop counters stayed at 0.
 */
import type { PlaybackSnapshot } from "@space/mobile-mpv-playback";
import { createLagDetector, resetLagDetector, stepLagDetector } from "@space/playback-abr";
import { codecWord, hwdecWord, PlaybackLagOnce, rungWord } from "@space/shared/playbackLag";

export type MobileLagOut = {
  info: (line: string) => void;
  warn: (message: string, fields: Record<string, unknown>) => void;
};

/** What the screen knows about the playback besides mpv's snapshot. */
export type MobileLagScreen = {
  nowMs: number;
  /** The first start is over: a frame was shown, or playback left loading with the picture off (lock screen). */
  started: boolean;
  /** A seek the viewer asked for has not landed yet. */
  seekPending: boolean;
  /** A quality switch is reloading the file: its refill is not lag, mpv's drop counters restart. */
  switching: boolean;
  /** A download on disk plays (the offline proxy), not a stream. */
  fromDownload: boolean;
};

export type MobileLagSnapshot = Pick<
  PlaybackSnapshot,
  | "position"
  | "duration"
  | "paused"
  | "pausedForCache"
  | "seeking"
  | "cacheDuration"
  | "hwdec"
  | "videoCodec"
  | "videoHeight"
  | "frameDrops"
  | "decoderFrameDrops"
  | "avsync"
  | "invalidVideoTimestamps"
>;

export type MobileLag = {
  /** A seek was asked: the refill after it is not lag. */
  seeked: (nowMs: number) => void;
  sample: (snapshot: MobileLagSnapshot, screen: MobileLagScreen) => void;
};

export const createMobileLag = (nowMs: number, out: MobileLagOut): MobileLag => {
  const lag = new PlaybackLagOnce({
    log: (line) => out.info(line),
    report: (report) => {
      out.info(report.detail);
      out.warn(report.message, report.fields);
    },
  });
  const decoder = createLagDetector();
  lag.playRequested(nowMs);
  resetLagDetector(decoder, nowMs);
  let wasSwitching = false;
  return {
    seeked: (now) => {
      lag.settle(now);
      resetLagDetector(decoder, now);
    },
    sample: (s, screen) => {
      const now = screen.nowMs;
      if (screen.switching !== wasSwitching) {
        // Both edges: the reload starts (refill), and it lands (new file, counters from 0).
        lag.settle(now);
        resetLagDetector(decoder, now);
      }
      wasSwitching = screen.switching;
      lag.context({
        codec: codecWord(s.videoCodec),
        rung: rungWord(s.videoHeight),
        hwdec: hwdecWord(s.hwdec),
        source: screen.fromDownload ? "download" : "stream",
      });
      const seeking = s.seeking || screen.seekPending || screen.switching;
      lag.observe({
        nowMs: now,
        started: screen.started,
        buffering: s.pausedForCache,
        seeking,
        paused: s.paused && !s.pausedForCache,
        position: s.position,
        duration: s.duration > 0 ? s.duration : null,
      });
      lag.timestampWarnings(s.invalidVideoTimestamps, now);
      if (seeking) {
        resetLagDetector(decoder, now);
        return;
      }
      const verdict = stepLagDetector(decoder, {
        nowMs: now,
        sampledAtMs: now,
        timePos: s.position,
        paused: s.paused,
        pausedForCache: s.pausedForCache,
        seeking: false,
        droppedFrames: s.frameDrops + s.decoderFrameDrops,
        hwdecCurrent: s.hwdec,
        videoCodecIsNonH264: s.videoCodec !== "" && codecWord(s.videoCodec) !== "h264",
        bufferSeconds: s.cacheDuration,
        avsyncSeconds: s.avsync,
        // Software decoding alone is the ABR's cue to move to a lighter version, not lag: only drops / desync count.
        softwareDecodeIsLag: false,
      });
      if (verdict.lag) lag.decodeVerdict(verdict.reason, now);
    },
  };
};

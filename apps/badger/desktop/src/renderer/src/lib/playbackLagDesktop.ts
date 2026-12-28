/**
 * Laggy playback on Badger desktop (PLAY-LAG-01): one anonymous "playback lagged" warning per episode/movie, carrying
 * only `event` and `code` (the cause), after an info line with what the lag looked like in words and buckets. With
 * error reports on, the renderer's warn line is the Bugsink report and the info line rides in its trail (REL-LOG-06).
 * Nothing logged here names the media: no id, title, file, url or exact time.
 *
 * Fed by the engine's two mpv loops:
 *  - the 250 ms poll (`poll`): rebuffering mid-playback (`paused-for-cache` while the user did not pause) and a slow
 *    start (no first frame 10 s after play was asked);
 *  - the ~1 Hz ABR tick (`decode`): the shared decode detector (`@space/playback-abr`) over mpv's dropped frames and
 *    A/V desync with a healthy buffer. It runs on its own, so a file with a single version is judged too.
 * mpv's `Invalid video timestamp` lines are not read on desktop (the main process does not subscribe to mpv's log
 * messages), so frames-out-of-order shows here only through the drops and desync it causes.
 */
import { createLagDetector, resetLagDetector, stepLagDetector, type LagDetector } from "@space/playback-abr";
import { codecWord, hwdecWord, inFlightWord, PlaybackLagOnce, rungWord } from "@space/shared/playbackLag";
import type { UploadActivity } from "../../../shared/uploadPlaybackDefault";

export type DesktopLagOut = {
  info: (line: string) => void;
  warn: (fields: Record<string, unknown>, message: string) => void;
};

/** One 250 ms poll of mpv, as the engine read it. */
export type DesktopLagPoll = {
  nowMs: number;
  /** mpv's position advanced while playing: the first frame is up. */
  started: boolean;
  /** mpv `paused-for-cache` (null when the read failed). */
  pausedForCache: boolean | null;
  /** mpv `pause`. */
  paused: boolean | null;
  /** The user paused (a pause mpv makes for the cache is not one). */
  userPaused: boolean;
  /** A requested start or seek has not landed yet. */
  seekPending: boolean;
  /**
   * The player waits for the viewer before it loads anything (the resume prompt, `deferPlayback`): play is not asked
   * yet, so the slow-start clock is held and starts when the viewer answers.
   */
  waitingForViewer: boolean;
  position: number | null;
  duration: number | null;
};

/** One ABR decision tick of mpv's decoder evidence. */
export type DesktopLagDecode = {
  nowMs: number;
  timePos: number | null;
  paused: boolean;
  seeking: boolean;
  pausedForCache: boolean;
  /** `frame-drop-count` + `decoder-frame-drop-count` */
  droppedFrames: number;
  avsyncSeconds: number | null;
  bufferSeconds: number;
  /** mpv `hwdec-current` */
  hwdec: string | null;
  /** The playing version's codec, as the library records it. */
  codec: string | null;
  /** The playing version's quality label, e.g. "1080p". */
  quality: string | null;
};

export type DesktopLag = {
  /** A new load of the same playback (quality switch, reload): its refill is not lag, mpv's drop counters restart. */
  reloaded: (nowMs: number) => void;
  /** A seek was asked: the refill after it is not lag. */
  seeked: (nowMs: number) => void;
  /** What the app's own uploads were doing when last heard. */
  uploads: (activity: UploadActivity) => void;
  poll: (sample: DesktopLagPoll) => void;
  decode: (sample: DesktopLagDecode) => void;
};

export const createDesktopLag = (nowMs: number, out: DesktopLagOut): DesktopLag => {
  const lag = new PlaybackLagOnce({
    log: (line) => out.info(line),
    report: (report) => {
      out.info(report.detail);
      out.warn(report.fields, report.message);
    },
  });
  const decoder: LagDetector = createLagDetector();
  lag.playRequested(nowMs);
  resetLagDetector(decoder, nowMs);
  return {
    reloaded: (now) => {
      lag.settle(now);
      resetLagDetector(decoder, now);
    },
    seeked: (now) => {
      lag.settle(now);
      resetLagDetector(decoder, now);
    },
    uploads: ({ mode, uploadsInFlight }) =>
      lag.context({ uploads: mode, ...(uploadsInFlight !== undefined ? { inflight: inFlightWord(uploadsInFlight) } : {}) }),
    poll: (s) => {
      // Waiting on the viewer (resume prompt) holds the start clock like a pause before the first frame does.
      const paused = s.waitingForViewer || s.userPaused || (s.paused === true && s.pausedForCache !== true);
      lag.observe({
        nowMs: s.nowMs,
        started: s.started,
        buffering: s.pausedForCache === true && !s.userPaused,
        seeking: s.seekPending,
        paused,
        position: s.position,
        duration: s.duration,
      });
    },
    decode: (s) => {
      lag.context({
        codec: codecWord(s.codec),
        rung: rungWord(Number.parseInt(s.quality ?? "", 10) || null),
        hwdec: hwdecWord(s.hwdec),
      });
      if (s.seeking) resetLagDetector(decoder, s.nowMs);
      const verdict = stepLagDetector(decoder, {
        nowMs: s.nowMs,
        sampledAtMs: s.nowMs,
        timePos: s.timePos ?? 0,
        paused: s.paused,
        pausedForCache: s.pausedForCache,
        seeking: s.seeking,
        droppedFrames: s.droppedFrames,
        hwdecCurrent: s.hwdec,
        videoCodecIsNonH264: s.codec !== null && codecWord(s.codec) !== "h264",
        bufferSeconds: s.bufferSeconds,
        avsyncSeconds: s.avsyncSeconds ?? undefined,
        // Software decoding alone is the ABR's cue to move to a lighter version, not lag: only drops / desync count.
        softwareDecodeIsLag: false,
      });
      if (verdict.lag) lag.decodeVerdict(verdict.reason, s.nowMs);
    },
  };
};

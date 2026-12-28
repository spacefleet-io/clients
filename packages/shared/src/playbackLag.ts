// Laggy playback (PLAY-LAG-01).
//
// Every player that has error reports on sends one warn line when a playback lags; that warn line is the Bugsink
// report (REL-LOG-06). The warn line carries only `event=playback-lagged code=<cause>`, so its fingerprint (the
// scrubbed line) is one issue per cause, never one per episode or per number (REL-LOG-12 noise). What the lag looked
// like goes in an info "detail" line logged just before it, which the report carries in its log trail: fixed words
// and buckets only (a codec word, a rung word, never `1080p` or a title).
//
// What is NOT lag: the buffering before the first frame (that is the start, judged by slow-start), buffering that
// begins within 3 s of a seek / quality switch / resume (the player was asked to refill), anything while paused, and
// software decoding that keeps up.

import { positionBucket, type PositionBucket } from "./playbackEarlyEnd";

/** The `event` field of the warn line. */
export const PLAYBACK_LAG_EVENT = "playback-lagged";
/** The warn line's message: fixed, so every lag of one cause is one report. */
export const PLAYBACK_LAG_MESSAGE = "playback lagged";

/** Mid-play stalls that make a playback laggy. */
export const LAG_STALL_COUNT = 3;
/** Total mid-play stalled time that makes a playback laggy. */
export const LAG_STALLED_MS = 5_000;
/** A stall that begins this soon after a seek, quality switch or resume is the refill, not lag. */
export const LAG_SETTLE_MS = 3_000;
/** A first frame (or sound) this long after play is a slow start. */
export const LAG_SLOW_START_MS = 10_000;
/** This many "invalid video timestamp" warnings ... */
export const LAG_TIMESTAMP_WARNINGS = 10;
/** ... within this window are frames out of order. */
export const LAG_TIMESTAMP_WINDOW_MS = 10_000;

export type PlaybackLagCause = "rebuffering" | "decode-lag" | "frames-out-of-order" | "slow-start";
/** Why a decoder judged the playback laggy; `software-decode` alone is not lag. */
export type DecodeVerdictReason = "frame-drops" | "avsync" | "stall" | "software-decode";
export type StalledBucket = "0-5s" | "5-30s" | "30s-2m" | "2m+";
export type StartupBucket = "10-20s" | "20-60s" | "60s+";

export type PlaybackLagFields = { event: typeof PLAYBACK_LAG_EVENT; code: PlaybackLagCause };

export type PlaybackLagReport = {
  cause: PlaybackLagCause;
  /** The info line to log just before the warn: what the lag looked like, in words and buckets. */
  detail: string;
  message: typeof PLAYBACK_LAG_MESSAGE;
  fields: PlaybackLagFields;
};

export type PlaybackLagContext = {
  /** `codecWord(...)` */
  codec?: string;
  /** `rungWord(...)` */
  rung?: string;
  /** `hwdecWord(...)` */
  hwdec?: string;
  /** Where the media came from, e.g. `stream`, `download`, `local`. */
  source?: string;
  /** What the app's own uploads do while a video plays (INGS-LANE-02): `full`, `throttle` or `pause`. */
  uploads?: string;
  /** `inFlightWord(...)`: pieces of the app's own uploads on their way. */
  inflight?: string;
};

/** How many uploads are in flight, as a word (PLAY-LAG-01 logs words and buckets only). */
export const inFlightWord = (count: number): "none" | "few" | "many" => (count <= 0 ? "none" : count <= 4 ? "few" : "many");

export type PlaybackLagSample = {
  nowMs: number;
  /** The first frame (or sound) has been shown. */
  started: boolean;
  /** The player is waiting for data (mpv `paused-for-cache`, a `waiting` element). */
  buffering: boolean;
  seeking: boolean;
  paused: boolean;
  position: number | null;
  duration: number | null;
};

/** The warn line as one text, for consoles that keep only text (Parrot desktop's window console). */
export const playbackLagWarnText = (cause: PlaybackLagCause): string =>
  `${PLAYBACK_LAG_MESSAGE} event=${PLAYBACK_LAG_EVENT} code=${cause}`;

export const stalledBucket = (ms: number): StalledBucket =>
  ms < 5_000 ? "0-5s" : ms < 30_000 ? "5-30s" : ms < 120_000 ? "30s-2m" : "2m+";

export const startupBucket = (ms: number): StartupBucket => (ms < 20_000 ? "10-20s" : ms < 60_000 ? "20-60s" : "60s+");

/** A codec name or RFC 6381 codec string as one word. */
export const codecWord = (codec: string | null | undefined): string => {
  if (codec === null || codec === undefined || codec === "") return "unknown";
  const c = codec.toLowerCase();
  if (c === "h264" || c === "avc" || c.startsWith("avc1") || c.startsWith("avc3")) return "h264";
  if (c === "hevc" || c === "h265" || c.startsWith("hvc1") || c.startsWith("hev1")) return "hevc";
  if (c === "av1" || c.startsWith("av01")) return "av1";
  if (c === "vp9" || c.startsWith("vp09")) return "vp9";
  if (c === "aac" || c.startsWith("mp4a")) return "aac";
  if (c === "flac" || c === "mp3" || c === "opus" || c === "alac" || c === "vorbis") return c;
  return "other";
};

/** A video height as one word: never the number itself. */
export const rungWord = (height: number | null | undefined): string => {
  if (height === null || height === undefined || !Number.isFinite(height) || height <= 0) return "unknown";
  return height >= 2160 ? "uhd" : height >= 1000 ? "fhd" : height >= 720 ? "hd" : height >= 480 ? "sd" : "low";
};

/** mpv's `hwdec-current` (or any decoder name) as hardware / software. */
export const hwdecWord = (hwdec: string | null | undefined): string => {
  if (hwdec === null || hwdec === undefined) return "unknown";
  return hwdec === "" || hwdec === "no" ? "sw" : "hw";
};

/** A context value printed in the detail line: one short lowercase word, never anything that names the media. */
const CONTEXT_WORD = /^[a-z][a-z0-9-]{0,11}$/;

type LagOptions = {
  report: (report: PlaybackLagReport) => void;
  /** Diagnostic lines (info): stall edges, ignored stalls, the verdict. */
  log?: (line: string) => void;
};

/**
 * One lag report per playback: create (or `reset`) per media or episode, then feed it what the player does.
 * Times are the caller's clock in ms (any monotonic clock, as long as it is the same one throughout).
 */
export class PlaybackLagOnce {
  private readonly onReport: (report: PlaybackLagReport) => void;
  private readonly log: (line: string) => void;

  private reported = false;
  private playAt: number | null = null;
  private startedAt: number | null = null;
  private settledAt: number | null = null;
  private stalls = 0;
  private stalledMs = 0;
  /** The open stall: when it began and whether it counts. */
  private stall: { at: number; counted: boolean } | null = null;
  private tsLast: number | null = null;
  private tsEvents: { at: number; n: number }[] = [];
  private pos: { position: number; duration: number } | null = null;
  private ctx: PlaybackLagContext = {};
  private wasPaused = false;
  private wasBuffering = false;
  private startHeld = false;

  constructor({ report, log }: LagOptions) {
    this.onReport = report;
    this.log = log ?? (() => {});
  }

  /** Play was asked (a new media, an episode change, a retry from scratch). */
  playRequested(nowMs: number) {
    this.playAt = nowMs;
    this.startedAt = null;
  }

  /** The first frame (or sound) was shown. */
  started(nowMs: number) {
    if (this.startedAt !== null) return;
    this.startedAt = nowMs;
    if (this.playAt === null) return;
    const startup = nowMs - this.playAt;
    if (startup >= LAG_SLOW_START_MS) this.fire("slow-start", { startup });
  }

  /** A seek, quality switch or resume: the refill that follows is not lag. */
  settle(nowMs: number) {
    this.settledAt = nowMs;
    if (this.stall?.counted) {
      // The open stall becomes the settle's refill from here on.
      this.closeStall(nowMs);
      this.stall = { at: nowMs, counted: false };
    }
  }

  /** Waiting-for-data edges. Repeating the current state is harmless. */
  buffering(on: boolean, nowMs: number) {
    if (on) {
      if (this.stall !== null || this.startedAt === null) return;
      const sinceSettle = this.settledAt === null ? Number.POSITIVE_INFINITY : nowMs - this.settledAt;
      if (sinceSettle < LAG_SETTLE_MS) {
        this.stall = { at: nowMs, counted: false };
        this.log(`playback lag: stall ignored, began ${Math.round(sinceSettle)}ms after a seek, switch or resume`);
        return;
      }
      this.stall = { at: nowMs, counted: true };
      this.stalls += 1;
      this.log(`playback lag: stall began stalls=${this.stalls} stalledMs=${this.stalledMs}`);
      if (this.stalls >= LAG_STALL_COUNT) this.fire("rebuffering");
      return;
    }
    if (this.stall === null) return;
    if (!this.stall.counted) {
      this.log(`playback lag: ignored stall ended after ${nowMs - this.stall.at}ms`);
      this.stall = null;
      return;
    }
    const lasted = nowMs - this.stall.at;
    this.closeStall(nowMs);
    this.log(`playback lag: stall ended after ${lasted}ms stalls=${this.stalls} stalledMs=${this.stalledMs}`);
    if (this.stalledMs >= LAG_STALLED_MS) this.fire("rebuffering");
  }

  /** The clock moved: a start still missing, or a stall still going, can be lag now. */
  tick(nowMs: number) {
    if (this.startedAt === null && this.playAt !== null && nowMs - this.playAt >= LAG_SLOW_START_MS) {
      this.fire("slow-start", { startup: nowMs - this.playAt });
    }
    if (this.stall?.counted && this.stalledMs + (nowMs - this.stall.at) >= LAG_STALLED_MS) {
      this.fire("rebuffering", { now: nowMs });
    }
  }

  /** A decoder lag verdict (e.g. `@space/playback-abr` `stepLagDetector`, a player's own judgement). */
  decodeVerdict(reason: DecodeVerdictReason, nowMs: number) {
    if (reason === "software-decode") {
      this.log("playback lag: software decode verdict ignored (keeping up is not lag)");
      return;
    }
    if (this.startedAt === null) return;
    this.log(`playback lag: decode verdict ${reason}`);
    this.fire("decode-lag", { how: reason });
  }

  /** The player's cumulative count of invalid / out-of-order video timestamps. */
  timestampWarnings(count: number, nowMs: number) {
    if (this.tsLast === null || count < this.tsLast) {
      this.tsLast = count;
      this.tsEvents = [];
      return;
    }
    const added = count - this.tsLast;
    this.tsLast = count;
    if (added === 0) return;
    this.tsEvents.push({ at: nowMs, n: added });
    this.tsEvents = this.tsEvents.filter((e) => e.at >= nowMs - LAG_TIMESTAMP_WINDOW_MS);
    const inWindow = this.tsEvents.reduce((sum, e) => sum + e.n, 0);
    if (inWindow >= LAG_TIMESTAMP_WARNINGS) {
      this.log(`playback lag: ${inWindow} timestamp warnings within ${LAG_TIMESTAMP_WINDOW_MS}ms`);
      this.fire("frames-out-of-order", { how: "timestamps" });
    }
  }

  position(position: number | null, duration: number | null) {
    if (position === null || duration === null || !Number.isFinite(position) || !Number.isFinite(duration) || duration <= 0) return;
    this.pos = { position, duration };
  }

  /**
   * What is playing, in words (`codecWord`, `rungWord`, `hwdecWord`, a source word); only the fields given change.
   * Reports are anonymous: a value that is not one short lowercase word (a title, a file name, an id, a url) is
   * dropped, never printed.
   */
  context(ctx: PlaybackLagContext) {
    for (const [key, value] of Object.entries(ctx) as [keyof PlaybackLagContext, string | undefined][]) {
      if (value === undefined) continue;
      if (CONTEXT_WORD.test(value)) this.ctx[key] = value;
      else this.log(`playback lag: context ${key} dropped (not a word)`);
    }
  }

  /**
   * For players read by polling: turns samples into the edges above, then ticks. A player paused before its first
   * frame (autoplay refused, the viewer paused while it loaded) holds the start clock: it restarts on play.
   */
  observe(s: PlaybackLagSample) {
    if (s.seeking) this.settle(s.nowMs);
    if (this.wasPaused && !s.paused) {
      this.settle(s.nowMs);
      if (this.startHeld) {
        this.startHeld = false;
        this.playRequested(s.nowMs);
      }
    }
    this.wasPaused = s.paused;
    if (s.started) this.started(s.nowMs);
    else if (s.paused && this.playAt !== null && this.startedAt === null) {
      this.startHeld = true;
      this.playAt = null;
      this.log("playback lag: paused before the first frame, start clock held");
    }
    this.position(s.position, s.duration);
    // Being paused ends a stall: a paused player is not waiting on anything the user notices.
    const buffering = s.buffering && !s.paused;
    if (buffering !== this.wasBuffering) this.buffering(buffering, s.nowMs);
    this.wasBuffering = buffering;
    this.tick(s.nowMs);
  }

  /** A new playback: everything is forgotten, and it can report again. */
  reset() {
    this.reported = false;
    this.playAt = null;
    this.startedAt = null;
    this.settledAt = null;
    this.stalls = 0;
    this.stalledMs = 0;
    this.stall = null;
    this.tsLast = null;
    this.tsEvents = [];
    this.pos = null;
    this.ctx = {};
    this.wasPaused = false;
    this.wasBuffering = false;
    this.startHeld = false;
  }

  private closeStall(nowMs: number) {
    if (this.stall?.counted) this.stalledMs += nowMs - this.stall.at;
    this.stall = null;
  }

  private fire(cause: PlaybackLagCause, extra: { how?: string; startup?: number; now?: number } = {}) {
    if (this.reported) return;
    this.reported = true;
    const stalled = this.stalledMs + (extra.now !== undefined && this.stall?.counted ? extra.now - this.stall.at : 0);
    const parts = [`cause=${cause}`];
    if (extra.how !== undefined) parts.push(`how=${extra.how}`);
    if (extra.startup !== undefined) parts.push(`startup=${startupBucket(extra.startup)}`);
    for (const key of ["codec", "rung", "hwdec", "source", "uploads", "inflight"] as const) {
      if (this.ctx[key] !== undefined) parts.push(`${key}=${this.ctx[key]}`);
    }
    parts.push(`stalls=${this.stalls}`, `stalled=${stalledBucket(stalled)}`);
    if (this.pos !== null) parts.push(`at=${positionBucket(this.pos.position, this.pos.duration) satisfies PositionBucket}`);
    this.onReport({
      cause,
      detail: `playback lag detail: ${parts.join(" ")}`,
      message: PLAYBACK_LAG_MESSAGE,
      fields: { event: PLAYBACK_LAG_EVENT, code: cause },
    });
  }
}

/**
 * Laggy playback on Parrot (PLAY-LAG-01): one anonymous "playback lagged" report per song, after an info line with
 * what the lag looked like in words and buckets. Music has no frames to drop, so Parrot tells two causes only: the
 * song stopped to wait for data again and again or for long (`rebuffering`), and a song that took 10 s or more to
 * sound (`slow-start`). Nothing logged here names the song: no id, title, file, url or exact time.
 *
 * Every Parrot player feeds it the same edges (the desktop's gapless engine, the phone's native player): a new song, its first sound, waits for data, play/pause, seeks, and a clock tick. The thresholds
 * and the one-report rule are `@space/shared/playbackLag`'s.
 */
import { PlaybackLagOnce, type PlaybackLagReport } from "@space/shared/playbackLag";

export type SongLagOut = {
  /** Diagnostic lines, and the detail line sent just before a report. */
  info: (line: string) => void;
  /** The report itself: send `report.message` with `report.fields` (or `playbackLagWarnText`) as a warning. */
  report: (report: PlaybackLagReport) => void;
};

/** Where the song plays from: a copy on this device, or the stream. */
export type SongLagSource = "local" | "stream";

export type SongLag = {
  /**
   * A new song (load, skip, the next one joining): the last song's lag is forgotten and this one may report. `source`
   * when the player knows it.
   */
  song: (nowMs: number, playing: boolean, source?: SongLagSource) => void;
  /** The song made its first sound. */
  started: (nowMs: number) => void;
  /** The player waits for data (true) or plays again (false). */
  buffering: (on: boolean, nowMs: number) => void;
  /** The player plays (true) or the user paused (false). */
  playing: (on: boolean, nowMs: number) => void;
  /** The user moved in the song: the refill that follows is not lag. */
  seeked: (nowMs: number) => void;
  /** The clock moved: a start still missing or a wait still going can be lag now. */
  tick: (nowMs: number, positionSeconds: number | null, durationSeconds: number | null) => void;
};

export const createSongLag = (out: SongLagOut): SongLag => {
  const lag = new PlaybackLagOnce({
    log: out.info,
    report: (report) => {
      out.info(report.detail);
      out.report(report);
    },
  });
  const state = { loaded: false, started: false, buffering: false, paused: true, position: null as number | null, duration: null as number | null };
  const observe = (nowMs: number, seeking = false) => {
    if (!state.loaded) return;
    lag.observe({ nowMs, seeking, started: state.started, buffering: state.buffering, paused: state.paused, position: state.position, duration: state.duration });
  };
  return {
    song: (nowMs, playing, source) => {
      lag.reset();
      lag.context({ source });
      lag.playRequested(nowMs);
      Object.assign(state, { loaded: true, started: false, buffering: false, paused: !playing, position: null, duration: null });
      out.info(`playback lag: new song source=${source ?? "unknown"} playing=${playing}`);
      observe(nowMs);
    },
    started: (nowMs) => {
      state.started = true;
      observe(nowMs);
    },
    buffering: (on, nowMs) => {
      state.buffering = on;
      observe(nowMs);
    },
    playing: (on, nowMs) => {
      state.paused = !on;
      observe(nowMs);
    },
    seeked: (nowMs) => observe(nowMs, true),
    tick: (nowMs, positionSeconds, durationSeconds) => {
      state.position = positionSeconds;
      state.duration = durationSeconds;
      observe(nowMs);
    },
  };
};

/** How often a player that tells only changes checks the clock for a start or a wait still going. */
export const SONG_LAG_TICK_MS = 1_000;

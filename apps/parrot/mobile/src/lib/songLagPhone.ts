/**
 * Laggy playback on the Parrot phone app (PLAY-LAG-01): the native player's state changes feed the shared Parrot song
 * lag (`@space/parrot-core/songLag`): one anonymous "playback lagged" warning per song when it keeps waiting for data
 * or takes 10 s to sound. With error reports on, the warning is the Bugsink report and the info detail line rides in
 * its trail (REL-LOG-06). Nothing logged here names the song.
 *
 * The player tells only changes (play, pause, song, buffering), so a 1 s clock runs while music is meant to play, and
 * a seek shows as a position that jumped (the lock screen and the lyrics seek too, not only the app's slider).
 */
import { AudioPlayback, type AudioPlaybackState } from "@space/mobile-audio-playback";
import { scopeLogger } from "@space/mobile-shell/logger";
import { createSongLag, SONG_LAG_TICK_MS, type SongLag, type SongLagOut } from "@space/parrot-core/songLag";

/** What the lag reads of a player state. */
export type PhoneLagState = Pick<AudioPlaybackState, "state" | "playing" | "playWhenReady" | "suppressed" | "positionMs" | "durationMs" | "key" | "index">;

/** A position further than this from where the clock says the song should be is a seek. */
export const PHONE_SEEK_JUMP_MS = 2_000;

export type PhoneSongLag = {
  /** A player state change. */
  state: (s: PhoneLagState, nowMs: number) => void;
  /** The clock ticks (no state change). */
  tick: (nowMs: number) => void;
  /** Music is meant to play: the clock should run. */
  readonly wantsClock: boolean;
};

export const createPhoneSongLag = (out: SongLagOut): PhoneSongLag => {
  const lag: SongLag = createSongLag(out);
  let song: string | null = null;
  let last: { s: PhoneLagState; at: number } | null = null;
  let wantsClock = false;
  return {
    state: (s, nowMs) => {
      const id = s.key ?? `#${s.index}`;
      // A moment's hold (a call) is a pause the user did not make; an ended queue plays nothing.
      const meantToPlay = s.playWhenReady && !s.suppressed && s.state !== "ended" && s.state !== "idle";
      if (id !== song && s.state !== "idle") {
        song = id;
        lag.song(nowMs, meantToPlay);
        last = null;
      }
      if (song === null) return;
      if (last && last.s.key === s.key) {
        const expected = last.s.positionMs + (last.s.playing ? nowMs - last.at : 0);
        if (Math.abs(s.positionMs - expected) > PHONE_SEEK_JUMP_MS) lag.seeked(nowMs);
      }
      lag.playing(meantToPlay, nowMs);
      if (s.playing) lag.started(nowMs);
      lag.buffering(s.state === "buffering" && meantToPlay, nowMs);
      lag.tick(nowMs, s.positionMs / 1000, s.durationMs > 0 ? s.durationMs / 1000 : null);
      last = { s, at: nowMs };
      wantsClock = meantToPlay;
    },
    tick: (nowMs) => lag.tick(nowMs, null, null),
    get wantsClock() {
      return wantsClock;
    },
  };
};

const log = scopeLogger("player");

/** Installs the lag watch once (from `index.js`, after error reporting): it lives as long as the app. */
export const watchPhoneSongLag = (): void => {
  const lag = createPhoneSongLag({
    info: (line) => log.info(line),
    report: (report) => log.warn(report.message, report.fields),
  });
  let clock: ReturnType<typeof setInterval> | null = null;
  AudioPlayback.onState((state) => {
    lag.state(state, Date.now());
    if (lag.wantsClock && clock === null) clock = setInterval(() => lag.tick(Date.now()), SONG_LAG_TICK_MS);
    if (!lag.wantsClock && clock !== null) {
      clearInterval(clock);
      clock = null;
    }
  });
};

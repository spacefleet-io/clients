/**
 * Laggy playback on the Parrot phone app (PLAY-LAG-01): the native player's state changes feed the shared Parrot song
 * lag (`@space/parrot-core/songLag`): one anonymous "playback lagged" warning per song when it keeps waiting for data
 * or takes 10 s to sound. With error reports on, the warning is the Bugsink report and the info detail line rides in
 * its trail (REL-LOG-06). Nothing logged here names the song.
 *
 * The player tells only changes (play, pause, song, buffering), so a 1 s clock runs while music is meant to play, and
 * a seek shows as a position that jumped (the lock screen and the lyrics seek too, not only the app's slider).
 *
 * The same edges tell when a song waits for its first sound: the song start hold (PAR-PLAY-17) holds the library's
 * background uploads meanwhile.
 */
import { AudioPlayback, type AudioPlaybackState } from "@space/mobile-audio-playback";
import { scopeLogger } from "@space/mobile-shell/logger";
import { createSongLag, SONG_LAG_TICK_MS, type SongLag, type SongLagOut, type SongLagSource } from "@space/parrot-core/songLag";
import type { SongStartHold } from "@space/parrot-core/songStartHold";
import { phoneSongStartHold, songSourceOf } from "./songStart";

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
  /** The song is meant to play and has not made its first sound yet (PAR-PLAY-17). */
  readonly waitingForFirstSound: boolean;
};

export const createPhoneSongLag = (
  out: SongLagOut,
  options: {
    /** Where a queue entry plays from, by its key; unknown keys are logged as `unknown`. */
    sourceOf?: (key: string) => SongLagSource | undefined;
    /** Told whenever the song starts or stops waiting for its first sound. */
    hold?: SongStartHold;
  } = {},
): PhoneSongLag => {
  const lag: SongLag = createSongLag(out);
  let song: string | null = null;
  let last: { s: PhoneLagState; at: number } | null = null;
  let wantsClock = false;
  let sounded = false;
  let waitingForFirstSound = false;
  return {
    state: (s, nowMs) => {
      const id = s.key ?? `#${s.index}`;
      // A moment's hold (a call) is a pause the user did not make; an ended queue plays nothing.
      const meantToPlay = s.playWhenReady && !s.suppressed && s.state !== "ended" && s.state !== "idle";
      if (id !== song && s.state !== "idle") {
        // Another song: the last one's start (and its cap) is over, this one holds from now.
        if (song !== null) options.hold?.waiting(false, "another_song");
        song = id;
        sounded = false;
        lag.song(nowMs, meantToPlay, s.key ? options.sourceOf?.(s.key) : undefined);
        last = null;
      }
      if (song === null) return;
      if (s.playing) sounded = true;
      waitingForFirstSound = meantToPlay && !sounded;
      options.hold?.waiting(waitingForFirstSound, sounded ? "sounded" : "abandoned");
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
    get waitingForFirstSound() {
      return waitingForFirstSound;
    },
  };
};

const log = scopeLogger("player");

/** Installs the lag watch once (from `index.js`, after error reporting): it lives as long as the app. */
export const watchPhoneSongLag = (): void => {
  const lag = createPhoneSongLag(
    {
      info: (line) => log.info(line),
      report: (report) => log.warn(report.message, report.fields),
    },
    { sourceOf: songSourceOf, hold: phoneSongStartHold },
  );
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

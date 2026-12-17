/**
 * The song start hold (PAR-PLAY-17): while a song waits for its first sound, the app's own background transfers (the
 * library save, cover and photo uploads) wait, so they do not share the link with the song's first chunks. They go
 * once the song sounds, once the start is abandoned, or after `SONG_START_HOLD_MAX_MS` (a song on a dead link never
 * holds them for long). The player feeds `waiting`; every held transfer awaits `whenFree` just before it starts.
 *
 * Logs (no song named): `song_start_hold.waiting`, `song_start_hold.transfer_held {what}`, and
 * `song_start_hold.released {reason, heldMs, transfers}` once per song start, when it ends (sounded, abandoned or
 * capped; `transfers` 0 when nothing had to wait).
 */

/** How long one song start may hold the transfers; past it they go even though the song has not sounded. */
export const SONG_START_HOLD_MAX_MS = 15_000;

export type SongStartHoldTimers = {
  set: (run: () => void, ms: number) => unknown;
  clear: (timer: unknown) => void;
};

export type SongStartHold = {
  /**
   * A song waits for its first sound (true), or no longer does (false: it sounded, or its start was abandoned;
   * `reason` is logged). Repeating the same value changes nothing.
   */
  waiting: (on: boolean, reason?: string) => void;
  /** Resolves when `what` may start: at once when nothing holds, else when the hold ends. */
  whenFree: (what: string) => Promise<void>;
  /** A song start holds the transfers now. */
  readonly holding: boolean;
};

export const createSongStartHold = (options: {
  log: (line: string) => void;
  maxHoldMs?: number;
  now?: () => number;
  timers?: SongStartHoldTimers;
}): SongStartHold => {
  const { log, maxHoldMs = SONG_START_HOLD_MAX_MS, now = Date.now } = options;
  const timers: SongStartHoldTimers = options.timers ?? { set: (run, ms) => setTimeout(run, ms), clear: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>) };
  /** The song start in progress: set from `waiting(true)` to `waiting(false)`, also once the cap released it. */
  let start: { since: number; cap: unknown; held: Array<() => void>; released: boolean } | null = null;
  /** The cap released this start: it holds nothing more until the next one. */
  let capped = false;

  const release = (reason: string) => {
    if (!start || start.released) return;
    const { since, cap, held } = start;
    timers.clear(cap);
    start.held = [];
    start.released = true;
    log(`song_start_hold.released ${JSON.stringify({ reason, heldMs: now() - since, transfers: held.length })}`);
    for (const go of held) go();
  };

  return {
    waiting: (on, reason = "stopped_waiting") => {
      if (on) {
        if (start) return;
        capped = false;
        start = {
          since: now(),
          cap: timers.set(() => {
            capped = true;
            release("cap");
          }, maxHoldMs),
          held: [],
          released: false,
        };
        log(`song_start_hold.waiting ${JSON.stringify({ maxHoldMs })}`);
        return;
      }
      release(reason);
      start = null;
      capped = false;
    },
    whenFree: (what) => {
      if (!start || capped) return Promise.resolve();
      const held = start.held;
      log(`song_start_hold.transfer_held ${JSON.stringify({ what, waitedMs: now() - start.since })}`);
      // Executor form: the phone's Hermes promise has no `Promise.withResolvers`.
      return new Promise<void>((resolve) => void held.push(resolve));
    },
    get holding() {
      return start !== null && !capped;
    },
  };
};

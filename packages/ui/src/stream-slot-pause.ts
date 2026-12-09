/**
 * Pause gives the place back, play asks again (ACCT-STREAM-08), shared by the web-rendered players.
 *
 * `createStreamSlotPauser` wraps a `StreamSlotGate` for one owner (a player screen) and remembers whether THIS device
 * gave back a held place on a user pause: only then does play ask the server again (`gate.resume()`); a play with
 * nothing paused (offline copy, place never taken) plays on without a request.
 *
 * `watchElementStreamSlotPause` hooks the `<audio>` / `<video>` element itself, so every way of pausing or playing
 * (buttons, keys, the OS media controls, native controls, the subtitles overlay) goes through the same rule.
 */
import type { StreamSlotAcquireOptions, StreamSlotGate } from "@space/stream-slots";

type Log = (message: string, detail?: Record<string, unknown>) => void;

const defaultLog: Log = (message, detail) => console.info(`[stream-slot-pause] ${message}`, detail ?? {});

export type StreamSlotPauseGate = Pick<StreamSlotGate, "acquire" | "release" | "pause" | "resume" | "holding">;

export type StreamSlotPauser = {
  /** A new start (new title, new song): asks for a place for this owner; forgets any pause. */
  acquire(options?: Omit<StreamSlotAcquireOptions, "owner">): Promise<"play" | "cancel">;
  /** The player closed or the music stopped: frees the place; forgets any pause. */
  release(): Promise<void>;
  /** The user paused: gives a held place back at once. */
  pause(): Promise<void>;
  /** The user pressed play: asks again when a pause gave the place back, else `"play"` without a request. */
  resume(): Promise<"play" | "cancel">;
  /** True while a user pause gave the place back and play has not got it again. */
  pausedByUser(): boolean;
  /** True while a resume question is open. */
  resuming(): boolean;
};

export const createStreamSlotPauser = (gate: StreamSlotPauseGate, owner: string, log: Log = defaultLog): StreamSlotPauser => {
  let paused = false;
  let inFlight: Promise<"play" | "cancel"> | null = null;
  return {
    acquire: (options = {}) => {
      paused = false;
      return gate.acquire({ ...options, owner });
    },
    release: () => {
      paused = false;
      return gate.release(owner);
    },
    pause: async () => {
      if (!gate.holding) {
        log("pause: no place held, nothing to give back", { owner, pausedBefore: paused });
        return;
      }
      paused = true;
      log("pause: giving the place back", { owner });
      await gate.pause(owner);
    },
    resume: () => {
      if (!paused) {
        log("resume: nothing paused, play on", { owner });
        return Promise.resolve("play");
      }
      if (inFlight) {
        log("resume: already asking, joining", { owner });
        return inFlight;
      }
      log("resume: asking for a place again", { owner });
      const run = gate
        .resume()
        .then((answer) => {
          if (answer === "play") paused = false;
          log("resume: answered", { owner, answer, stillPaused: paused });
          return answer;
        })
        .finally(() => {
          if (inFlight === run) inFlight = null;
        });
      inFlight = run;
      return run;
    },
    pausedByUser: () => paused,
    resuming: () => inFlight !== null,
  };
};

/** The parts of a media element the watcher reads and drives (a fake in tests). */
export type WatchedMediaElement = Pick<EventTarget, "addEventListener" | "removeEventListener"> & {
  ended: boolean;
  pause(): void;
  play(): Promise<void> | void;
};

/**
 * Every pause of `element` gives the place back (not the pause at the end of the media, nor the one this watcher makes
 * while asking); every play after such a pause is held paused until the place is got again; Cancel stays paused.
 * Returns the function that stops watching.
 */
export const watchElementStreamSlotPause = (element: WatchedMediaElement, pauser: StreamSlotPauser, log: Log = defaultLog): (() => void) => {
  let asking = false;
  const onPause = () => {
    if (element.ended) {
      log("element pause at the end: the end-of-media rule handles the place");
      return;
    }
    if (asking || pauser.resuming()) {
      log("element pause while asking: ignored");
      return;
    }
    void pauser.pause();
  };
  const onPlay = () => {
    if (!pauser.pausedByUser() || asking) return;
    asking = true;
    log("element play after a user pause: holding it paused while asking");
    element.pause();
    void pauser
      .resume()
      .then((answer) => {
        if (answer === "cancel") {
          log("element play: Cancel at the limit, staying paused");
          return;
        }
        log("element play: place got again, playing");
        return Promise.resolve(element.play()).catch((error: unknown) => log("element play rejected", { error: String(error) }));
      })
      .finally(() => {
        asking = false;
      });
  };
  element.addEventListener("pause", onPause);
  element.addEventListener("play", onPlay);
  return () => {
    element.removeEventListener("pause", onPause);
    element.removeEventListener("play", onPlay);
  };
};

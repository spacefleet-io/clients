import type { AudioPlaybackState } from "./index";

export const KEEP_JS_TASK = "SpaceAudioPlaybackKeepJs";
/** Long enough for the server's answer after a play pressed on a headset, or to send the place of a pause. */
export const GRACE_MS = 15_000;

/**
 * Android stops JS timers, and with them every `fetch` answer, while the app is not in front, unless a headless task
 * runs. One runs here while something plays and for `GRACE_MS` after, so a play pressed on a headset can ask the
 * server for its place (ACCT-STREAM-08) and the place keeps being held.
 */
export const createJsKeeper = (startTask: () => void) => {
  let isWanted = false;
  let grace: ReturnType<typeof setTimeout> | null = null;
  let endTask: (() => void) | null = null;

  const finish = () => {
    grace = null;
    isWanted = false;
    endTask?.();
    endTask = null;
  };

  return {
    heard: ({ playWhenReady, state }: AudioPlaybackState) => {
      if (playWhenReady && state !== "idle" && state !== "ended") {
        if (grace) clearTimeout(grace);
        grace = null;
        if (isWanted) return;
        isWanted = true;
        startTask();
      } else if (isWanted) {
        grace ??= setTimeout(finish, GRACE_MS);
      }
    },
    /** The headless task: lasts until `finish`. */
    task: () =>
      new Promise<void>((resolve) => {
        endTask?.();
        endTask = resolve;
        if (!isWanted) finish();
      }),
  };
};

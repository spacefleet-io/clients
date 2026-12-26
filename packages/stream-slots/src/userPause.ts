/**
 * The user's own pause and play on a player, through the stream limit (ACCT-STREAM-08): pausing gives the place back
 * at once (`gate.pause`), pressing play asks for one again first (`gate.resume`), and Cancel at the limit leaves the
 * player paused. A playback that holds no place (a download, a song kept offline) pauses and plays straight through.
 * Pure: every player (Badger's phone / TV video player and cast screen, Parrot's music player) passes its own
 * `setPaused`; pauses the app makes itself (a sheet opened over the video) never come through here.
 */
import type { StreamSlotGate } from "./gate";

export type UserPauseOptions = {
  gate: Pick<StreamSlotGate, "pause" | "resume">;
  /** The owner the player holds its place as (`"player"`, `"cast"`, `"music"`). */
  owner: string;
  /** Pauses (`true`) or plays (`false`) the player itself. */
  setPaused: (paused: boolean) => Promise<unknown>;
  /** False while this playback holds no place (played from disk): pause and play never touch the gate. */
  streamed: () => boolean;
  log?: (event: string, fields: Record<string, unknown>) => void;
};

export type UserPause = {
  /** The user paused: pause the player, then give the place back. */
  pause: () => Promise<void>;
  /** The user pressed play: ask for a place first. `"cancel"`: Cancel at the limit, the player stays paused. */
  play: () => Promise<"play" | "cancel">;
  /**
   * The play / pause button: `paused` is the state the player is in now. While an earlier press is under way the
   * player may not show it yet, so the press turns that one around instead.
   */
  toggle: (paused: boolean) => Promise<"play" | "cancel" | "paused">;
};

export const userPause = (options: UserPauseOptions): UserPause => {
  const log = options.log ?? (() => undefined);
  /** The last press while it is under way: a newer one takes over from it. */
  let underWay: { paused: boolean } | null = null;
  const pause = async (): Promise<void> => {
    const press = { paused: true };
    underWay = press;
    const streamed = options.streamed();
    log("stream_slot.user.pause", { owner: options.owner, streamed });
    try {
      await options.setPaused(true);
      // Play pressed meanwhile keeps the place it plays with.
      if (streamed && underWay === press) await options.gate.pause(options.owner);
    } finally {
      if (underWay === press) underWay = null;
    }
  };
  const play = async (): Promise<"play" | "cancel"> => {
    const press = { paused: false };
    underWay = press;
    const streamed = options.streamed();
    log("stream_slot.user.play", { owner: options.owner, streamed });
    try {
      if (streamed) {
        const answer = await options.gate.resume();
        log("stream_slot.user.play_answer", { owner: options.owner, answer, superseded: underWay !== press });
        // Pause pressed while the place was asked for: stay paused.
        if (answer === "cancel" || underWay !== press) return "cancel";
      }
      await options.setPaused(false);
      return "play";
    } finally {
      if (underWay === press) underWay = null;
    }
  };
  return {
    pause,
    play,
    toggle: async (paused) => {
      if (underWay?.paused ?? paused) return play();
      await pause();
      return "paused";
    },
  };
};

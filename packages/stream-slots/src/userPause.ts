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
  /** The play / pause button: `paused` is the state the player shows now. */
  toggle: (paused: boolean) => Promise<"play" | "cancel" | "paused">;
};

export const userPause = (options: UserPauseOptions): UserPause => {
  const log = options.log ?? (() => undefined);
  const pause = async (): Promise<void> => {
    const streamed = options.streamed();
    log("stream_slot.user.pause", { owner: options.owner, streamed });
    await options.setPaused(true);
    if (streamed) await options.gate.pause(options.owner);
  };
  const play = async (): Promise<"play" | "cancel"> => {
    const streamed = options.streamed();
    log("stream_slot.user.play", { owner: options.owner, streamed });
    if (streamed) {
      const answer = await options.gate.resume();
      log("stream_slot.user.play_answer", { owner: options.owner, answer });
      if (answer === "cancel") return "cancel";
    }
    await options.setPaused(false);
    return "play";
  };
  return {
    pause,
    play,
    toggle: async (paused) => {
      if (paused) return play();
      await pause();
      return "paused";
    },
  };
};

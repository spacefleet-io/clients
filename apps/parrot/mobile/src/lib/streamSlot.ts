/**
 * The account's stream limit on the phone (ACCT-STREAM-01..04): one `StreamSlotGate` for the whole app. Streamed music
 * asks for a place before it starts; songs kept on the phone, or played with no connection, never ask
 * (ACCT-STREAM-03). The question (every device playing, the user picks the one to stop) and the taken-over notice
 * are `MobileStreamSlotPrompt` (`@space/mobile-shell/stream-slot-prompt`), mounted once in `App.tsx`. Another device
 * taking the place over stops the music (the queue is cleared, so playing again goes through the question again); the
 * music reaching its end gives the place back.
 *
 * ACCT-STREAM-08: the user's own pause gives the place back at once and play asks for it again first
 * (`musicUserPause`, every play / pause button in the app and the TV remote). The notification, the lock screen and a
 * headset pause and play the player directly: a pause there gives the place back the same way, and a play there with
 * the place given back pauses again at once and asks (the question waits in the app).
 */
import { getApiBaseUrl } from "@space/shared/api";
import { AudioPlayback, showsPause, type AudioPlaybackState } from "@space/mobile-audio-playback";
import { StreamSlotGate, createStreamSlotsClient, userPause, type UserPause } from "@space/stream-slots";
import { activeProfileId } from "./activeProfile";

const log = (event: string, fields: Record<string, unknown>) => console.log(`parrot.${event}`, JSON.stringify(fields));

let sessionToken: string | null = null;

export const streamSlots = new StreamSlotGate({
  client: createStreamSlotsClient({ baseUrl: getApiBaseUrl, getToken: () => sessionToken }),
  app: "parrot",
  getProfileId: () => activeProfileId(),
  onTakenOver: (by) => {
    log("stream_slot.stop_music", { by });
    queueStreamed = false;
    void AudioPlayback.stop().catch(() => undefined);
  },
  onError: (error) => log("stream_slot.error", { error: String(error) }),
  log,
});

let stateWatch: { remove: () => void } | null = null;
/** The queue holds songs streamed from the account (not only kept ones): its pause and play go through the place. */
let queueStreamed = false;
/** The play / pause button showed pause at the player's last change. */
let wasPlaying = false;

/**
 * The user's own pause and play (ACCT-STREAM-08): `pause()` pauses and gives the place back at once, `play()` asks
 * for it again first (`"cancel"` = Cancel at the limit, the music stays paused). A queue of kept songs never asks.
 */
export const musicUserPause: UserPause = userPause({
  gate: streamSlots,
  owner: "music",
  setPaused: (paused) => (paused ? AudioPlayback.pause() : AudioPlayback.play()),
  streamed: () => queueStreamed,
  log,
});

/** The player changed outside the app's buttons (notification, lock screen, headset) or reached its end. */
const watchPlayer = (state: AudioPlaybackState) => {
  const playing = showsPause(state);
  const was = wasPlaying;
  wasPlaying = playing;
  if (state.state === "ended") {
    if (streamSlots.holding) {
      log("stream_slot.music_ended", {});
      void streamSlots.release();
    }
    return;
  }
  // A call holding the music back for a moment is not a pause (PLAY-FOCUS-01).
  if (was && !playing && !state.suppressed && streamSlots.holding) {
    log("stream_slot.outside_pause", { mediaId: state.mediaId });
    void streamSlots.pause("music");
    return;
  }
  if (!was && playing && queueStreamed && !streamSlots.holding && streamSlots.getState().kind !== "asking") {
    log("stream_slot.outside_play", { mediaId: state.mediaId });
    void AudioPlayback.pause().then(
      () => musicUserPause.play(),
      () => undefined,
    );
  }
};

/**
 * Asks for a place before streamed music starts. `"play"`: start it. `"cancel"`: the user chose Cancel at the limit:
 * the music stays as it was. Only kept songs (or no connection) never ask. `addsToQueue`: the songs join the queue
 * (Play next, Add to queue) instead of replacing it; while the music is paused that takes no place yet, the next play
 * asks for it (ACCT-STREAM-08).
 */
export const acquireStream = async (request: { token: string; streamed: boolean; addsToQueue?: boolean }): Promise<"play" | "cancel"> => {
  stateWatch ??= AudioPlayback.onState(watchPlayer);
  if (!request.streamed) {
    log("stream_slot.not_streamed_skip", { addsToQueue: request.addsToQueue === true });
    if (request.addsToQueue !== true) queueStreamed = false;
    return "play";
  }
  sessionToken = request.token;
  if (request.addsToQueue === true && !wasPlaying && !streamSlots.holding) {
    log("stream_slot.added_while_paused", {});
    queueStreamed = true;
    return "play";
  }
  const answer = await streamSlots.acquire({ kind: "play", owner: "music" });
  if (answer === "play") queueStreamed = true;
  return answer;
};

/** The music stopped for good (sign-out): give the place back. */
export const releaseStream = () => streamSlots.release();

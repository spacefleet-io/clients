/**
 * ACCT-STREAM-01..04 on Badger desktop: the one stream place this app's player holds while it streams, through the
 * shared `StreamSlotGate` (`@space/stream-slots`). The desktop has one player, so one gate for the whole renderer.
 *
 * - `useMpvPlaybackEngine`'s loadStream calls `acquireDesktopStreamSlot()` before a STREAMED source loads, never for an
 *   offline copy (ACCT-STREAM-03). A place already held (next episode, format reload) is reused without a request.
 *   `"cancel"` = the user chose Cancel in the stream-limit picker (every device playing, ACCT-STREAM-02): the load ends
 *   as stopped (no error shown) and the player closes.
 * - Another device takes the place over: the player closes and `StreamSlotPrompt` shows "Playing on {device} now".
 * - The engine's teardown (player closed) calls `releaseDesktopStreamSlot()`.
 * - ACCT-STREAM-08: the user pausing calls `pauseDesktopStreamSlot()` (the place goes back at once, no notice); the
 *   user pressing play after that calls `resumeDesktopStreamSlot()` first: at the limit it asks the same question, and
 *   `"cancel"` keeps the player paused (it never closes it). A pause while no place is held (offline copy, already
 *   paused) remembers nothing, so play just plays.
 *
 * The session token and the player's close action are handed in by `MediaPlaybackController` while it is mounted; the
 * API base URL is read at every request (the API host can change at sign-in).
 */
import { getApiBaseUrl } from "@space/shared/api";
import { createStreamSlotsClient, StreamSlotGate, StreamSlotsError, type StreamSlotsClient } from "@space/stream-slots";
import { profileStore } from "@/lib/profileStore";
import { rendererLogger } from "@/logger";

const log = rendererLogger.child({ scope: "stream-slot" });

export type DesktopStreamSlotDeps = {
  client: StreamSlotsClient;
  getProfileId: () => string | null | undefined;
  /** Closes the player (tears mpv down). */
  closePlayback: () => void;
  timers?: ConstructorParameters<typeof StreamSlotGate>[0]["timers"];
};

/** The renderer's stream place: the gate the prompt follows, and the player's acquire/release. */
export type DesktopStreamSlot = {
  gate: StreamSlotGate;
  acquire: () => Promise<"play" | "cancel">;
  release: () => Promise<void>;
  /** The user paused: give the held place back now (ACCT-STREAM-08). */
  pause: () => Promise<void>;
  /** The user pressed play after `pause`: "play" = play on, "cancel" = stay paused. "play" when nothing was paused. */
  resume: () => Promise<"play" | "cancel">;
  /** True while a user pause gave the place back and play has not got it again. */
  pausedByUser: () => boolean;
};

export const createDesktopStreamSlot = (deps: DesktopStreamSlotDeps): DesktopStreamSlot => {
  const gate = new StreamSlotGate({
    client: deps.client,
    app: "badger",
    getProfileId: deps.getProfileId,
    onTakenOver: (by) => {
      log.info({ deviceType: by.deviceType }, "stream_slot.taken_over: closing playback");
      deps.closePlayback();
    },
    onError: (error) => {
      const err = error instanceof Error ? error.message : String(error);
      const status = error instanceof StreamSlotsError ? error.status : undefined;
      // No answer at all is the user's connection, not a fault: info, so it files no error report (REL-LOG-06).
      if (status === 0) log.info({ err }, "stream_slot.request_unanswered");
      else log.warn({ err, status }, "stream_slot.request_failed");
    },
    log: (event, fields) => log.info(fields, event),
    ...(deps.timers ? { timers: deps.timers } : {}),
  });
  let userPaused = false;
  return {
    gate,
    acquire: async (): Promise<"play" | "cancel"> => {
      userPaused = false;
      const answer = await gate.acquire({ owner: "player" });
      log.info({ answer }, "stream_slot.acquire");
      if (answer === "cancel") deps.closePlayback();
      return answer;
    },
    release: () => {
      userPaused = false;
      return gate.release("player");
    },
    pause: async () => {
      if (!gate.holding) {
        log.info({ userPaused }, "stream_slot.pause_skipped: no place held");
        return;
      }
      userPaused = true;
      log.info({}, "stream_slot.pause: giving the place back");
      await gate.pause("player");
    },
    resume: async (): Promise<"play" | "cancel"> => {
      if (!userPaused) {
        log.info({}, "stream_slot.resume: nothing paused, play");
        return "play";
      }
      const answer = await gate.resume();
      log.info({ answer }, "stream_slot.resume");
      // Cancel at the limit stays paused (the player stays open); the next play asks again.
      if (answer === "play") userPaused = false;
      return answer;
    },
    pausedByUser: () => userPaused,
  };
};

let token: string | null = null;
let closeHandler: (() => void) | null = null;

/** The signed-in session's token, kept current by `MediaPlaybackController`. */
export const setDesktopStreamSlotToken = (next: string | null) => {
  token = next;
};

/**
 * The player's close action, registered by the `MediaPlaybackController` whose playback is open or launching. Returns
 * the unregister, which only clears the handler while it is still this one (another controller may have taken over).
 */
export const setDesktopStreamSlotCloseHandler = (handler: () => void): (() => void) => {
  closeHandler = handler;
  return () => {
    if (closeHandler === handler) closeHandler = null;
  };
};

const currentClient = () => createStreamSlotsClient({ baseUrl: getApiBaseUrl(), getToken: () => token });

const desktopStreamSlot = createDesktopStreamSlot({
  client: {
    startStream: (request) => currentClient().startStream(request),
    heartbeat: (streamId) => currentClient().heartbeat(streamId),
    stopStream: (streamId) => currentClient().stopStream(streamId),
  },
  getProfileId: () => profileStore.getSnapshot().activeId,
  closePlayback: () => closeHandler?.(),
});

export const desktopStreamSlotGate = desktopStreamSlot.gate;
export const acquireDesktopStreamSlot = desktopStreamSlot.acquire;
export const releaseDesktopStreamSlot = desktopStreamSlot.release;
export const pauseDesktopStreamSlot = desktopStreamSlot.pause;
export const resumeDesktopStreamSlot = desktopStreamSlot.resume;
export const isDesktopStreamSlotPausedByUser = desktopStreamSlot.pausedByUser;

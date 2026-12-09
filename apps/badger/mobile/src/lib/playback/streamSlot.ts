/**
 * The account's stream limit on the phone (ACCT-STREAM-01..04): one `StreamSlotGate` for the whole app, shared by the
 * player screen (kind `play`) and the cast screen (kind `cast`), so switching from one to the other hands the same
 * place over instead of asking twice. The question (every device playing, the user picks the one to stop) and the
 * taken-over notice are `MobileStreamSlotPrompt` (`@space/mobile-shell/stream-slot-prompt`), mounted once in `App.tsx`.
 *
 * - `acquireStream(...)` before a streamed source starts; a download played from disk never asks (ACCT-STREAM-03).
 * - `onStreamTakenOver(listener)`: another device took the place over; the listening screen stops and closes.
 * - `streamUserPause(...)`: the user's own pause and play (ACCT-STREAM-08): a pause gives the place back, play asks again.
 * - `streamSlots.release(owner)` when the screen closes.
 */
import { getApiBaseUrl } from "@space/shared/api";
import {
  StreamSlotGate,
  createStreamSlotsClient,
  userPause,
  type StreamDevice,
  type StreamKind,
  type UserPause,
} from "@space/stream-slots";
import { getViewingScope } from "../profiles/activeViewingScope";

/** The screen that holds the place: the closing player must not free the place the cast screen just took. */
export type StreamOwner = "player" | "cast";

const log = (event: string, fields: Record<string, unknown>) => console.warn(event, JSON.stringify(fields));

let sessionToken: string | null = null;
const takenOverListeners = new Set<(by: StreamDevice) => void>();

export const streamSlots = new StreamSlotGate({
  client: createStreamSlotsClient({ baseUrl: getApiBaseUrl, getToken: () => sessionToken }),
  app: "badger",
  getProfileId: () => getViewingScope().profileId,
  onTakenOver: (by) => {
    for (const listener of [...takenOverListeners]) listener(by);
  },
  onError: (error) => log("stream_slot.error", { error: String(error) }),
  log,
});

/**
 * Asks for a place before a playback starts. `"play"`: start it. `"cancel"`: the user chose Cancel at "Already playing
 * on {device}. Play here instead?": close the screen, nothing else changes. A download played from disk never asks.
 */
export const acquireStream = (request: { token: string; kind: StreamKind; owner: StreamOwner; offline: boolean }): Promise<"play" | "cancel"> => {
  if (request.offline) {
    log("stream_slot.offline_skip", { kind: request.kind, owner: request.owner });
    return Promise.resolve("play");
  }
  sessionToken = request.token;
  return streamSlots.acquire({ kind: request.kind, owner: request.owner });
};

export const onStreamTakenOver = (listener: (by: StreamDevice) => void): (() => void) => {
  takenOverListeners.add(listener);
  return () => {
    takenOverListeners.delete(listener);
  };
};

/**
 * The user's own pause and play on a screen (ACCT-STREAM-08): `pause()` pauses and gives the place back at once,
 * `play()` asks for it again first (`"cancel"` = Cancel at the limit, the video stays paused). `streamed` false (a
 * download played from disk) never touches the place.
 */
export const streamUserPause = (
  owner: StreamOwner,
  setPaused: (paused: boolean) => Promise<unknown>,
  streamed: () => boolean,
): UserPause => userPause({ gate: streamSlots, owner, setPaused, streamed, log });

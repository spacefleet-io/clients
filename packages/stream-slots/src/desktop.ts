/**
 * The account's stream limit in a desktop app whose gate runs in the main process (ACCT-STREAM-01..04; Parrot and
 * Dodo): the shared `StreamSlotGate` sits next to the session token and the list of kept titles, so the window never
 * holds the token. The window asks before a title starts (`acquire(titleId)`), draws the gate's state (the question,
 * the taken-over notice) from `onState`, and answers through `answer` / `dismiss`.
 *
 * - A title kept on this computer plays from its kept copy and never asks (ACCT-STREAM-03).
 * - Another title starting while the place is held reuses it without a request.
 * - `release()` when playback stops (queue over, stop, sign-out, quit) gives the place back (ACCT-STREAM-04).
 * - At the limit the window lists every device playing and the user picks the one to stop (`{ stop: streamId }`,
 *   ACCT-STREAM-02); `parseStreamSlotAnswer` reads that answer as it comes over IPC.
 * - `pause()` when the user pauses gives the place back at once; `resume(titleId)` when they play again asks first,
 *   and "cancel" means stay paused (ACCT-STREAM-08).
 */
import { StreamSlotGate, type StreamSlotAnswer, type StreamSlotGateState } from "./gate";
import { createStreamSlotsClient } from "./client";
import type { StreamApp } from "./contract";

export type DesktopStreamSlots = {
  acquire: (titleId: string) => Promise<"play" | "cancel">;
  answer: (answer: StreamSlotAnswer) => void;
  /** The user paused: the place goes back at once (no notice). */
  pause: () => Promise<void>;
  /** The user plays again after `pause`: asks again; "cancel" = stay paused. A kept title never asks. */
  resume: (titleId: string) => Promise<"play" | "cancel">;
  dismiss: () => void;
  release: () => Promise<void>;
  state: () => StreamSlotGateState;
};

/** The window's answer as it comes over IPC: "playHere", `{ stop: streamId }`, anything else is "cancel". */
export const parseStreamSlotAnswer = (answer: unknown): StreamSlotAnswer => {
  if (answer === "playHere") return "playHere";
  if (typeof answer === "object" && answer !== null) {
    const stop = (answer as { stop?: unknown }).stop;
    if (typeof stop === "string" && stop.length > 0) return { stop };
  }
  return "cancel";
};

export const createDesktopStreamSlots = (deps: {
  app: StreamApp;
  apiBaseUrl: string;
  token: () => string | null;
  /** The profile playback names (STOR-BW-11); null = the account's main profile. */
  profileId: () => Promise<string | null>;
  isKept: (titleId: string) => boolean;
  onState: (state: StreamSlotGateState) => void;
  log: (line: string) => void;
  fetch?: typeof fetch;
}): DesktopStreamSlots => {
  let profileId: string | null = null;
  const log = (event: string, fields: Record<string, unknown>) => deps.log(`[stream] ${event} ${JSON.stringify(fields)}`);
  const gate = new StreamSlotGate({
    client: createStreamSlotsClient({ baseUrl: deps.apiBaseUrl, getToken: deps.token, fetch: deps.fetch }),
    app: deps.app,
    getProfileId: () => profileId,
    onError: (error) => log("error", { error: String(error) }),
    log,
  });
  gate.subscribe(() => deps.onState(gate.getState()));
  return {
    acquire: async (titleId) => {
      if (deps.isKept(titleId)) {
        log("kept_skip", { titleId });
        return "play";
      }
      profileId = await deps.profileId().catch(() => null);
      return gate.acquire({ kind: "play", owner: "player" });
    },
    answer: (answer) => {
      log("answer", { answer });
      gate.answer(answer);
    },
    pause: async () => {
      log("pause", { holding: gate.holding });
      await gate.pause("player");
    },
    resume: async (titleId) => {
      if (deps.isKept(titleId)) {
        log("kept_skip", { titleId, on: "resume" });
        return "play";
      }
      profileId = await deps.profileId().catch(() => null);
      const answer = await gate.resume();
      log("resume", { titleId, answer });
      return answer;
    },
    dismiss: () => gate.dismiss(),
    release: () => gate.release(),
    state: () => gate.getState(),
  };
};

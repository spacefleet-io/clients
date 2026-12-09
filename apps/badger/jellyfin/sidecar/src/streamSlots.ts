import { StreamSlotGate, streamSlotText, type StreamDevice, type StreamSlotsClient, type StreamSlotTimers } from "@space/stream-slots";

/**
 * The Jellyfin server's place in the profile's stream limit (ACCT-STREAM-01..04), on top of the shared
 * `StreamSlotGate` (`packages/stream-slots`). The plugin (`StreamLimitGuard.cs`) reports every Jellyfin playback of a
 * Badger item here: `start` when it starts, `poll` while it plays, `stop` when it ends.
 *
 * - The Jellyfin server signs in once, so the API sees one device: the gate holds that device's one place, for the
 *   followed profile (INTG-PROF-01), while one Jellyfin session (the `holder`) plays. A second Jellyfin session on the
 *   same server is a second video of the same profile, so it meets the limit here, naming the playing session's
 *   device (the API would only replace the server's own stream and never count it twice).
 * - Jellyfin apps have no yes/no dialog a server can open, so the question "Already playing on {device}. Play here
 *   instead?" (ACCT-STREAM-02) goes to the viewer's app as a message and its playback is stopped (Cancel changes
 *   nothing). Starting the same title again in the same Jellyfin session within `PLAY_HERE_WINDOW_MS` is "Play here":
 *   the start goes again with `takeover: true` (or takes the place from the other Jellyfin session).
 * - Taken over (by another device through the API, or by another Jellyfin session): the next `poll` of the session
 *   that held the place answers `takenOver` with "Playing on {device} now"; the plugin stops that playback.
 * - Paused (ACCT-STREAM-08): a `poll` with `paused` gives the session's place back at once (`gate.pause`), with no
 *   notice, and answers `paused`. The first `poll` without `paused` afterwards asks again exactly like `start`: a
 *   free place plays on; at the limit it answers `limit` (the plugin shows the question and pauses the player again,
 *   never stops it), and pressing play again in the same session within `PLAY_HERE_WINDOW_MS` is "Play here"
 *   (Jellyfin draws no device list, so this stops the oldest stream: `takeover: true` with no id).
 * - The API cannot be reached: the gate lets the playback run without a place (ACCT-STREAM-05, option A).
 */

/** How long after the question a new start of the same title in the same Jellyfin session counts as "Play here". */
export const PLAY_HERE_WINDOW_MS = 120_000;

/** `deviceType` of a Jellyfin session as the shared texts label it ("Jellyfin" when the session has no name). */
const JELLYFIN_DEVICE_TYPE = "jellyfin";

export type StreamStartInput = {
  /** The Jellyfin session id (one app on one device). */
  session: string;
  /** The Jellyfin item id: a new start of the same item after the question is "Play here". */
  item: string;
  /** The Jellyfin session's device name, shown to the other session if this one takes its place. */
  deviceName: string | null;
  /** UI language for the texts (en, fr, nl, de; anything else is English). */
  language: string;
};

type StreamLimitAnswer = { status: "limit"; device: StreamDevice; text: string };

export type StreamStartAnswer =
  | { status: "play"; takeover: boolean }
  /** Stop this playback and show `text` (ACCT-STREAM-02). */
  | StreamLimitAnswer;

export type StreamPollAnswer =
  | { status: "play" }
  /** This session holds no place (never asked, already stopped, or played without a place). */
  | { status: "idle" }
  /** Paused: the place went back (ACCT-STREAM-08); play again asks first. */
  | { status: "paused" }
  /** Another device took the place: stop this playback and show `text`. */
  | { status: "takenOver"; device: StreamDevice; text: string }
  /** Play again after a pause met the limit: pause the player again and show `text` (ACCT-STREAM-02/08). */
  | StreamLimitAnswer;

export type JellyfinStreamSlotsOptions = {
  client: StreamSlotsClient;
  /** The followed profile (INTG-PROF-01), read at each start. */
  getProfileId: () => string | null;
  log: (message: string, meta?: Record<string, unknown>) => void;
  now?: () => number;
  timers?: StreamSlotTimers;
};

type Holder = { session: string; device: StreamDevice };

export class JellyfinStreamSlots {
  private readonly gate: StreamSlotGate;
  private readonly now: () => number;
  private holder: Holder | null = null;
  /** `${session}|${item}` → when the question was sent. */
  private readonly offered = new Map<string, number>();
  /** Jellyfin sessions whose place another Jellyfin session took, with that session's device. */
  private readonly evicted = new Map<string, StreamDevice>();
  /** Jellyfin sessions paused after holding the place (ACCT-STREAM-08), with their device for the resume. */
  private readonly paused = new Map<string, StreamDevice>();
  /** A resume still asking the API, so the next polls of the same session wait for it instead of asking twice. */
  private readonly resuming = new Map<string, Promise<StreamPollAnswer>>();
  /**
   * Sessions seen paused since their resume met the limit. Only then is the next play the user's second press
   * ("Play here"), not a progress report sent before the plugin's pause took effect or a client that ignored it.
   */
  private readonly armed = new Set<string>();

  constructor(private readonly options: JellyfinStreamSlotsOptions) {
    this.now = options.now ?? Date.now;
    this.gate = new StreamSlotGate({
      client: options.client,
      app: "badger",
      getProfileId: options.getProfileId,
      log: (event, fields) => options.log(event, fields),
      onError: (error) => options.log("stream slot request failed", { error: error instanceof Error ? error.message : String(error) }),
      ...(options.timers ? { timers: options.timers } : {}),
    });
  }

  /** The Jellyfin session holding the place, for diagnostics and tests. */
  get holderSession(): string | null {
    return this.holder?.session ?? null;
  }

  async start(input: StreamStartInput): Promise<StreamStartAnswer> {
    const self: Holder = { session: input.session, device: { deviceName: input.deviceName?.trim() || null, deviceType: JELLYFIN_DEVICE_TYPE } };
    this.evicted.delete(input.session);
    this.paused.delete(input.session);
    if (this.holder?.session === input.session && this.gate.getState().kind !== "takenOver") {
      // Next episode or a restart in the same Jellyfin session: the place is reused (the gate asks no one).
      await this.gate.acquire({ owner: input.session });
      this.log("stream place reused", { session: input.session });
      return { status: "play", takeover: false };
    }
    const key = `${input.session}|${input.item}`;
    this.pruneOffers();
    const playHere = this.offered.has(key);
    this.offered.delete(key);

    if (this.holder && this.holder.session !== input.session && this.gate.getState().kind === "playing") {
      const other = this.holder;
      if (!playHere) return this.ask(key, other.device, input.language, "jellyfin_session");
      // "Play here" against another Jellyfin session of this server: the server's place moves to this session.
      this.evicted.set(other.session, self.device);
      this.holder = self;
      await this.gate.acquire({ owner: input.session });
      this.log("stream place taken from another Jellyfin session", { session: input.session, from: other.session });
      return { status: "play", takeover: true };
    }

    // No Jellyfin session plays (or the one that did was taken over): ask the API.
    const before = this.gate.getState();
    if (this.holder && this.holder.session !== input.session && before.kind === "takenOver") this.evicted.set(this.holder.session, before.device);
    this.holder = null;
    this.gate.dismiss();
    let asked: StreamDevice | null = null;
    const unsubscribe = this.gate.subscribe(() => {
      const state = this.gate.getState();
      if (state.kind !== "asking") return;
      asked = state.device;
      this.gate.answer(playHere ? "playHere" : "cancel");
    });
    let outcome: "play" | "cancel";
    try {
      outcome = await this.gate.acquire({ owner: input.session });
    } finally {
      unsubscribe();
    }
    if (outcome === "cancel") {
      return this.ask(key, asked ?? { deviceName: null, deviceType: null }, input.language, "api");
    }
    this.holder = self;
    this.log("stream place taken", { session: input.session, takeover: playHere, held: this.gate.holding });
    return { status: "play", takeover: playHere };
  }

  async poll(session: string, language: string, paused = false): Promise<StreamPollAnswer> {
    const by = this.evicted.get(session);
    if (by) {
      this.evicted.delete(session);
      return this.takenOver(session, by, language, "jellyfin_session");
    }
    const inFlight = this.resuming.get(session);
    if (inFlight) {
      if (!paused) return inFlight;
      // Paused again while play was still asking: once it settles, the paused branch below gives the place back.
      await inFlight;
    }
    if (this.holder?.session === session) {
      const state = this.gate.getState();
      if (state.kind === "takenOver") {
        this.holder = null;
        this.gate.dismiss();
        return this.takenOver(session, state.device, language, "api");
      }
      if (!paused) return { status: "play" };
      // ACCT-STREAM-08: paused, so the place goes back now, with no notice.
      const device = this.holder.device;
      this.paused.set(session, device);
      this.holder = null;
      await this.gate.pause(session);
      this.log("stream place given back: paused", { session, held: this.gate.holding });
      return { status: "paused" };
    }
    if (!this.paused.has(session)) return { status: "idle" };
    if (paused) {
      if (this.offered.has(`${session}|resume`)) this.armed.add(session);
      return { status: "paused" };
    }
    const resume = this.resume(session, language).finally(() => this.resuming.delete(session));
    this.resuming.set(session, resume);
    return resume;
  }

  /** Play pressed again after a pause (ACCT-STREAM-08): asks like `start`; at the limit the session stays paused. */
  private async resume(session: string, language: string): Promise<StreamPollAnswer> {
    const device = this.paused.get(session) ?? { deviceName: null, deviceType: JELLYFIN_DEVICE_TYPE };
    const key = `${session}|resume`;
    this.pruneOffers();
    const playHere = this.offered.has(key) && this.armed.has(session);
    this.offered.delete(key);
    this.armed.delete(session);
    this.log("stream place: resume after pause", { session, playHere, holder: this.holder?.session ?? null });

    if (this.holder && this.holder.session !== session && this.gate.getState().kind === "playing") {
      const other = this.holder;
      if (!playHere) return this.ask(key, other.device, language, "jellyfin_session");
      this.evicted.set(other.session, device);
      this.paused.delete(session);
      this.holder = { session, device };
      await this.gate.acquire({ owner: session });
      this.log("stream place taken from another Jellyfin session on resume", { session, from: other.session });
      return { status: "play" };
    }

    const before = this.gate.getState();
    if (this.holder && before.kind === "takenOver") this.evicted.set(this.holder.session, before.device);
    this.holder = null;
    this.gate.dismiss();
    let asked: StreamDevice | null = null;
    const unsubscribe = this.gate.subscribe(() => {
      const state = this.gate.getState();
      if (state.kind !== "asking") return;
      asked = state.device;
      // Jellyfin draws no device list: "Play here" stops the oldest stream (takeover without an id).
      this.gate.answer(playHere ? "playHere" : "cancel");
    });
    let outcome: "play" | "cancel";
    try {
      // `acquire` with this session as owner, not `gate.resume()`: the gate remembers only the last pause, and
      // another Jellyfin session may have played and paused since.
      outcome = await this.gate.acquire({ owner: session });
    } finally {
      unsubscribe();
    }
    if (outcome === "cancel") return this.ask(key, asked ?? { deviceName: null, deviceType: null }, language, "api");
    this.paused.delete(session);
    this.holder = { session, device };
    this.log("stream place taken again on resume", { session, takeover: playHere, held: this.gate.holding });
    return { status: "play" };
  }

  /** The Jellyfin playback ended: frees the place when this session held it. */
  async stop(session: string): Promise<void> {
    this.evicted.delete(session);
    this.paused.delete(session);
    this.offered.delete(`${session}|resume`);
    this.armed.delete(session);
    if (this.holder?.session !== session) {
      this.log("stream stop ignored: session holds no place", { session, holder: this.holder?.session ?? null });
      return;
    }
    this.holder = null;
    await this.gate.release(session);
    this.log("stream place released", { session });
  }

  private ask(key: string, device: StreamDevice, language: string, source: string): StreamLimitAnswer {
    this.offered.set(key, this.now());
    this.log("stream limit: asked to play here instead", { key, source, deviceType: device.deviceType });
    return { status: "limit", device, text: streamSlotText(language, "alreadyPlaying", device) };
  }

  private takenOver(session: string, device: StreamDevice, language: string, source: string): StreamPollAnswer {
    this.log("stream taken over", { session, source, deviceType: device.deviceType });
    return { status: "takenOver", device, text: streamSlotText(language, "playingElsewhere", device) };
  }

  private pruneOffers() {
    const cutoff = this.now() - PLAY_HERE_WINDOW_MS;
    for (const [key, at] of this.offered) if (at < cutoff) this.offered.delete(key);
  }

  private log(message: string, meta: Record<string, unknown>) {
    this.options.log(message, meta);
  }
}

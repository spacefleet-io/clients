/**
 * @level unit
 * `StreamSlotGate`: the player-facing flow the phone, TV and Parrot players share (ACCT-STREAM-01..04): ask before
 * playing, the limit question (every device playing, the user picks the one to stop), takeover, the taken-over notice, release, casting, and
 * what happens when the API cannot be reached. Runs against a fake `StreamSlotsClient` and fake timers.
 * The per-app wiring is proven next to each app (badger-mobile `tests/stream-slot-phone.test.ts`, Parrot phone
 * `tests/stream-slot.test.ts`, Parrot desktop `tests/stream-slot.test.tsx`).
 */
import { describe, expect, it } from "vitest";
import {
  StreamSlotGate,
  StreamSlotsError,
  deviceToTakeOver,
  type HeartbeatResult,
  type StartStreamRequest,
  type StartStreamResult,
  type StreamSlotGateState,
  type StreamSlotsClient,
  type StreamSlotTimers,
} from "../src/index";

const SUITE = "stream-slots.gate";

type Step = StartStreamResult | Error;

const fakeClient = () => {
  const starts: StartStreamRequest[] = [];
  const stops: string[] = [];
  const startReplies: Step[] = [];
  const beatReplies: Array<HeartbeatResult | Error> = [];
  /** Set to hold every stop request until it resolves; `events` records start/stop order. */
  const stopHold: { wait: Promise<void> | null } = { wait: null };
  const events: string[] = [];
  const client: StreamSlotsClient = {
    startStream: async (request) => {
      starts.push(request);
      events.push("start");
      const reply = startReplies.shift();
      console.info(`[${SUITE}] start ${JSON.stringify(request)} -> ${reply instanceof Error ? reply.message : (reply?.status ?? "none")}`);
      if (!reply) throw new Error("no start reply queued");
      if (reply instanceof Error) throw reply;
      return reply;
    },
    heartbeat: async (streamId) => {
      const reply = beatReplies.shift() ?? { status: "alive", expiresInSeconds: 60 };
      console.info(`[${SUITE}] heartbeat ${streamId} -> ${reply instanceof Error ? reply.message : reply.status}`);
      if (reply instanceof Error) throw reply;
      return reply;
    },
    stopStream: async (streamId) => {
      console.info(`[${SUITE}] stop ${streamId}`);
      stops.push(streamId);
      if (stopHold.wait) await stopHold.wait;
      events.push(`stopped ${streamId}`);
    },
  };
  return { client, starts, stops, startReplies, beatReplies, stopHold, events };
};

const fakeTimers = () => {
  const intervals = new Map<number, () => void>();
  let next = 0;
  const timers: StreamSlotTimers = {
    setInterval: (callback) => {
      next += 1;
      intervals.set(next, callback);
      return next;
    },
    clearInterval: (handle) => intervals.delete(handle as number),
  };
  return { timers, tick: () => [...intervals.values()].forEach((callback) => callback()), count: () => intervals.size };
};

const started = (streamId: string): StartStreamResult => ({
  status: "started",
  stream: { streamId, profileId: "p1", heartbeatIntervalSeconds: 20, expiresInSeconds: 60 },
});
const atLimit = (deviceName: string | null, deviceType = "tv"): StartStreamResult => ({
  status: "limit",
  limit: 1,
  playingOn: [{ streamId: "other", deviceName, deviceType, startedAt: "2026-11-06T10:00:00Z" }],
});
/** Parrot at its limit of 3, listed newest first so the gate's own ordering is what the test sees. */
const threeAtLimit = (): StartStreamResult => ({
  status: "limit",
  limit: 3,
  playingOn: [
    { streamId: "pixel", deviceName: "Pixel", deviceType: "mobile", startedAt: "2026-12-09T14:36:00Z" },
    { streamId: "office-pc", deviceName: "office-pc", deviceType: "desktop", startedAt: "2026-12-09T14:35:00Z" },
    { streamId: "den-pc", deviceName: "den-pc", deviceType: "desktop", startedAt: "2026-12-09T02:29:00Z" },
  ],
});

/** Settles the fake client's already-resolved promises (microtasks only, no clock). */
const flush = async () => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
};

const makeGate = (profileId: string | null = "p1", app: "badger" | "parrot" = "badger") => {
  const api = fakeClient();
  const clock = fakeTimers();
  const takenOver: unknown[] = [];
  const states: StreamSlotGateState[] = [];
  const gate = new StreamSlotGate({
    client: api.client,
    app,
    getProfileId: () => profileId,
    onTakenOver: (by) => takenOver.push(by),
    log: (event, fields) => console.info(`[${SUITE}] ${event} ${JSON.stringify(fields)}`),
    timers: clock.timers,
  });
  gate.subscribe(() => states.push(gate.getState()));
  return { gate, api, clock, takenOver, states };
};

describe("StreamSlotGate", () => {
  it("@req ACCT-STREAM-01[badger-mobile,parrot,dodo] asks the server before playing and plays when a place is free", async () => {
    const { gate, api, clock } = makeGate();
    api.startReplies.push(started("s1"));
    expect(await gate.acquire()).toBe("play");
    console.info(`[${SUITE}] state after acquire ${JSON.stringify(gate.getState())} holding=${gate.holding}`);
    expect(api.starts).toEqual([{ app: "badger", profileId: "p1", kind: "play", takeover: false }]);
    expect(gate.getState()).toEqual({ kind: "playing" });
    expect(gate.holding).toBe(true);
    expect(clock.count()).toBe(1);
    // A second acquire (format reload, next episode or song of the same playback) reuses the held place.
    expect(await gate.acquire()).toBe("play");
    expect(api.starts).toHaveLength(1);
  });

  it("@req ACCT-STREAM-02[badger-mobile,parrot,dodo] at the limit asks about the device playing; Play here takes its place over", async () => {
    const { gate, api } = makeGate();
    api.startReplies.push(atLimit("Living room TV"), started("s2"));
    const answer = gate.acquire();
    await flush();
    console.info(`[${SUITE}] state at limit ${JSON.stringify(gate.getState())}`);
    expect(gate.getState()).toEqual({
      kind: "asking",
      device: { deviceName: "Living room TV", deviceType: "tv" },
      playingOn: [{ streamId: "other", deviceName: "Living room TV", deviceType: "tv", startedAt: "2026-11-06T10:00:00Z" }],
    });
    gate.answer("playHere");
    expect(await answer).toBe("play");
    expect(api.starts.map((start) => [start.takeover, start.takeoverStreamId ?? null])).toEqual([[false, null], [true, "other"]]);
    expect(gate.getState()).toEqual({ kind: "playing" });
  });

  it("@req ACCT-STREAM-02[badger-mobile,parrot,dodo] Cancel changes nothing: no takeover, no place held", async () => {
    const { gate, api } = makeGate();
    api.startReplies.push(atLimit(null, "mobile"));
    const answer = gate.acquire();
    await flush();
    gate.answer("cancel");
    expect(await answer).toBe("cancel");
    expect(api.starts).toHaveLength(1);
    expect(api.stops).toEqual([]);
    expect(gate.getState()).toEqual({ kind: "idle" });
    expect(gate.holding).toBe(false);
  });

  it("@req ACCT-STREAM-02[badger-mobile,parrot,dodo] asks again when another device took the last place between the question and Play here", async () => {
    const { gate, api } = makeGate();
    api.startReplies.push(atLimit("Phone"), atLimit("Laptop", "desktop"), started("s3"));
    const answer = gate.acquire();
    await flush();
    gate.answer("playHere");
    await flush();
    expect(gate.getState()).toMatchObject({ kind: "asking", device: { deviceName: "Laptop", deviceType: "desktop" } });
    gate.answer("playHere");
    expect(await answer).toBe("play");
  });

  it("@req ACCT-STREAM-02[badger-mobile,parrot,dodo] lists every device playing, oldest first, and stops the one the user picks", async () => {
    const { gate, api } = makeGate("p1", "parrot");
    // Chris's case (prod, 2026-12-09): two computers and a phone; the user keeps the oldest computer.
    api.startReplies.push(threeAtLimit(), started("s4"));
    const answer = gate.acquire();
    await flush();
    const state = gate.getState();
    console.info(`[${SUITE}] state at limit ${JSON.stringify(state)}`);
    if (state.kind !== "asking") throw new Error(`expected asking, got ${state.kind}`);
    expect(state.playingOn.map((device) => device.streamId)).toEqual(["den-pc", "office-pc", "pixel"]);
    expect(state.device).toEqual({ deviceName: "den-pc", deviceType: "desktop" });
    gate.answer({ stop: "office-pc" });
    expect(await answer).toBe("play");
    console.info(`[${SUITE}] starts ${JSON.stringify(api.starts)}`);
    expect(api.starts.map((start) => [start.takeover, start.takeoverStreamId ?? null])).toEqual([
      [false, null],
      [true, "office-pc"],
    ]);
    expect(gate.getState()).toEqual({ kind: "playing" });
  });

  it("@req ACCT-STREAM-02[badger-mobile,parrot,dodo] the picked device stopped meanwhile and the place is still taken: asks again with the fresh list", async () => {
    const { gate, api } = makeGate("p1", "parrot");
    const fresh: StartStreamResult = {
      status: "limit",
      limit: 3,
      playingOn: [
        { streamId: "den-pc", deviceName: "den-pc", deviceType: "desktop", startedAt: "2026-12-09T02:29:00Z" },
        { streamId: "pixel", deviceName: "Pixel", deviceType: "mobile", startedAt: "2026-12-09T14:36:00Z" },
        { streamId: "tablet", deviceName: "Tablet", deviceType: "mobile", startedAt: "2026-12-09T14:40:00Z" },
      ],
    };
    api.startReplies.push(threeAtLimit(), fresh, started("s5"));
    const answer = gate.acquire();
    await flush();
    gate.answer({ stop: "office-pc" });
    await flush();
    const state = gate.getState();
    console.info(`[${SUITE}] state after the stale pick ${JSON.stringify(state)}`);
    if (state.kind !== "asking") throw new Error(`expected asking, got ${state.kind}`);
    expect(state.playingOn.map((device) => device.streamId)).toEqual(["den-pc", "pixel", "tablet"]);
    gate.answer("playHere");
    expect(await answer).toBe("play");
    expect(api.starts.map((start) => start.takeoverStreamId ?? null)).toEqual([null, "office-pc", "den-pc"]);
  });

  it("@req ACCT-STREAM-02[badger-mobile,parrot,dodo] Cancel at the list sends nothing more", async () => {
    const { gate, api } = makeGate("p1", "parrot");
    api.startReplies.push(threeAtLimit());
    const answer = gate.acquire();
    await flush();
    gate.answer("cancel");
    expect(await answer).toBe("cancel");
    console.info(`[${SUITE}] starts after cancel ${JSON.stringify(api.starts)}`);
    expect(api.starts).toHaveLength(1);
    expect(api.stops).toEqual([]);
    expect(gate.getState()).toEqual({ kind: "idle" });
  });

  it("@req ACCT-STREAM-02[parrot] with several streams playing (Parrot) the oldest is the one Play here stops", () => {
    const device = deviceToTakeOver([
      { streamId: "b", deviceName: "Kitchen phone", deviceType: "mobile", startedAt: "2026-11-06T10:05:00Z" },
      { streamId: "a", deviceName: "Office laptop", deviceType: "desktop", startedAt: "2026-11-06T10:00:00Z" },
      { streamId: "c", deviceName: "Car", deviceType: "mobile", startedAt: "2026-11-06T10:09:00Z" },
    ]);
    console.info(`[${SUITE}] device to take over ${JSON.stringify(device)}`);
    expect(device).toEqual({ deviceName: "Office laptop", deviceType: "desktop" });
  });

  it("@req ACCT-STREAM-02[badger-mobile,parrot,dodo] taken over by another device: the player is told to stop and the notice names the device", async () => {
    const { gate, api, clock, takenOver } = makeGate();
    api.startReplies.push(started("s1"));
    await gate.acquire();
    api.beatReplies.push({ status: "taken_over", by: { deviceName: "Bedroom TV", deviceType: "tv" } });
    clock.tick();
    await flush();
    console.info(`[${SUITE}] state after takeover ${JSON.stringify(gate.getState())}`);
    expect(takenOver).toEqual([{ deviceName: "Bedroom TV", deviceType: "tv" }]);
    expect(gate.getState()).toEqual({ kind: "takenOver", device: { deviceName: "Bedroom TV", deviceType: "tv" } });
    expect(gate.holding).toBe(false);
    // The player closing afterwards keeps the notice up until the user dismisses it.
    await gate.release();
    expect(gate.getState().kind).toBe("takenOver");
    gate.dismiss();
    expect(gate.getState()).toEqual({ kind: "idle" });
  });

  it("@req ACCT-STREAM-04[badger-mobile,parrot,dodo] heartbeats every interval while playing and frees the place on release", async () => {
    const { gate, api, clock } = makeGate();
    api.startReplies.push(started("s1"));
    await gate.acquire();
    clock.tick();
    clock.tick();
    await flush();
    await gate.release();
    expect(api.stops).toEqual(["s1"]);
    expect(clock.count()).toBe(0);
    expect(gate.getState()).toEqual({ kind: "idle" });
  });

  it("release while the question is open answers it with cancel", async () => {
    const { gate, api } = makeGate();
    api.startReplies.push(atLimit("TV"));
    const answer = gate.acquire();
    await flush();
    await gate.release();
    expect(await answer).toBe("cancel");
    expect(gate.getState()).toEqual({ kind: "idle" });
  });

  // #1757 hand-try: ~8 min into Sintel on the TV, logcat showed `stream_slot.gate.answer cancel` then
  // `stream_slot.stop` with nobody touching the remote. That pair is what `release()` logged: the player screen
  // unmounted because Metro reloaded the whole JS app (`Running "SpaceBadgerMobile"` 3 s later, same pid) 1.2 s after
  // a `git rebase` rewrote the files Metro served. These pin that nothing in the gate itself ends a long playback.
  it("@req ACCT-STREAM-04[badger-mobile,parrot,dodo] a long playback keeps its place: 40 min of heartbeats, a failed beat, an expiry and a stray Cancel never stop it", async () => {
    const { gate, api, clock, takenOver, states } = makeGate();
    api.startReplies.push(started("s1"));
    expect(await gate.acquire({ owner: "player" })).toBe("play");
    // 20 s heartbeats for 40 minutes; beat 10 fails on the network, beat 50 finds the stream expired (device slept).
    for (let beat = 1; beat <= 120; beat += 1) {
      if (beat === 10) api.beatReplies.push(new StreamSlotsError("heartbeat", 0, null));
      if (beat === 50) {
        api.beatReplies.push({ status: "ended" });
        api.startReplies.push(started("s1b"));
      }
      clock.tick();
      await flush();
      if (beat % 30 === 0) console.info(`[${SUITE}] long-play beat=${beat} (${beat * 20}s) state=${JSON.stringify(gate.getState())} holding=${gate.holding} stops=${JSON.stringify(api.stops)}`);
    }
    // A prompt closed twice or a TV back press reaching `answer` while no question is open changes nothing.
    gate.answer("cancel");
    await flush();
    console.info(`[${SUITE}] long-play end starts=${JSON.stringify(api.starts)} stops=${JSON.stringify(api.stops)} states=${JSON.stringify(states)}`);
    expect(api.stops).toEqual([]);
    expect(takenOver).toEqual([]);
    expect(api.starts.map((start) => start.takeover)).toEqual([false, false]);
    expect(gate.holding).toBe(true);
    expect(gate.getState()).toEqual({ kind: "playing" });
    expect(states.some((state) => state.kind === "asking")).toBe(false);
    expect(clock.count()).toBe(1);
  });

  it("a release is logged as stream_slot.gate.release, never as the user answering Cancel", async () => {
    const api = fakeClient();
    const events: Array<[string, Record<string, unknown>]> = [];
    const gate = new StreamSlotGate({
      client: api.client,
      app: "badger",
      getProfileId: () => "p1",
      log: (event, fields) => {
        console.info(`[${SUITE}] ${event} ${JSON.stringify(fields)}`);
        events.push([event, fields]);
      },
      timers: fakeTimers().timers,
    });
    api.startReplies.push(started("s1"));
    await gate.acquire({ owner: "player" });
    await gate.release("player");
    console.info(`[${SUITE}] release events ${JSON.stringify(events)}`);
    expect(events.map(([event]) => event)).not.toContain("stream_slot.gate.answer");
    expect(events).toContainEqual(["stream_slot.gate.release", { owner: "player", holder: "player", streamId: "s1", asking: false }]);
    expect(api.stops).toEqual(["s1"]);
  });

  it("release during the start request frees the place the late answer took", async () => {
    const { gate, api } = makeGate();
    const pending = Promise.withResolvers<StartStreamResult>();
    api.client.startStream = (request) => {
      api.starts.push(request);
      return pending.promise;
    };
    const answer = gate.acquire();
    await flush();
    const released = gate.release();
    pending.resolve(started("late"));
    expect(await answer).toBe("cancel");
    await released;
    await flush();
    expect(api.stops).toEqual(["late"]);
  });

  it("@req ACCT-STREAM-03[badger-mobile] casting takes the place as kind cast; a held play place is given back first, without a question", async () => {
    const { gate, api } = makeGate();
    api.startReplies.push(started("play-1"), started("cast-1"));
    expect(await gate.acquire({ owner: "player" })).toBe("play");
    expect(await gate.acquire({ kind: "cast", owner: "cast" })).toBe("play");
    console.info(`[${SUITE}] starts ${JSON.stringify(api.starts)} stops ${JSON.stringify(api.stops)}`);
    expect(api.starts.map((start) => start.kind)).toEqual(["play", "cast"]);
    expect(api.stops).toEqual(["play-1"]);
    // The closing player cannot free the place the cast screen now holds.
    await gate.release("player");
    expect(api.stops).toEqual(["play-1"]);
    expect(gate.holding).toBe(true);
    await gate.release("cast");
    expect(api.stops).toEqual(["play-1", "cast-1"]);
  });

  it("an owner's release frees its own place", async () => {
    const { gate, api } = makeGate();
    api.startReplies.push(started("s1"));
    await gate.acquire({ owner: "player" });
    await gate.release("player");
    expect(api.stops).toEqual(["s1"]);
    expect(gate.holding).toBe(false);
  });

  it("@req ACCT-STREAM-05[badger-mobile,parrot,dodo] API unreachable: plays anyway without holding a place, and asks again on the next playback", async () => {
    const { gate, api, clock } = makeGate(null);
    api.startReplies.push(new StreamSlotsError("start", 0, null), started("s1"));
    expect(await gate.acquire()).toBe("play");
    expect(api.starts[0]).toEqual({ app: "badger", kind: "play", takeover: false });
    expect(clock.count()).toBe(0);
    await gate.release();
    expect(await gate.acquire()).toBe("play");
    expect(api.starts).toHaveLength(2);
  });

  it("@req ACCT-STREAM-01[parrot] Parrot asks with app parrot", async () => {
    const { gate, api } = makeGate("p9", "parrot");
    api.startReplies.push(started("m1"));
    expect(await gate.acquire()).toBe("play");
    expect(api.starts).toEqual([{ app: "parrot", profileId: "p9", kind: "play", takeover: false }]);
  });

  it("@req ACCT-STREAM-08[badger-mobile,parrot,dodo] pause gives the place back at once, with no notice; resume asks again and plays", async () => {
    const { gate, api, clock, takenOver, states } = makeGate("p1", "parrot");
    api.startReplies.push(started("s1"), started("s2"));
    expect(await gate.acquire({ owner: "player" })).toBe("play");
    await gate.pause("player");
    console.info(`[${SUITE}] after pause state=${JSON.stringify(gate.getState())} stops=${JSON.stringify(api.stops)} holding=${gate.holding}`);
    expect(api.stops).toEqual(["s1"]);
    expect(gate.holding).toBe(false);
    expect(clock.count()).toBe(0);
    expect(gate.getState()).toEqual({ kind: "idle" });
    expect(takenOver).toEqual([]);
    expect(states.some((state) => state.kind === "takenOver")).toBe(false);

    expect(await gate.resume()).toBe("play");
    console.info(`[${SUITE}] after resume starts=${JSON.stringify(api.starts)}`);
    expect(api.starts.map((start) => [start.kind, start.takeover])).toEqual([
      ["play", false],
      ["play", false],
    ]);
    expect(gate.getState()).toEqual({ kind: "playing" });
    expect(clock.count()).toBe(1);
    // The owner held at the pause still holds the resumed place: a stale screen cannot free it.
    await gate.release("other-screen");
    expect(gate.holding).toBe(true);
  });

  it("@req ACCT-STREAM-08[badger-mobile,parrot,dodo] resume at the limit opens the question; Cancel stays paused and the next play asks again", async () => {
    const { gate, api } = makeGate("p1", "parrot");
    api.startReplies.push(started("s1"), threeAtLimit(), threeAtLimit(), started("s2"));
    await gate.acquire({ owner: "player" });
    await gate.pause("player");

    const first = gate.resume();
    await flush();
    const state = gate.getState();
    console.info(`[${SUITE}] resume at limit ${JSON.stringify(state)}`);
    if (state.kind !== "asking") throw new Error(`expected asking, got ${state.kind}`);
    expect(state.playingOn.map((device) => device.streamId)).toEqual(["den-pc", "office-pc", "pixel"]);
    gate.answer("cancel");
    expect(await first).toBe("cancel");
    expect(gate.holding).toBe(false);
    expect(gate.getState()).toEqual({ kind: "idle" });

    const second = gate.resume();
    await flush();
    expect(gate.getState()).toMatchObject({ kind: "asking" });
    gate.answer({ stop: "den-pc" });
    expect(await second).toBe("play");
    console.info(`[${SUITE}] starts ${JSON.stringify(api.starts)}`);
    expect(api.starts.map((start) => [start.takeover, start.takeoverStreamId ?? null])).toEqual([
      [false, null],
      [false, null],
      [false, null],
      [true, "den-pc"],
    ]);
  });

  it("@req ACCT-STREAM-08[badger-mobile] a cast paused resumes as a cast; another screen's pause leaves the place alone", async () => {
    const { gate, api } = makeGate();
    api.startReplies.push(started("cast-1"), started("cast-2"));
    await gate.acquire({ kind: "cast", owner: "cast" });
    await gate.pause("player");
    expect(api.stops).toEqual([]);
    expect(gate.holding).toBe(true);
    await gate.pause("cast");
    expect(await gate.resume()).toBe("play");
    console.info(`[${SUITE}] starts ${JSON.stringify(api.starts)} stops ${JSON.stringify(api.stops)}`);
    expect(api.starts.map((start) => start.kind)).toEqual(["cast", "cast"]);
    expect(api.stops).toEqual(["cast-1"]);
  });

  it("@req ACCT-STREAM-08[badger-mobile,parrot,dodo] a player closed while paused does not come back as paused", async () => {
    const { gate, api } = makeGate();
    api.startReplies.push(started("cast-1"), started("play-1"));
    await gate.acquire({ kind: "cast", owner: "cast" });
    await gate.pause("cast");
    await gate.release();
    // Nothing paused any more: resume is a plain start (kind play), not the forgotten cast.
    expect(await gate.resume()).toBe("play");
    expect(api.starts.map((start) => start.kind)).toEqual(["cast", "play"]);
  });

  it("@req ACCT-STREAM-08[badger-mobile,parrot,dodo] play pressed while the pause's stop is still in flight waits for it and keeps kind and owner", async () => {
    const { gate, api } = makeGate();
    api.startReplies.push(started("cast-1"), started("cast-2"));
    await gate.acquire({ kind: "cast", owner: "cast" });
    const held = Promise.withResolvers<void>();
    api.stopHold.wait = held.promise;
    const pausing = gate.pause("cast");
    const resuming = gate.resume();
    await flush();
    console.info(`[${SUITE}] while stop in flight events=${JSON.stringify(api.events)}`);
    expect(api.starts).toHaveLength(1); // no new start before the old stream is gone
    held.resolve();
    await pausing;
    expect(await resuming).toBe("play");
    console.info(`[${SUITE}] events=${JSON.stringify(api.events)} starts=${JSON.stringify(api.starts)}`);
    expect(api.events).toEqual(["start", "stopped cast-1", "start"]);
    expect(api.starts.map((start) => start.kind)).toEqual(["cast", "cast"]);
    expect(gate.holding).toBe(true);
    // The resumed place keeps the pausing owner: another screen cannot free it.
    await gate.release("player");
    expect(gate.holding).toBe(true);
  });
});

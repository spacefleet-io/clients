/**
 * @test-id PARROT-MOBILE-STREAM-SLOT-001
 * @level integration
 * @req ACCT-STREAM-01[parrot]
 * @req ACCT-STREAM-02[parrot]
 * @req ACCT-STREAM-03[parrot]
 * @req ACCT-STREAM-04[parrot]
 * @req ACCT-STREAM-08[parrot]
 * @why The account's stream limit on Parrot's phone player. The real `playTracks` / `queueTracks` / `stopPlayback` and
 *   the real app gate (`src/lib/streamSlot.ts`, `@space/stream-slots`) run over a fake API answering
 *   `POST /playback/streams`, heartbeats and `DELETE`, with the native player captured. The question is read from the
 *   gate state the app's modal (`MobileStreamSlotPrompt`) renders and answered the way its buttons do
 *   (`streamSlots.answer`):
 *   - streamed songs ask for a place (app `parrot`, the listening profile) before the queue is handed to the player;
 *   - at the limit the gate asks with every device playing, the oldest preselected; picking another stops that one,
 *     Cancel leaves the music as it was and `usePlay` shows no error;
 *   - another device taking the place over stops the music and leaves "Playing on {device} now" to show;
 *   - songs kept on the phone, or no connection, never ask;
 *   - sign-out and the music's end give the place back; heartbeats run every 20 s;
 *   - the user's pause (`musicUserPause`, every play / pause button) gives the place back at once and play asks first,
 *     Cancel staying paused; a pause or play from the lock screen (the player's own state change) does the same.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type ApiCall = { method: string; path: string; body: unknown; auth: string | null };
type Reply = { status: number; body?: unknown };
type PlayerState = { state: string; playWhenReady?: boolean; suppressed?: boolean; mediaId?: string | null };
type StateListener = (state: PlayerState) => void;

const ctl = vi.hoisted(() => ({
  language: "en",
  kept: new Set<string>(),
  offline: false,
  player: [] as string[],
  stateListeners: [] as StateListener[],
  calls: [] as Array<{ method: string; path: string; body: unknown; auth: string | null }>,
  startReplies: [] as Array<{ status: number; body?: unknown }>,
  heartbeatReplies: [] as Array<{ status: number; body?: unknown }>,
  errors: [] as unknown[],
}));

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  // usePlay is called as a plain function here: its second state (`error`, after `starting`) records what the screen
  // would show.
  let calls = 0;
  const useState = <T>(initial: T) => {
    const slot = calls++ % 2;
    return [initial, (next: T) => slot === 1 && next !== null && ctl.errors.push(next)];
  };
  return { ...actual, default: { ...actual, useState }, useState };
});
vi.mock("react-native", () => ({}));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate: (route: string) => ctl.player.push(`navigate ${route}`) }) }));
vi.mock("@space/mobile-shell/i18n", () => ({ useTranslation: () => ({ t: (key: string) => key }), getCurrentLanguage: () => ctl.language }));
vi.mock("@space/mobile-shell/logger", () => ({
  scopeLogger: () => ({ debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined }),
}));
vi.mock("../src/state/session", () => ({ useSignedIn: () => ({ token: "phone-token", libraryKey: "key" }) }));
vi.mock("@space/mobile-media-proxy", () => ({
  MediaProxy: {
    start: async () => undefined,
    stop: async () => undefined,
    registerChunkedFile: async (file: { id: string }) => `http://127.0.0.1:9999/${file.id}`,
    onDownload: () => () => undefined,
  },
  accountProxyConfig: async () => {
    if (ctl.offline) throw new Error("NETWORK_DOWN");
    return { clientKind: "storage-tunnel" };
  },
}));
vi.mock("@space/mobile-audio-playback", () => ({
  showsPause: (state: PlayerState) => state.playWhenReady === true && state.suppressed !== true && state.state !== "ended",
  AudioPlayback: {
    pause: async () => {
      ctl.player.push("pause");
    },
    play: async () => {
      ctl.player.push("play");
    },
    setQueue: async (items: Array<{ id: string }>) => {
      ctl.player.push(`setQueue ${items.map((item) => item.id).join(",")}`);
      return { state: "buffering" };
    },
    addItems: async (items: Array<{ id: string }>, where: string) => {
      ctl.player.push(`addItems ${where} ${items.map((item) => item.id).join(",")}`);
      return { state: "ready" };
    },
    // Nothing added in this test is playing or up next already (PAR-CARD-02 leaves those out).
    getState: async () => ({ mediaId: null }),
    getUpNext: async () => [],
    setShuffle: async () => ({ state: "buffering" }),
    setGains: async () => undefined,
    setLimiting: async () => undefined,
    stop: async () => {
      ctl.player.push("stop");
      return { state: "idle" };
    },
    onState: (listener: StateListener) => {
      ctl.stateListeners.push(listener);
      return { remove: () => undefined };
    },
  },
}));
vi.mock("../src/lib/evenVolume", () => ({ getEvenVolume: () => ({ on: false, level: "normal" }), subscribeEvenVolume: () => () => undefined }));
vi.mock("../src/lib/library", () => ({
  // The account's copy, plus the phone's kept one for kept songs.
  trackFiles: async (trackId: string) =>
    [`file-${trackId}`, ...(ctl.kept.has(trackId) ? [`kept-${trackId}`] : [])].map((id) => ({
      id,
      trackId,
      mime: "audio/flac",
      lossless: true,
      bitrateKbps: null,
      sizeBytes: 1000,
      lightCopy: false,
      createdAt: 0,
    })),
  chunkedFile: async (file: { id: string; mime: string; sizeBytes: number }) => ({ ...file, chunks: [] }),
  coverUri: async () => null,
  keptCoverUri: () => null,
}));
vi.mock("../src/lib/kept", () => ({ keptFileIdFor: (trackId: string) => (ctl.kept.has(trackId) ? `kept-${trackId}` : null), keptLayout: (file: unknown) => file }));

import { setApiBaseUrl } from "@space/shared/api";
import { playTracks, queueTracks, stopPlayback } from "../src/lib/playback";
import { musicUserPause, streamSlots } from "../src/lib/streamSlot";
import { streamSlotPrompt } from "@space/stream-slots";
import { setActiveProfile } from "../src/lib/activeProfile";
import { usePlay } from "../src/state/usePlay";

const TAG = "[PARROT-MOBILE-STREAM-SLOT-001]";
const log = (phase: string, data?: unknown) => console.info(`${TAG} ${phase}${data === undefined ? "" : ` ${JSON.stringify(data)}`}`);

const PROFILE_ID = "8d2f3b1c-5a6e-4c7d-9b0a-1e2f3a4b5c6d";

const started = (streamId: string): Reply => ({
  status: 201,
  body: { streamId, profileId: PROFILE_ID, heartbeatIntervalSeconds: 20, expiresInSeconds: 60 },
});
const atLimit = (...devices: Array<{ name: string | null; type: string; at: string }>): Reply => ({
  status: 409,
  body: {
    error: "stream_limit",
    limit: devices.length,
    playingOn: devices.map((device, index) => ({ streamId: `other-${index}`, deviceName: device.name, deviceType: device.type, startedAt: device.at })),
  },
});
/** Three devices, oldest first (the server's order): the profile's limit. */
const THREE = [
  { name: "Pixel de Léa", type: "mobile", at: "2026-11-11T01:00:00Z" },
  { name: "Mac de Chris", type: "desktop", at: "2026-11-11T02:00:00Z" },
  { name: "Salon", type: "tv", at: "2026-11-11T03:00:00Z" },
];

const track = (id: string) => ({ id, albumId: "al-1", title: id, artistName: "Juniper Skies", number: 1, disc: 1, durationMs: 1000, cover: null });
const tracks = [track("tr-1"), track("tr-2")];
const play = (startIndex = 0) => playTracks({ token: "phone-token", libraryKey: "key", albumTitle: "Low Orbit", tracks: tracks as never, startIndex });

const streamCalls = () => ctl.calls.filter((call) => call.path.includes("/playback/streams"));
const settle = async (rounds = 10) => {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve();
};
/** Resolves once the gate asks (after the 409 arrives): what the modal then shows. */
const nextQuestion = async () => {
  const { promise, resolve } = Promise.withResolvers<void>();
  const stop = streamSlots.subscribe(() => {
    if (streamSlots.getState().kind === "asking") resolve();
  });
  if (streamSlots.getState().kind === "asking") resolve();
  await promise;
  stop();
  const state = streamSlots.getState();
  log("question", state);
  return state.kind === "asking" ? state : null;
};
/** The native player changed (notification, lock screen, headset, or the app's own play / pause). */
const emit = async (state: PlayerState) => {
  log("player.state", state);
  for (const listener of ctl.stateListeners) listener(state);
  await settle();
};
const PLAYING: PlayerState = { state: "ready", playWhenReady: true, mediaId: "tr-1" };
const PAUSED: PlayerState = { state: "ready", playWhenReady: false, mediaId: "tr-1" };

beforeEach(() => {
  ctl.language = "en";
  ctl.kept = new Set();
  ctl.offline = false;
  ctl.player = [];
  ctl.calls = [];
  ctl.startReplies = [];
  ctl.heartbeatReplies = [];
  ctl.errors = [];
  setApiBaseUrl("http://api.test");
  setActiveProfile({ id: PROFILE_ID, isMain: true } as never);
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const call: ApiCall = { method, path, body: init?.body ? JSON.parse(String(init.body)) : null, auth: headers.Authorization ?? null };
    ctl.calls.push(call);
    let reply: Reply;
    if (method === "POST" && path.endsWith("/playback/streams")) reply = ctl.startReplies.shift() ?? { status: 500 };
    else if (method === "POST" && path.endsWith("/heartbeat")) reply = ctl.heartbeatReplies.shift() ?? { status: 200, body: { expiresInSeconds: 60 } };
    else if (method === "DELETE") reply = { status: 204 };
    else reply = { status: 404 };
    log("api", { ...call, status: reply.status });
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), { status: reply.status, headers: { "content-type": "application/json" } });
  });
});

afterEach(async () => {
  await streamSlots.release();
  streamSlots.dismiss();
  // The app's player watch keeps the last state it saw: start every test from a paused player.
  await emit(PAUSED);
  vi.useRealTimers();
  vi.restoreAllMocks();
  setActiveProfile(null);
});

describe("Parrot phone player obeys the account's stream limit", () => {
  it("@req ACCT-STREAM-01[parrot] streamed songs ask for a place for the listening profile before the player gets the queue; sign-out gives it back", async () => {
    ctl.startReplies.push(started("s1"));
    log("phase.play");
    await play();
    log("phase.playing", { calls: streamCalls(), player: ctl.player });
    expect(streamCalls()[0]).toMatchObject({
      method: "POST",
      body: { app: "parrot", profileId: PROFILE_ID, kind: "play", takeover: false },
      auth: "Bearer phone-token",
    });
    expect(ctl.player).toEqual(["setQueue tr-1,tr-2"]);
    expect(streamSlots.getState()).toEqual({ kind: "playing" });

    log("phase.queue-more");
    await queueTracks({ token: "phone-token", libraryKey: "key", tracks: [track("tr-3")] as never, where: "end" });
    // The place already held is reused: no second request.
    expect(streamCalls()).toHaveLength(1);
    expect(ctl.player.at(-1)).toBe("addItems end tr-3");

    log("phase.sign-out");
    await stopPlayback();
    log("phase.signed-out", { calls: streamCalls() });
    expect(streamCalls().at(-1)).toMatchObject({ method: "DELETE", path: expect.stringContaining("/playback/streams/s1") });
    expect(streamSlots.holding).toBe(false);
  });

  it("@req ACCT-STREAM-02[parrot] at the limit the gate asks with every device playing, the oldest preselected; picking another stops that one", async () => {
    ctl.language = "fr";
    ctl.startReplies.push(atLimit(...THREE), started("s2"));
    const playing = play();
    const question = await nextQuestion();
    const prompt = question ? streamSlotPrompt(ctl.language, question.playingOn, { timeZone: "UTC" }) : null;
    log("phase.asked", { prompt, player: ctl.player });
    expect(prompt?.rows.map((row) => row.label)).toEqual(["Pixel de Léa", "Mac de Chris", "Salon"]);
    expect(prompt?.defaultStreamId).toBe("other-0");
    expect([prompt?.confirm, prompt?.cancel]).toEqual(["Arrêter et lire ici", "Annuler"]);
    expect(ctl.player).toEqual([]);

    log("phase.stop-mac");
    streamSlots.answer({ stop: "other-1" });
    await playing;
    log("phase.played", { calls: streamCalls(), player: ctl.player });
    expect(streamCalls()).toMatchObject([{ body: { takeover: false } }, { body: { takeover: true, takeoverStreamId: "other-1" } }]);
    expect(ctl.player).toEqual(["setQueue tr-1,tr-2"]);
  });

  it("@req ACCT-STREAM-02[parrot] Cancel leaves the music as it was: no queue change, no takeover, no error shown", async () => {
    ctl.startReplies.push(atLimit(...THREE));
    const { play: playFromScreen } = usePlay();
    const playing = playFromScreen(tracks as never, 0, { title: "Low Orbit" });
    const question = await nextQuestion();
    expect(question?.playingOn).toHaveLength(3);

    log("phase.cancel");
    streamSlots.answer("cancel");
    await playing;
    log("phase.cancelled", { calls: streamCalls(), player: ctl.player, errors: ctl.errors });
    expect(ctl.player).toEqual([]);
    expect(ctl.errors).toEqual([]);
    expect(streamCalls()).toHaveLength(1);
    expect(streamSlots.holding).toBe(false);
  });

  it("@req ACCT-STREAM-02[parrot] @req ACCT-STREAM-04[parrot] heartbeats every 20 s; taken over by another device, the music stops and the modal says where it plays now", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    ctl.startReplies.push(started("s1"));
    await play();

    log("phase.heartbeat-alive");
    vi.advanceTimersByTime(20_000);
    await settle();
    expect(streamCalls().filter((call) => call.path.endsWith("/s1/heartbeat"))).toHaveLength(1);
    expect(ctl.player).toEqual(["setQueue tr-1,tr-2"]);

    log("phase.heartbeat-taken-over");
    ctl.heartbeatReplies.push({ status: 409, body: { error: "stream_taken_over", byDeviceName: "Mac de Chris", byDeviceType: "desktop" } });
    vi.advanceTimersByTime(20_000);
    // The 409 reaches the gate after more microtask turns than settle() gives on some hosts (the public GitHub runner):
    // wait for the stop itself.
    await vi.waitFor(() => expect(ctl.player).toEqual(["setQueue tr-1,tr-2", "stop"]));
    log("phase.taken-over", { player: ctl.player, gate: streamSlots.getState() });
    // The modal shows "Playing on Mac de Chris now" from this state until Close (`dismiss`).
    expect(streamSlots.getState()).toEqual({ kind: "takenOver", device: { deviceName: "Mac de Chris", deviceType: "desktop" } });
    expect(streamSlots.holding).toBe(false);
  });

  it("@req ACCT-STREAM-04[parrot] the music reaching its end gives the place back", async () => {
    ctl.startReplies.push(started("s3"));
    await play();
    log("phase.ended", { listeners: ctl.stateListeners.length });
    await emit({ state: "ended", playWhenReady: false });
    await settle();
    log("phase.released", { calls: streamCalls() });
    expect(streamCalls().at(-1)).toMatchObject({ method: "DELETE", path: expect.stringContaining("/playback/streams/s3") });
    expect(streamSlots.holding).toBe(false);
  });

  it("@req ACCT-STREAM-03[parrot] songs kept on the phone, or played with no connection, never ask", async () => {
    ctl.kept = new Set(["tr-1", "tr-2"]);
    await play();
    log("phase.kept", { calls: streamCalls(), player: ctl.player });
    expect(streamCalls()).toEqual([]);
    expect(ctl.player).toEqual(["setQueue tr-1,tr-2"]);

    ctl.kept = new Set(["tr-2"]);
    ctl.offline = true;
    await play(1);
    log("phase.offline", { calls: streamCalls(), player: ctl.player });
    expect(streamCalls()).toEqual([]);
    expect(ctl.player.at(-1)).toBe("setQueue tr-2");

    // One streamed song in an otherwise kept list does ask.
    ctl.offline = false;
    ctl.startReplies.push(started("s4"));
    await play();
    expect(streamCalls()).toHaveLength(1);
  });

  it("@req ACCT-STREAM-08[parrot] the user's pause gives the place back at once; play takes one again while one is free", async () => {
    ctl.startReplies.push(started("s1"), started("s2"));
    await play();
    await emit(PLAYING);

    log("phase.pause");
    await musicUserPause.pause();
    await emit(PAUSED);
    log("phase.paused", { player: ctl.player, calls: streamCalls() });
    expect(ctl.player).toEqual(["setQueue tr-1,tr-2", "pause"]);
    expect(streamCalls().at(-1)).toMatchObject({ method: "DELETE", path: expect.stringContaining("/playback/streams/s1") });
    expect(streamSlots.holding).toBe(false);

    log("phase.play");
    expect(await musicUserPause.play()).toBe("play");
    log("phase.played", { player: ctl.player, calls: streamCalls() });
    expect(ctl.player.at(-1)).toBe("play");
    expect(streamCalls().at(-1)).toMatchObject({ method: "POST", body: { app: "parrot", kind: "play", takeover: false } });
    expect(streamSlots.holding).toBe(true);
  });

  it("@req ACCT-STREAM-08[parrot] play after a pause at the limit asks with every device; Cancel stays paused, picking one plays here", async () => {
    ctl.startReplies.push(started("s1"), atLimit(...THREE), atLimit(...THREE), started("s2"));
    await play();
    await emit(PLAYING);
    await musicUserPause.pause();
    await emit(PAUSED);

    log("phase.play-at-limit");
    const first = musicUserPause.play();
    expect((await nextQuestion())?.playingOn.map((device) => device.deviceName)).toEqual(["Pixel de Léa", "Mac de Chris", "Salon"]);
    streamSlots.answer("cancel");
    expect(await first).toBe("cancel");
    log("phase.cancelled", { player: ctl.player, gate: streamSlots.getState() });
    expect(ctl.player.at(-1)).toBe("pause");
    expect(streamSlots.holding).toBe(false);

    log("phase.play-again");
    const second = musicUserPause.play();
    expect((await nextQuestion())?.playingOn).toHaveLength(3);
    streamSlots.answer({ stop: "other-2" });
    expect(await second).toBe("play");
    log("phase.played", { player: ctl.player, calls: streamCalls() });
    expect(ctl.player.at(-1)).toBe("play");
    expect(streamCalls().at(-1)).toMatchObject({ method: "POST", body: { takeover: true, takeoverStreamId: "other-2" } });
  });

  it("@req ACCT-STREAM-08[parrot] a pause on the lock screen gives the place back; a play there at the limit pauses again and asks", async () => {
    ctl.startReplies.push(started("s1"), atLimit(...THREE));
    await play();
    await emit(PLAYING);

    log("phase.lock-screen-pause");
    await emit(PAUSED);
    await vi.waitFor(() => expect(streamSlots.holding).toBe(false));
    log("phase.lock-screen-paused", { calls: streamCalls() });
    expect(streamCalls().at(-1)).toMatchObject({ method: "DELETE", path: expect.stringContaining("/playback/streams/s1") });

    log("phase.lock-screen-play");
    await emit(PLAYING);
    const question = await nextQuestion();
    log("phase.lock-screen-asked", { player: ctl.player, question });
    expect(ctl.player.at(-1)).toBe("pause");
    expect(question?.playingOn).toHaveLength(3);
    streamSlots.answer("cancel");
    await settle();
    log("phase.lock-screen-cancelled", { player: ctl.player });
    expect(ctl.player.at(-1)).toBe("pause");
    expect(streamSlots.holding).toBe(false);
  });

  it("@req ACCT-STREAM-08[parrot] kept songs pause and play without touching the place", async () => {
    ctl.kept = new Set(["tr-1", "tr-2"]);
    await play();
    await musicUserPause.pause();
    expect(await musicUserPause.play()).toBe("play");
    log("phase.kept-toggle", { player: ctl.player, calls: streamCalls() });
    expect(ctl.player).toEqual(["setQueue tr-1,tr-2", "pause", "play"]);
    expect(streamCalls()).toEqual([]);
  });
});

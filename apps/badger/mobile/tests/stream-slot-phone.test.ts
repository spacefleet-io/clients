/**
 * @test-id STREAM-SLOT-PHONE-001
 * @level integration
 *
 * The account's stream limit on Badger's phone player (ACCT-STREAM-01..04, -08). Mounts the real `usePlayerSession` with
 * the real app gate (`src/lib/playback/streamSlot.ts`, `@space/stream-slots`) over a fake API answering
 * `POST /playback/streams`, heartbeats and `DELETE`; the question is read from the gate state the app's modal
 * (`MobileStreamSlotPrompt`) renders, and answered the way its buttons do (`streamSlots.answer`):
 *  - a streamed file asks for a place before the proxy starts, and plays when one is free;
 *  - at the limit the gate asks with every device playing (oldest first, the oldest preselected); picking another
 *    one stops that one, Cancel closes the player with nothing started and nothing taken over;
 *  - another device taking the place over closes the player and leaves "Playing on {device} now" to show;
 *  - a download played from disk never asks;
 *  - casting takes the place as kind `cast`, handed over from the player without a question; closing frees it;
 *  - the user's pause (`streamUserPause`, what the controls, the remote and the OS media controls call) gives the
 *    place back at once, play asks again first; at the limit Cancel leaves the video paused.
 */
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type ApiCall = { method: string; path: string; body: unknown; auth: string | null };
type Reply = { status: number; body?: unknown };

const ctl = vi.hoisted(() => ({
  paused: [] as boolean[],
  language: "en",
  downloaded: false,
  startProxyCalls: 0,
  calls: [] as ApiCall[],
  startReplies: [] as Reply[],
  heartbeatReplies: [] as Reply[],
}));

const details = {
  type: "movie",
  files: [{ id: "f1" }],
  formats: [{ id: "fm1", fileId: "f1", durationSeconds: 100, initKey: "media/placement-1/init", chunks: [] }],
  audioTracks: [],
  subtitleTracks: [],
  chapters: [],
  skipMarkers: [],
  episodes: [],
  progressPct: 0,
};

const libraryValue = {
  getMediaDetails: async () => details,
  getPlaybackChunks: async () => ({ formats: { fm1: [{ key: "media/placement-1/c0", sizeBytes: null, startSeconds: null }] }, audio: {} }),
  getPlayableTrackIds: async () => ["fm1"],
  getEpisodeResumeMap: async () => ({}),
  getTrackPrefs: async () => null,
  awaitDatasetReady: async () => undefined,
  datasetStatus: { core: true, metadata: true, playback: true },
};

vi.mock("react-native", () => ({}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: async () => null, setItem: async () => undefined, removeItem: async () => undefined },
}));
vi.mock("@space/mobile-mpv-playback", () => ({
  PlaybackBridge: {
    startProxy: async () => {
      ctl.startProxyCalls += 1;
      return "http://127.0.0.1:1/master.m3u8";
    },
    stopProxy: async () => true,
  },
}));
vi.mock("@space/mobile-shell/i18n", () => ({ translate: (key: string) => key, getCurrentLanguage: () => ctl.language }));
vi.mock("../src/store/auth", () => ({ useAuth: () => ({ token: "phone-token" }) }));
vi.mock("../src/store/library", () => ({ useLibraryActions: () => libraryValue, useLibraryStatus: () => libraryValue }));
vi.mock("../src/components/LoadingModalProvider", () => ({
  useLoadingModal: () => ({ showLoading: () => "modal", hideLoading: () => undefined }),
}));
vi.mock("../src/lib/onboarding", () => ({ getStoredLibraryKey: async () => "key" }));
vi.mock("../src/lib/playbackGateway", () => ({ resolveGatewayCandidates: async () => ["https://gw"] }));
vi.mock("../src/lib/downloads/offlinePlayback", () => ({
  resolveOfflinePlayback: async () => (ctl.downloaded ? { fileId: "f1" } : null),
  filterToDownloadedFormat: <T>(formats: T[]) => (ctl.downloaded ? formats : []),
}));
vi.mock("../src/lib/playback/ingestMetadata", () => ({
  buildIngestMetadata: () => ({ videos: [{ durationSeconds: 100 }], audios: [], subtitles: [], chapters: [] }),
}));
vi.mock("../src/lib/playback/nextEpisode", () => ({ selectMarkersForPlayback: () => [] }));
vi.mock("@space/shared/playableEpisodes", () => ({
  getNextPlayableEpisode: () => null,
  getPreviousPlayableEpisode: () => null,
}));

import { usePlayerSession, type PlayerSession } from "../src/screens/player/usePlayerSession";
import { acquireStream, streamSlots, streamUserPause } from "../src/lib/playback/streamSlot";
import { streamSlotPrompt, type PlayingOnDevice } from "@space/stream-slots";
import { setViewingScope } from "../src/lib/profiles/activeViewingScope";
import { MAIN_VIEWING_SCOPE, viewingScopeFor } from "@space/shared/profileViewing";

const TAG = "[stream-slot-phone]";
const log = (phase: string, data?: unknown) => console.info(`${TAG} ${phase}${data === undefined ? "" : ` ${JSON.stringify(data)}`}`);

const PROFILE_ID = "6f1c2a7e-0b4d-4e7a-9a51-3c2d1e0f9a11";

const started = (streamId: string): Reply => ({
  status: 201,
  body: { streamId, profileId: PROFILE_ID, heartbeatIntervalSeconds: 20, expiresInSeconds: 60 },
});
const PLAYING_ON: PlayingOnDevice[] = [
  { streamId: "oldest", deviceName: "TV du salon", deviceType: "tv", startedAt: "2026-11-11T01:00:00Z" },
  { streamId: "middle", deviceName: "Mac de Chris", deviceType: "desktop", startedAt: "2026-11-11T02:00:00Z" },
  { streamId: "newest", deviceName: null, deviceType: "mobile", startedAt: "2026-11-11T03:00:00Z" },
];
const atLimit = (playingOn: PlayingOnDevice[] = PLAYING_ON): Reply => ({
  status: 409,
  body: { error: "stream_limit", limit: playingOn.length, playingOn },
});
const asking = () => {
  const state = streamSlots.getState();
  return state.kind === "asking" ? state : null;
};

const json = (reply: Reply) =>
  new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
    status: reply.status,
    headers: { "content-type": "application/json" },
  });

let latest: PlayerSession | null = null;
const Harness = () => {
  latest = usePlayerSession("media-1", null);
  return null;
};
let renderer: ReactTestRenderer | null = null;

const settle = async (rounds = 15) => {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
};

const mount = async () => {
  await act(async () => {
    renderer = create(React.createElement(Harness));
  });
  await settle();
};

const streamCalls = () => ctl.calls.filter((call) => call.path.includes("/playback/streams"));

beforeEach(() => {
  ctl.paused = [];
  ctl.language = "en";
  ctl.downloaded = false;
  ctl.startProxyCalls = 0;
  ctl.calls = [];
  ctl.startReplies = [];
  ctl.heartbeatReplies = [];
  latest = null;
  setViewingScope(viewingScopeFor({ id: PROFILE_ID, isMain: true }));
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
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
    else reply = { status: 200, body: { traffic: { state: "normal" } } };
    log("api", { ...call, status: reply.status });
    return json(reply);
  });
});

afterEach(async () => {
  await act(async () => {
    renderer?.unmount();
  });
  renderer = null;
  await streamSlots.release();
  streamSlots.dismiss();
  vi.useRealTimers();
  vi.restoreAllMocks();
  setViewingScope(MAIN_VIEWING_SCOPE);
});

describe("Badger phone player obeys the account's stream limit", () => {
  it("@req ACCT-STREAM-01[badger-mobile] a streamed file asks for a place for the active profile before the proxy starts", async () => {
    ctl.startReplies.push(started("s1"));
    log("phase.mount");
    await mount();
    log("phase.loaded", { phase: latest?.phase, closeReason: latest?.closeReason, calls: streamCalls(), proxies: ctl.startProxyCalls });
    expect(streamCalls()[0]).toMatchObject({
      method: "POST",
      body: { app: "badger", profileId: PROFILE_ID, kind: "play", takeover: false },
      auth: "Bearer phone-token",
    });
    expect(latest?.phase).toBe("ready");
    expect(ctl.startProxyCalls).toBe(1);
    expect(streamSlots.getState()).toEqual({ kind: "playing" });

    log("phase.close");
    await act(async () => {
      renderer?.unmount();
    });
    renderer = null;
    await settle(5);
    log("phase.closed", { calls: streamCalls() });
    // ACCT-STREAM-04: closing the player frees the place.
    expect(streamCalls().at(-1)).toMatchObject({ method: "DELETE", path: expect.stringContaining("/playback/streams/s1") });
  });

  it("@req ACCT-STREAM-02[badger-mobile] at the limit the gate asks with every device playing, the oldest preselected; picking another stops that one", async () => {
    ctl.language = "fr";
    ctl.startReplies.push(atLimit(), started("s2"));
    await mount();
    const question = asking();
    const prompt = question ? streamSlotPrompt(ctl.language, question.playingOn, { timeZone: "UTC" }) : null;
    log("phase.asked", { state: streamSlots.getState(), prompt, proxies: ctl.startProxyCalls });
    expect(ctl.startProxyCalls).toBe(0);
    expect(question?.playingOn.map((device) => device.streamId)).toEqual(["oldest", "middle", "newest"]);
    expect(prompt?.rows.map((row) => row.label)).toEqual(["TV du salon", "Mac de Chris", expect.any(String)]);
    expect(prompt?.defaultStreamId).toBe("oldest");
    expect([prompt?.confirm, prompt?.cancel]).toEqual(["Arrêter et lire ici", "Annuler"]);

    log("phase.stop-middle");
    await act(async () => {
      streamSlots.answer({ stop: "middle" });
    });
    await settle();
    log("phase.played", { phase: latest?.phase, calls: streamCalls() });
    expect(streamCalls()).toMatchObject([{ body: { takeover: false } }, { body: { takeover: true, takeoverStreamId: "middle" } }]);
    expect(latest?.phase).toBe("ready");
    expect(latest?.closeReason).toBeNull();
    expect(ctl.startProxyCalls).toBe(1);
  });

  it("@req ACCT-STREAM-02[badger-mobile] Cancel closes the player: no proxy, no takeover, no error", async () => {
    ctl.startReplies.push(atLimit());
    await mount();
    log("phase.asked", { state: streamSlots.getState() });
    expect(asking()?.playingOn).toHaveLength(3);
    await act(async () => {
      streamSlots.answer("cancel");
    });
    await settle();
    log("phase.cancelled", { phase: latest?.phase, error: latest?.error, closeReason: latest?.closeReason, calls: streamCalls() });
    expect(latest?.closeReason).toBe("cancelled");
    expect(latest?.error).toBeNull();
    expect(ctl.startProxyCalls).toBe(0);
    expect(streamCalls()).toHaveLength(1);
  });

  it("@req ACCT-STREAM-02[badger-mobile] @req ACCT-STREAM-04[badger-mobile] heartbeats every 20 s; taken over by another device, the player closes and says where it plays now", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    ctl.startReplies.push(started("s1"));
    await mount();
    expect(latest?.phase).toBe("ready");

    log("phase.heartbeat-alive");
    await act(async () => {
      vi.advanceTimersByTime(20_000);
    });
    await settle(5);
    expect(streamCalls().filter((call) => call.path.endsWith("/s1/heartbeat"))).toHaveLength(1);
    expect(latest?.closeReason).toBeNull();

    log("phase.heartbeat-taken-over");
    ctl.heartbeatReplies.push({ status: 409, body: { error: "stream_taken_over", byDeviceName: "Pixel de Chris", byDeviceType: "mobile" } });
    await act(async () => {
      vi.advanceTimersByTime(20_000);
    });
    await settle(5);
    log("phase.taken-over", { closeReason: latest?.closeReason, gate: streamSlots.getState() });
    expect(latest?.closeReason).toBe("takenOver");
    // The modal shows "Playing on Pixel de Chris now" from this state until Close (`dismiss`).
    expect(streamSlots.getState()).toEqual({ kind: "takenOver", device: { deviceName: "Pixel de Chris", deviceType: "mobile" } });
    expect(streamSlots.holding).toBe(false);
  });

  it("@req ACCT-STREAM-03[badger-mobile] a download played from disk never asks", async () => {
    ctl.downloaded = true;
    await mount();
    log("phase.offline", { phase: latest?.phase, offline: latest?.offline, calls: streamCalls() });
    expect(latest?.phase).toBe("ready");
    expect(latest?.offline).toBe(true);
    expect(streamCalls()).toEqual([]);
  });

  it("@req ACCT-STREAM-03[badger-mobile] casting from the phone takes the player's place as kind cast, without a question; stopping the cast frees it", async () => {
    ctl.startReplies.push(started("play-1"), started("cast-1"));
    await mount();
    log("phase.casting");
    // What useCastPlayback does once the cast source is known (the player screen is replaced by the cast screen).
    expect(await acquireStream({ token: "phone-token", kind: "cast", owner: "cast", offline: false })).toBe("play");
    await act(async () => {
      renderer?.unmount();
    });
    renderer = null;
    await settle(5);
    log("phase.player-closed", { calls: streamCalls() });
    expect(streamCalls().map((call) => `${call.method} ${call.path.replace(/^.*\/playback\/streams/u, "")}`)).toEqual([
      "POST ",
      "DELETE /play-1",
      "POST ",
    ]);
    expect(streamCalls()[2]).toMatchObject({ body: { app: "badger", profileId: PROFILE_ID, kind: "cast", takeover: false } });
    expect(streamSlots.getState()).toEqual({ kind: "playing" });
    expect(streamSlots.holding).toBe(true);

    log("phase.cast-stopped");
    await streamSlots.release("cast");
    expect(streamCalls().at(-1)).toMatchObject({ method: "DELETE", path: expect.stringContaining("/cast-1") });
    // A cast of a download never asks either.
    expect(await acquireStream({ token: "phone-token", kind: "cast", owner: "cast", offline: true })).toBe("play");
    expect(streamCalls()).toHaveLength(4);
  });

  /** What the player screen builds: mpv's pause recorded, the download flag read from the session. */
  const userPauseForPlayer = () =>
    streamUserPause(
      "player",
      async (paused) => {
        ctl.paused.push(paused);
      },
      () => latest?.offline !== true,
    );

  it("@req ACCT-STREAM-08[badger-mobile] the user's pause gives the place back at once; play takes one again without a question while one is free", async () => {
    ctl.startReplies.push(started("s1"), started("s2"));
    await mount();
    const control = userPauseForPlayer();
    log("phase.pause");
    await act(async () => {
      await control.pause();
    });
    log("phase.paused", { paused: ctl.paused, gate: streamSlots.getState(), holding: streamSlots.holding, calls: streamCalls() });
    expect(ctl.paused).toEqual([true]);
    expect(streamCalls().at(-1)).toMatchObject({ method: "DELETE", path: expect.stringContaining("/playback/streams/s1") });
    expect(streamSlots.holding).toBe(false);

    log("phase.play");
    let answer: string | null = null;
    await act(async () => {
      answer = await control.play();
    });
    log("phase.played", { answer, paused: ctl.paused, calls: streamCalls() });
    expect(answer).toBe("play");
    expect(ctl.paused).toEqual([true, false]);
    expect(streamCalls().at(-1)).toMatchObject({ method: "POST", body: { kind: "play", takeover: false } });
    expect(streamSlots.holding).toBe(true);
  });

  it("@req ACCT-STREAM-08[badger-mobile] play after a pause at the limit asks with every device; Cancel stays paused, the next play asks again", async () => {
    ctl.startReplies.push(started("s1"), atLimit(), atLimit(), started("s2"));
    await mount();
    const control = userPauseForPlayer();
    await act(async () => {
      await control.pause();
    });

    log("phase.play-at-limit");
    let first: Promise<string> | null = null;
    await act(async () => {
      first = control.play();
    });
    await settle(5);
    log("phase.asked", { gate: streamSlots.getState(), paused: ctl.paused });
    expect(asking()?.playingOn.map((device) => device.streamId)).toEqual(["oldest", "middle", "newest"]);
    expect(ctl.paused).toEqual([true]);
    await act(async () => {
      streamSlots.answer("cancel");
    });
    expect(await first).toBe("cancel");
    log("phase.cancelled", { paused: ctl.paused, gate: streamSlots.getState(), calls: streamCalls() });
    expect(ctl.paused).toEqual([true]);
    expect(streamCalls()).not.toContainEqual(expect.objectContaining({ method: "POST", body: expect.objectContaining({ takeover: true }) }));

    log("phase.play-again");
    let second: Promise<string> | null = null;
    await act(async () => {
      second = control.play();
    });
    await settle(5);
    expect(asking()?.playingOn).toHaveLength(3);
    await act(async () => {
      streamSlots.answer("playHere");
    });
    expect(await second).toBe("play");
    log("phase.played", { paused: ctl.paused, calls: streamCalls() });
    expect(ctl.paused).toEqual([true, false]);
    expect(streamCalls().at(-1)).toMatchObject({ method: "POST", body: { kind: "play", takeover: true, takeoverStreamId: "oldest" } });
  });

  it("@req ACCT-STREAM-08[badger-mobile] a download played from disk pauses and plays without touching the place", async () => {
    ctl.downloaded = true;
    await mount();
    const control = userPauseForPlayer();
    await act(async () => {
      await control.pause();
      await control.play();
    });
    log("phase.offline-toggle", { paused: ctl.paused, calls: streamCalls() });
    expect(ctl.paused).toEqual([true, false]);
    expect(streamCalls()).toEqual([]);
  });
});

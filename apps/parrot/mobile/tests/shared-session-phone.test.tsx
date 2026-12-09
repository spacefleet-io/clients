/**
 * @test-id PARROT-MOBILE-SHARED-SESSION-001
 * @level unit
 * @req PAR-HOME-02[parrot]
 * @req PAR-HOME-01[parrot]
 * @bugfix
 * @regression-proof
 * @why Chris, 2026-12-04: "If i was listening to some songs on my computer then pause and open my phone I want the
 *   resume button to pickup what was on my computer. Resume isn't device specific." The phone's "Jump back in" took
 *   only the queue saved on the phone. Now the library carries the profile's last session from any device: the phone
 *   resumes it when it was saved after its own, and publishes its own once the music has been paused 3 s or the app
 *   goes to the background. HistoryProvider is rendered with react-test-renderer against mocked native modules.
 */
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ListeningHistory, SavedQueue } from "@space/parrot-core";

const TAG = "[PARROT-MOBILE-SHARED-SESSION-001]";

const state = vi.hoisted(() => ({
  appState: [] as ((status: string) => void)[],
  onState: [] as ((s: Record<string, unknown>) => void)[],
  phoneSaved: null as unknown,
  librarySession: null as unknown,
  phoneHistory: null as ListeningHistory | null,
  libraryHistory: null as ListeningHistory | null,
  published: [] as { scope: unknown; saved: SavedQueue | null; history: ListeningHistory | null }[],
}));

vi.mock("react-native", () => ({
  AppState: {
    addEventListener: (_: string, listener: (status: string) => void) => {
      state.appState.push(listener);
      return { remove: () => state.appState.splice(state.appState.indexOf(listener), 1) };
    },
  },
}));
vi.mock("@space/mobile-shell/logger", () => ({
  scopeLogger: (scope: string) => ({
    info: (event: string, detail: unknown) => console.info(TAG, scope, event, JSON.stringify(detail)),
    warn: (event: string, detail: unknown) => console.warn(TAG, scope, event, JSON.stringify(detail)),
  }),
}));
vi.mock("@space/mobile-audio-playback", () => ({
  AudioPlayback: {
    onState: (listener: (s: Record<string, unknown>) => void) => {
      state.onState.push(listener);
      return { remove: () => state.onState.splice(state.onState.indexOf(listener), 1) };
    },
    getState: async () => ({ mediaId: null, playing: false, positionMs: 0 }),
    getQueue: async () => ({ ids: ["p1", "p2", "p3"], order: [0, 1, 2], index: 1 }),
  },
}));
vi.mock("../src/lib/history", () => ({
  loadHistory: async () => state.phoneHistory ?? { version: 1, albums: [], artistPlays: {} },
  loadSavedQueue: async () => state.phoneSaved,
  saveHistory: async () => undefined,
  saveSavedQueue: async () => undefined,
  historyStep: (history: unknown) => history,
}));
vi.mock("../src/lib/library", () => ({
  readLastSession: async () => state.librarySession,
  readListeningHistory: async () => state.libraryHistory,
  saveHome: async (scope: unknown, home: { session: SavedQueue | null; history: ListeningHistory | null }) => {
    state.published.push({ scope, saved: home.session, history: home.history });
    return 4;
  },
}));
vi.mock("../src/lib/nowPlaying", () => ({ nowPlayingTitles: () => null }));
vi.mock("../src/state/session", () => ({ useSession: () => ({ library: { status: "ready", version: 3 } }) }));

import { HistoryProvider, useListeningHistory, useSavedQueue } from "../src/state/history";

const computer: SavedQueue = {
  version: 1,
  songs: ["c1", "c2", "c3"],
  queued: [],
  position: 1,
  shuffle: true,
  repeat: "all",
  positionMs: 78_000,
  savedAt: 5_000,
};
const phoneOlder: SavedQueue = { ...computer, songs: ["p1", "p2"], position: 0, shuffle: false, repeat: "off", positionMs: 12_000, savedAt: 1_000 };

let seen: SavedQueue | null = null;
let seenHistory: ListeningHistory | null = null;
const Probe = () => {
  seen = useSavedQueue();
  seenHistory = useListeningHistory();
  return null;
};
const settle = async () => {
  for (let i = 0; i < 5; i += 1) await act(async () => await Promise.resolve());
};
const mount = async (): Promise<ReactTestRenderer> => {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(
      <HistoryProvider owner={{ userId: "u1", profileId: "main", isMain: true }}>
        <Probe />
      </HistoryProvider>,
    );
  });
  await settle();
  return renderer;
};
const player = (playing: boolean, positionMs: number) => ({ mediaId: "p2", playing, positionMs, count: 3, index: 1, nextKey: "p3", shuffle: false, repeat: "off" });

describe("PAR-HOME-02: the last session follows the profile across devices", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    vi.setSystemTime(10_000);
    Object.assign(state, { appState: [], onState: [], phoneSaved: phoneOlder, librarySession: computer, phoneHistory: null, libraryHistory: null, published: [] });
    seen = null;
    seenHistory = null;
  });
  afterEach(() => vi.useRealTimers());

  it("the computer paused later: the phone's Resume takes its song, place, queue, shuffle and repeat", async () => {
    const renderer = await mount();
    console.info(TAG, "seen", JSON.stringify(seen));
    expect(seen).toEqual(computer);
    expect(seen?.songs[seen.position]).toBe("c2");
    expect(state.published).toEqual([]);
    act(() => renderer.unmount());
  });

  it("the phone's own newer session stays and nothing older replaces it", async () => {
    state.phoneSaved = { ...phoneOlder, savedAt: 9_000 };
    const renderer = await mount();
    expect(seen?.songs).toEqual(["p1", "p2"]);
    act(() => renderer.unmount());
  });

  it("a pause of 3 s publishes the phone's session; going to the background publishes at once", async () => {
    const renderer = await mount();
    await act(async () => state.onState.forEach((listener) => listener(player(true, 4_000))));
    await settle();
    await act(async () => state.onState.forEach((listener) => listener(player(false, 6_000))));
    await settle();
    expect(state.published).toEqual([]);
    await act(async () => void vi.advanceTimersByTime(3_000));
    await settle();
    console.info(TAG, "published after pause", JSON.stringify(state.published));
    expect(state.published).toHaveLength(1);
    expect(state.published[0]?.scope).toEqual({ profileId: "main", prefix: "" });
    expect(state.published[0]?.saved?.songs).toEqual(["p1", "p2", "p3"]);
    expect(state.published[0]?.saved?.position).toBe(1);
    expect(state.published[0]?.saved?.positionMs).toBe(6_000);

    vi.setSystemTime(20_000);
    await act(async () => state.onState.forEach((listener) => listener(player(true, 7_000))));
    await settle();
    await act(async () => state.appState.forEach((listener) => listener("background")));
    await settle();
    console.info(TAG, "published after background", JSON.stringify(state.published.map((p) => p.saved?.positionMs)));
    expect(state.published).toHaveLength(2);
    expect(state.published[1]?.saved?.positionMs).toBe(7_000);
    act(() => renderer.unmount());
    expect(state.appState).toHaveLength(0);
  });
});

// Chris 2026-12-08: "the content of the sections should be account wide, not client specific."
// @bugfix @regression-proof
describe("PAR-HOME-02: Home's plays are the account's, not the phone's", () => {
  const played = (albumId: string, trackId: string, playedAt: number, artistPlays: Record<string, number>): ListeningHistory => ({
    version: 1,
    albums: [{ albumId, trackId, positionMs: 30_000, playedAt }],
    artistPlays,
  });
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    vi.setSystemTime(10_000);
    Object.assign(state, {
      appState: [],
      onState: [],
      phoneSaved: null,
      librarySession: null,
      phoneHistory: played("al-phone", "p1", 4_000, { "ar-phone": 1 }),
      libraryHistory: played("al-computer", "c1", 7_000, { "ar-computer": 5 }),
      published: [],
    });
    seenHistory = null;
  });
  afterEach(() => vi.useRealTimers());

  it("Home shows what the computer played next to the phone's own plays, latest first", async () => {
    const renderer = await mount();
    console.info(TAG, "history", JSON.stringify(seenHistory));
    expect(seenHistory?.albums.map((album) => album.albumId)).toEqual(["al-computer", "al-phone"]);
    expect(seenHistory?.artistPlays).toEqual({ "ar-computer": 5, "ar-phone": 1 });
    act(() => renderer.unmount());
  });

  it("going to the background publishes the phone's own plays to the library", async () => {
    const renderer = await mount();
    await act(async () => state.appState.forEach((listener) => listener("background")));
    await settle();
    console.info(TAG, "published", JSON.stringify(state.published.map((p) => p.history?.albums.map((album) => album.albumId) ?? null)));
    expect(state.published.map((p) => p.history?.albums.map((album) => album.albumId))).toEqual([["al-phone"]]);
    act(() => renderer.unmount());
  });
});

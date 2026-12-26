/**
 * @test-id MOBILE-LIBRARY-SHOW-CHECKS-RUNNER-001
 * @level unit
 *
 * When the phone and the TV look for new episodes (LIB-SHOW-01): a minute after the library opened, only while the app
 * is in front and nothing plays, in the account's language, with tickets to spare, and never after the library closed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppState } from "react-native";
import { parseSharedShowChecks, SHOW_CHECKS_SETTING_KEY } from "@space/metadata-client";
import type { MediaRow } from "@space/shared/libraryTypes";
import { startLibraryShowChecks } from "../src/lib/libraryShowChecks";
import { notePlaybackOpen } from "../src/lib/playback/openPlayback";

const TAG = "[library-show-checks-runner]";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const catalog = vi.hoisted(() => ({
  lookups: [] as Array<{ id: number; language: string }>,
  tickets: 500,
  listeners: new Set<() => void>(),
  gate: null as Promise<void> | null,
}));

vi.mock("../src/lib/metadata/runtime", () => ({
  metadataClient: {
    details: async (_type: string, id: number, language: string) => {
      catalog.lookups.push({ id, language });
      await catalog.gate;
      return { item: { type: "tv", id, seasons: [], episodes: [], totalEpisodes: 0, status: "Returning Series", nextEpisodeAirDate: null } };
    },
  },
  ticketsHeld: async () => catalog.tickets,
  onTicketsArrived: (listener: () => void) => {
    catalog.listeners.add(listener);
    return () => catalog.listeners.delete(listener);
  },
}));
vi.mock("../src/lib/artworkCopy", () => ({ ARTWORK_COPY_TICKET_FLOOR: 100 }));

const library = () => {
  const settings = new Map<string, string>();
  const merged: string[] = [];
  const db = {
    listMedia: async () => [{ id: "show-1", type: "tv", catalogId: 7 }] as MediaRow[],
    refreshShowEpisodes: async (mediaId: string) => {
      merged.push(mediaId);
      return { changed: true, addedSeasons: 0, updatedSeasons: 0, addedEpisodes: 1, updatedEpisodes: 0, notListed: [] };
    },
    catchUp: async () => true,
    readSetting: async (key: string) => settings.get(key) ?? null,
    writeSetting: async (key: string, value: string) => void settings.set(key, value),
  };
  return { db, settings, merged };
};

const start = () => {
  const lib = library();
  const onChanged = vi.fn();
  const checks = startLibraryShowChecks({ db: lib.db, accountLanguage: () => "fr", onChanged });
  running.push(checks);
  const after = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
    console.info(TAG, "after", ms, JSON.stringify({ lookups: catalog.lookups, merged: lib.merged, settings: [...lib.settings] }));
  };
  return { ...lib, checks, onChanged, after };
};
const running: Array<{ stop: () => void }> = [];

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-26T12:00:00.000Z") });
  catalog.lookups.length = 0;
  catalog.tickets = 500;
  catalog.gate = null;
  AppState.currentState = "active";
});
afterEach(() => {
  for (const checks of running.splice(0)) checks.stop();
  expect(catalog.listeners.size, "a closed library listens to nothing").toBe(0);
  vi.useRealTimers();
});

// @req LIB-SHOW-01[badger-mobile,badger-tv]
describe("the phone's and the TV's check for new episodes (LIB-SHOW-01)", () => {
  it("waits a minute, asks in the account's language, and leaves the record for the other devices", async () => {
    const one = start();
    await one.after(MINUTE - 1);
    expect(catalog.lookups, "opening the app is not slowed down").toEqual([]);
    await one.after(1);
    expect(catalog.lookups).toEqual([{ id: 7, language: "fr" }]);
    expect(one.merged).toEqual(["show-1"]);
    expect(one.onChanged).toHaveBeenCalledTimes(1);
    const shared = parseSharedShowChecks(one.settings.get(SHOW_CHECKS_SETTING_KEY) ?? null, Date.now());
    expect(Object.keys(shared)).toEqual(["show-1"]);
  });

  it("holds off in the background and while something plays, then checks", async () => {
    AppState.currentState = "background";
    const one = start();
    await one.after(MINUTE);
    expect(catalog.lookups).toEqual([]);
    AppState.currentState = "active";
    const closePlayer = notePlaybackOpen();
    await one.after(HOUR);
    expect(catalog.lookups).toEqual([]);
    closePlayer();
    await one.after(HOUR);
    expect(catalog.lookups).toHaveLength(1);
  });

  it("keeps the last tickets for the user's own browsing and goes on when a batch lands", async () => {
    catalog.tickets = 100;
    const one = start();
    await one.after(MINUTE);
    expect(catalog.lookups).toEqual([]);
    catalog.tickets = 101;
    for (const listener of catalog.listeners) listener();
    await one.after(1);
    expect(catalog.lookups).toHaveLength(1);
  });

  it("writes nothing when the library closes during a lookup", async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    catalog.gate = promise;
    const one = start();
    await one.after(MINUTE);
    expect(catalog.lookups).toHaveLength(1);
    one.checks.stop();
    resolve();
    await one.checks.idle();
    await one.after(2 * HOUR);
    expect(one.merged).toEqual([]);
    expect([...one.settings]).toEqual([]);
    expect(catalog.lookups).toHaveLength(1);
  });
});

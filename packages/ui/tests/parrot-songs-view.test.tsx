// @vitest-environment jsdom
/**
 * @test-id UI-PARROT-SONGS-VIEW-001
 * @level component
 * @req PAR-PERF-01[parrot]
 * @why Chris (2026-12-01) wants a 100,000-song library never to freeze when it is sorted or filtered: the desktop
 *   app sorts and filters the Songs list on a worker. The list always covers the WHOLE library: while a newer answer
 *   is on its way the last full one stays shown, never a list sorted only in part, and an older answer never replaces
 *   a newer one. Small libraries, a missing worker and a failed one keep working the lists out at once.
 * @covers packages/ui/src/parrot/songs-view.ts packages/ui/src/parrot/library-toolbar.tsx
 */
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  createParrotSongsView,
  parrotSongsWorker,
  shownParrotSongs,
  type ParrotLibrarySongFacts,
  type ParrotLibraryTabPrefs,
  type ParrotSongMatchContext,
  type ParrotSongsQuery,
  type ParrotSongsView,
  type ParrotSongsWorkerPort,
  type ParrotSongsWorkerReply,
} from "@space/parrot-core";
import { useParrotSongsQueries } from "../src/parrot/songs-view";

const T = "[UI-PARROT-SONGS-VIEW-001]";

const ARTISTS = ["Émile", "zoé", "Ada", "ada", "Bob 10", "Bob 9", ""];
const songsOf = (size: number): ParrotLibrarySongFacts[] =>
  Array.from({ length: size }, (_, at) => ({
    id: `s-${at}`,
    albumId: `a-${at % 97}`,
    title: at % 13 === 0 ? `Track ${at % 31}` : `Song ${(at * 7919) % size}`,
    artistName: ARTISTS[at % ARTISTS.length]!,
    albumTitle: `Album ${at % 97}`,
    durationMs: at % 11 === 0 ? null : 60_000 + ((at * 37) % 300_000),
    year: at % 5 === 0 ? null : 1960 + (at % 60),
    bpm: at % 3 === 0 ? null : 70 + (at % 90),
  }));

const context: ParrotSongMatchContext = { likedSongIds: new Set(["s-3", "s-10", "s-200"]), genreIndex: null, songFields: [] };
const BY_TITLE: ParrotLibraryTabPrefs<"songs"> = { sort: "title", filters: {} };
const BY_ARTIST: ParrotLibraryTabPrefs<"songs"> = { sort: "artist", filters: {} };
const BPM_DESC: ParrotLibraryTabPrefs<"songs"> = { sort: "title", filters: { ranges: { bpm: { min: 90, max: 130 } } }, order: { field: "bpm", dir: "desc" } };
const ids = (songs: readonly ParrotLibrarySongFacts[] | undefined) => songs?.map((song) => song.id);

/** A worker in this window: messages are copied as a real worker's are; answers wait in `held` while `hold` is on. */
const inWindowWorker = ({ fail = false } = {}) => {
  const listeners: { message: Array<(event: { data: ParrotSongsWorkerReply }) => void>; error: Array<(event: unknown) => void> } = { message: [], error: [] };
  const state = { hold: false, held: [] as ParrotSongsWorkerReply[], runs: 0 };
  const answer = (reply: ParrotSongsWorkerReply) => listeners.message.forEach((listener) => listener({ data: structuredClone(reply) }));
  const handle = parrotSongsWorker((reply) => (state.hold ? state.held.push(reply) : setTimeout(() => answer(reply), 0)));
  const port: ParrotSongsWorkerPort = {
    postMessage: (message) => {
      const copy = structuredClone(message);
      if (copy.type === "run") state.runs += 1;
      if (fail && copy.type === "run") return void setTimeout(() => listeners.error.forEach((listener) => listener({ message: "boom" })), 0);
      queueMicrotask(() => handle(copy));
    },
    addEventListener: (type: "message" | "error", listener: never) => void listeners[type].push(listener),
    terminate: () => undefined,
  };
  const release = () => state.held.splice(0).forEach(answer);
  return { view: createParrotSongsView(port), state, release };
};

const shownQuery = (prefs: ParrotLibraryTabPrefs<"songs">): ParrotSongsQuery[] => [{ kind: "shown", prefs }];

function useRun(view: ParrotSongsView | null, songs: readonly ParrotLibrarySongFacts[], queries: ParrotSongsQuery[] | null) {
  return useParrotSongsQueries(view, "test", songs, context, queries);
}

afterEach(cleanup);

describe("PAR-PERF-01: the Songs list on a worker", () => {
  it("works a small library or one with no worker out at once", () => {
    const small = songsOf(500);
    const big = songsOf(3_000);
    const { view } = inWindowWorker();
    const queries = shownQuery(BY_ARTIST);
    const onSmall = renderHook(() => useRun(view, small, queries));
    const noWorker = renderHook(() => useRun(null, big, queries));
    console.info(T, "at once", JSON.stringify({ small: onSmall.result.current.done?.lists[0]?.length, big: noWorker.result.current.done?.lists[0]?.length }));
    expect(onSmall.result.current.pending).toBe(false);
    expect(ids(onSmall.result.current.done?.lists[0])).toEqual(ids(shownParrotSongs(small, BY_ARTIST, context)));
    expect(noWorker.result.current.pending).toBe(false);
    expect(ids(noWorker.result.current.done?.lists[0])).toEqual(ids(shownParrotSongs(big, BY_ARTIST, context)));
    view.close();
  });

  it("keeps the last full list while a newer one is worked out, then shows the newer one", async () => {
    const songs = songsOf(5_000);
    const { view, state, release } = inWindowWorker();
    const { result, rerender } = renderHook(({ queries }) => useRun(view, songs, queries), { initialProps: { queries: shownQuery(BY_TITLE) } });
    expect(result.current.done).toBeNull();
    expect(result.current.pending).toBe(true);
    await waitFor(() => expect(result.current.pending).toBe(false));
    const byTitle = ids(shownParrotSongs(songs, BY_TITLE, context));
    expect(ids(result.current.done?.lists[0])).toEqual(byTitle);
    state.hold = true;
    rerender({ queries: shownQuery(BPM_DESC) });
    await waitFor(() => expect(state.held.length).toBe(1));
    console.info(T, "pending", JSON.stringify({ pending: result.current.pending, shown: result.current.done?.lists[0]?.length }));
    expect(result.current.pending).toBe(true);
    expect(ids(result.current.done?.lists[0])).toEqual(byTitle);
    act(release);
    await waitFor(() => expect(result.current.pending).toBe(false));
    const expected = shownParrotSongs(songs, BPM_DESC, context);
    console.info(T, "answered", JSON.stringify({ shown: result.current.done?.lists[0]?.length, expected: expected.length }));
    expect(ids(result.current.done?.lists[0])).toEqual(ids(expected));
    view.close();
  });

  it("never lets an older answer replace a newer one", async () => {
    const songs = songsOf(4_000);
    const { view, state } = inWindowWorker();
    const seen: Array<string[] | undefined> = [];
    const { result, rerender } = renderHook(
      ({ queries }) => {
        const run = useRun(view, songs, queries);
        seen.push(ids(run.done?.lists[0]));
        return run;
      },
      { initialProps: { queries: shownQuery(BY_TITLE) } }
    );
    rerender({ queries: shownQuery(BY_ARTIST) });
    rerender({ queries: shownQuery(BPM_DESC) });
    await waitFor(() => expect(result.current.pending).toBe(false));
    const last = ids(shownParrotSongs(songs, BPM_DESC, context));
    const firstLast = seen.findIndex((list) => list !== undefined && list.join() === last!.join());
    console.info(T, "stale", JSON.stringify({ runs: state.runs, renders: seen.length, firstLast }));
    expect(ids(result.current.done?.lists[0])).toEqual(last);
    expect(seen.slice(firstLast).every((list) => list?.join() === last!.join())).toBe(true);
    view.close();
  });

  it("works the lists out at once after the worker fails", async () => {
    const songs = songsOf(3_000);
    const { view } = inWindowWorker({ fail: true });
    const queries = shownQuery(BY_ARTIST);
    const { result } = renderHook(() => useRun(view, songs, queries));
    await waitFor(() => expect(result.current.done).not.toBeNull());
    console.info(T, "failed", JSON.stringify({ pending: result.current.pending, shown: result.current.done?.lists[0]?.length }));
    expect(result.current.pending).toBe(false);
    expect(ids(result.current.done?.lists[0])).toEqual(ids(shownParrotSongs(songs, BY_ARTIST, context)));
  });
});

/**
 * @test-id PARROT-CORE-SONGS-VIEW-001
 * @level unit
 * @req PAR-PERF-01[parrot]
 * @why The desktop app sorts and filters a big library's songs on a worker so the window never freezes. The worker
 *   must give exactly the lists the window would (every song of the library, never only those on screen), a big
 *   library must go over in slices small enough never to hold the window up, and a request typed over by a newer one
 *   must never land after it. A slip here shows a wrong or half-sorted list, or freezes the window anyway.
 * @covers packages/parrot-core/src/songsView.ts
 */
import { describe, expect, it } from "bun:test";
import {
  createParrotSongsView,
  parrotSmartPlaylistSongs,
  parrotSongsWorker,
  shownParrotSongs,
  type ParrotLibrarySongFacts,
  type ParrotLibraryTabPrefs,
  type ParrotSongMatchContext,
  type ParrotSongsQuery,
  type ParrotSongsWorkerPort,
  type ParrotSongsWorkerReply,
  type ParrotSongsWorkerRequest,
} from "../src/index";
import { SYNTHETIC_SONG_FIELDS, syntheticSongs } from "./fixtures/syntheticSongs";

const T = "[PARROT-CORE-SONGS-VIEW-001]";

/** A worker in the same process: every message is copied as a real worker's would be, and answered a task later. */
const fakeWorker = ({ failRuns = false } = {}) => {
  const sent: ParrotSongsWorkerRequest[] = [];
  const listeners: { message: Array<(event: { data: ParrotSongsWorkerReply }) => void>; error: Array<(event: unknown) => void> } = { message: [], error: [] };
  const handle = parrotSongsWorker((reply) => setTimeout(() => listeners.message.forEach((listener) => listener({ data: structuredClone(reply) })), 0));
  let terminated = false;
  const port: ParrotSongsWorkerPort = {
    postMessage: (message) => {
      sent.push(message);
      const copy = structuredClone(message);
      if (failRuns && copy.type === "run") {
        queueMicrotask(() => listeners.error.forEach((listener) => listener({ message: "boom" })));
        return;
      }
      queueMicrotask(() => handle(copy));
    },
    addEventListener: (type: "message" | "error", listener: never) => void listeners[type].push(listener),
    terminate: () => void (terminated = true),
  };
  return { port, sent, terminated: () => terminated };
};

/** Library rows carry more than the facts the lists read; the worker is sent only those. */
const libraryRows = (size: number, seed: number) => syntheticSongs(size, seed).map((song, at) => ({ ...song, fileId: `file-${at}`, artworkUrl: `art-${at}`, replayGain: { gain: -6 } }));

const context: ParrotSongMatchContext = { likedSongIds: new Set(["s-3", "s-10", "s-200", "s-999"]), genreIndex: null, songFields: SYNTHETIC_SONG_FIELDS };

const PREFS: ParrotLibraryTabPrefs<"songs">[] = [
  { sort: "title", filters: {} },
  { sort: "artist", filters: { liked: true } },
  { sort: "album", filters: { genre: "rock" } },
  { sort: "year", filters: { decade: 1990 } },
  { sort: "duration", filters: { ranges: { bpm: { min: 90, max: 130 } } } },
  { sort: "title", filters: {}, order: { field: "bpm", dir: "desc" } },
  { sort: "title", filters: { picks: { "f:style": ["lindy hop"] } }, order: { field: "f:note", dir: "asc" } },
  { sort: "title", filters: { yes: { "f:live": true } }, order: { field: "f:mixed", dir: "desc" } },
];

const ids = (list: readonly ParrotLibrarySongFacts[]) => list.map((song) => song.id);

describe("PARROT-CORE-SONGS-VIEW-001: the songs worker", () => {
  it("gives the very lists the window works out, over every song of the library", async () => {
    const songs = libraryRows(3_000, 11);
    const { port } = fakeWorker();
    const view = createParrotSongsView(port, { chunk: 700 });
    const queries: ParrotSongsQuery[] = [
      ...PREFS.map((prefs) => ({ kind: "shown" as const, prefs })),
      { kind: "smart", filters: { ranges: { bpm: { min: 100 } } } },
      { kind: "smart", filters: { genre: "jazz" }, sorted: { sort: "artist" } },
      { kind: "smart", filters: {}, sorted: { sort: "title", order: { field: "f:energy", dir: "asc" } } },
    ];
    const orders = await view.run("songs", songs, context, queries);
    expect(orders).not.toBeNull();
    queries.forEach((query, at) => {
      const expected = query.kind === "shown" ? shownParrotSongs(songs, query.prefs, context) : parrotSmartPlaylistSongs(songs, query.filters, context, query.sorted);
      const got = Array.from(orders![at]!, (position) => songs[position]!);
      console.info(T, "query", JSON.stringify({ query, kept: got.length, first: got[0]?.title ?? null }));
      expect(ids(got)).toEqual(ids(expected));
      expect(got).toEqual(expected);
    });
    expect(orders![0]!.length).toBe(songs.length);
    view.close();
  });

  it("sends a big library in slices of facts only, each its own task, once per library and context", async () => {
    const songs = libraryRows(2_300, 5);
    const { port, sent } = fakeWorker();
    const tasks: number[] = [];
    const view = createParrotSongsView(port, { chunk: 500, nextTask: (run) => void setTimeout(() => (tasks.push(sent.length), run()), 0) });
    await view.run("songs", songs, context, [{ kind: "shown", prefs: PREFS[0]! }]);
    await view.run("songs", songs, context, [{ kind: "shown", prefs: PREFS[1]! }]);
    const slices = sent.filter((message) => message.type === "songs");
    console.info(T, "messages", JSON.stringify(sent.map((message) => (message.type === "songs" ? `songs:${message.start}+${message.songs.length}` : message.type))), "tasks", JSON.stringify(tasks));
    expect(slices.map((message) => (message.type === "songs" ? [message.start, message.songs.length, message.total] : null))).toEqual([
      [0, 500, 2300],
      [500, 500, 2300],
      [1000, 500, 2300],
      [1500, 500, 2300],
      [2000, 300, 2300],
    ]);
    expect(tasks).toHaveLength(4);
    const first = slices[0]!.type === "songs" ? slices[0]!.songs[0]! : null;
    expect(Object.keys(first!).sort()).not.toContain("fileId");
    expect(Object.keys(first!)).not.toContain("artworkUrl");
    expect(sent.filter((message) => message.type === "context")).toHaveLength(1);
    expect(sent.filter((message) => message.type === "run")).toHaveLength(2);
    view.close();
  });

  it("keeps only the latest request of a lane: a replaced one resolves null and never lands after the newer", async () => {
    const songs = libraryRows(2_500, 7);
    const { port, sent } = fakeWorker();
    // The library goes over in three slices, so every request is made before any can be sent.
    const view = createParrotSongsView(port, { chunk: 1_000 });
    const settled: string[] = [];
    const typed = ["a", "ab", "abc", "abcd"].map((text, at) =>
      view.run("songs", songs, context, [{ kind: "shown", prefs: { sort: "title", filters: { ranges: { bpm: { min: 60 + at } } } } }]).then((orders) => {
        settled.push(`${text}:${orders ? "list" : "null"}`);
        return orders;
      })
    );
    const playlists = view.run("playlists", songs, context, [{ kind: "smart", filters: {} }]).then((orders) => (settled.push(`playlists:${orders ? "list" : "null"}`), orders));
    const results = await Promise.all([...typed, playlists]);
    console.info(T, "settled", JSON.stringify(settled), "runs", sent.filter((message) => message.type === "run").length);
    // Only the last typed request and the playlists run, once the library has arrived.
    expect(settled.slice(0, 3)).toEqual(["a:null", "ab:null", "abc:null"]);
    expect(results[3]).not.toBeNull();
    expect(Array.from(results[3]![0]!, (position) => songs[position]!.id)).toEqual(ids(shownParrotSongs(songs, { sort: "title", filters: { ranges: { bpm: { min: 63 } } } }, context)));
    expect(results[4]).not.toBeNull();
    expect(sent.filter((message) => message.type === "run")).toHaveLength(2);
    view.close();
  });

  it("drops a library replaced while it is still being sent, and answers on the new one", async () => {
    const old = libraryRows(3_000, 1);
    const fresh = libraryRows(2_200, 2);
    const { port, sent } = fakeWorker();
    const view = createParrotSongsView(port, { chunk: 1_000 });
    const before = view.run("songs", old, context, [{ kind: "shown", prefs: PREFS[0]! }]);
    const after = view.run("songs", fresh, context, [{ kind: "shown", prefs: PREFS[0]! }]);
    expect(await before).toBeNull();
    const orders = await after;
    const totals = sent.flatMap((message) => (message.type === "songs" ? [`${message.total}@${message.start}`] : []));
    console.info(T, "slices", JSON.stringify(totals));
    expect(totals).toEqual(["3000@0", "2200@0", "2200@1000", "2200@2000"]);
    expect(Array.from(orders![0]!, (position) => fresh[position]!.id)).toEqual(ids(shownParrotSongs(fresh, PREFS[0]!, context)));
    view.close();
  });

  it("rejects when the worker fails, then at once, so the window works the lists out itself", async () => {
    const songs = libraryRows(2_100, 3);
    const { port, terminated } = fakeWorker({ failRuns: true });
    const view = createParrotSongsView(port);
    const failed = await view.run("songs", songs, context, [{ kind: "shown", prefs: PREFS[0]! }]).catch((error: Error) => error.message);
    const again = await view.run("songs", songs, context, [{ kind: "shown", prefs: PREFS[0]! }]).catch((error: Error) => error.message);
    console.info(T, "failure", failed, again);
    expect(failed).toContain("boom");
    expect(again).toContain("boom");
    view.close();
    expect(terminated()).toBe(true);
  });

  it("goes over a 100,000-song library in many short window tasks, never one long one", async () => {
    const songs = libraryRows(100_000, 3);
    // The worker's side is left out here (its copy would share this test's heap): each slice is copied as a real
    // worker's message is, then dropped, and the window's time per task is what is measured.
    const { promise: ran, resolve } = Promise.withResolvers<void>();
    const counted = { songs: 0 };
    const port: ParrotSongsWorkerPort = {
      postMessage: (message) => {
        const copy = structuredClone(message);
        if (copy.type === "songs") counted.songs += copy.songs.length;
        if (copy.type === "run") resolve();
      },
      addEventListener: () => undefined,
      terminate: () => undefined,
    };
    const view = createParrotSongsView(port, {
      nextTask: (run) =>
        void setTimeout(() => {
          const started = performance.now();
          run();
          slices.push(performance.now() - started);
        }, 0),
    });
    const slices: number[] = [];
    // The earlier tests' libraries are collected first, not inside a measured task.
    Bun.gc(true);
    const started = performance.now();
    void view.run("songs", songs, context, [{ kind: "shown", prefs: PREFS[1]! }]);
    slices.push(performance.now() - started);
    await ran;
    const sorted = [...slices].sort((a, b) => a - b);
    const busyMs = slices.reduce((sum, ms) => sum + ms, 0);
    console.info(T, "100k send", JSON.stringify({ tasks: slices.length, worstMs: Math.round(sorted.at(-1)!), medianMs: Math.round(sorted[sorted.length >> 1]!), busyMs: Math.round(busyMs), totalMs: Math.round(performance.now() - started) }));
    expect(counted.songs).toBe(100_000);
    // Each task holds the window a few ms on a desktop (about 10 ms at worst under Node's V8, as in Electron). A loaded
    // shared CI runner is several times slower (median 40 ms, quick-checks run 62457), so the bound is on the shape,
    // not on milliseconds: the library goes over in many small tasks, never in one. Bun's collector may still stop one
    // task for a full collection of this test's heap, so the bound is on the 90th percentile.
    expect(slices.length).toBeGreaterThanOrEqual(50);
    expect(sorted[Math.floor(sorted.length * 0.9)]!).toBeLessThan(busyMs / 10);
    view.close();
  }, 60_000);
});

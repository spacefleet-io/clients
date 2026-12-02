/**
 * @test-id PARROT-CORE-LIBRARY-SLICES-001
 * @level unit
 * @why PAR-PERF-01 (Chris 2026-12-01): on the phone the Songs list is sorted and filtered on the screen's thread, so a
 *      100,000-song library is worked out in short slices with pauses between them, where a tap or a key is answered.
 *      The sliced list must be the very same list as the one worked out at once, over the whole library, for every
 *      sort, column order and filter; it must really pause; and a newer sort or filter must drop the older work. The
 *      Songs tab's filter choices are kept per song list (opening the tab again reads no song) and must be the same.
 * @covers packages/parrot-core/src/libraryView.ts
 * @req PAR-PERF-01[parrot]
 */
import { afterEach, describe, expect, it } from "bun:test";
import {
  PARROT_LIBRARY_SORTS,
  parrotLibraryDecadeOptions,
  parrotLibraryGenreOptions,
  parrotSongFieldBounds,
  parrotSongFieldValue,
  shownParrotSongs,
  shownParrotSongsInSlices,
  type ParrotLibraryFilters,
  type ParrotLibrarySongFacts,
  type ParrotLibraryTabPrefs,
  type ParrotSongFieldId,
  type ParrotSongMatchContext,
  type ParrotUserSongFieldId,
} from "../src/libraryView";
import { runInSlices, type SliceStats } from "@space/shared/slices";
import { buildParrotGenreIndex, buildParrotGenreLibrary, parrotGenreLibrarySlices } from "../src/genres";
import { SYNTHETIC_SONG_FIELDS, syntheticSongs } from "./fixtures/syntheticSongs";

const log = (label: string, payload: unknown) => console.info(`[PARROT-CORE-LIBRARY-SLICES] ${label}`, JSON.stringify(payload));

const songs = syntheticSongs(3_000, 11);
const genreIndex = buildParrotGenreIndex({
  version: "test",
  genres: [
    { name: "rock", otherNames: [], parents: [] },
    { name: "electronic", otherNames: [], parents: [] },
    { name: "ambient", otherNames: [], parents: ["electronic"] },
  ],
});
const context: ParrotSongMatchContext = { likedSongIds: new Set(songs.filter((_, index) => index % 4 === 0).map((song) => song.id)), genreIndex, songFields: SYNTHETIC_SONG_FIELDS };
const ids = (rows: readonly { id: string }[]) => rows.map((row) => row.id);
const FILTERS: ParrotLibraryFilters[] = [
  {},
  { decade: 1990 },
  { liked: true, genre: "Electronic", ranges: { year: { min: 1970, max: 2000 } }, picks: { "f:style": ["shag"] } },
];
const ORDERS: ParrotSongFieldId[] = ["year", "bpm", "f:energy", "f:style", "f:mixed", "f:note"];

const realSetTimeout = globalThis.setTimeout;
afterEach(() => {
  globalThis.setTimeout = realSetTimeout;
});

/** Counts the pauses: each slice after the first is a `setTimeout` the runner asks for. */
const countPauses = () => {
  const counted = { pauses: 0 };
  globalThis.setTimeout = ((handler: () => void, ms?: number) => {
    counted.pauses++;
    return realSetTimeout(handler, ms);
  }) as typeof setTimeout;
  return counted;
};

const sliced = <S extends ParrotLibrarySongFacts>(list: readonly S[], prefs: ParrotLibraryTabPrefs<"songs">, sliceMs?: number) =>
  new Promise<S[]>((resolve) => shownParrotSongsInSlices(list, prefs, context, resolve, sliceMs));

describe("the Songs list worked out in slices (PAR-PERF-01)", () => {
  it("gives the very same list as at once for every named sort and filter", async () => {
    for (const sort of PARROT_LIBRARY_SORTS.songs)
      for (const filters of FILTERS) {
        const prefs: ParrotLibraryTabPrefs<"songs"> = { sort, filters };
        const after = ids(await sliced(songs, prefs, 0));
        log("named sort", { sort, filters, count: after.length, first: after.slice(0, 3) });
        expect(after).toEqual(ids(shownParrotSongs(songs, prefs, context)));
      }
  }, 60_000);

  it("gives the very same list as at once for column orders both ways", async () => {
    for (const field of ORDERS)
      for (const dir of ["asc", "desc"] as const) {
        const prefs: ParrotLibraryTabPrefs<"songs"> = { sort: "title", filters: FILTERS[1]!, order: { field: field as ParrotUserSongFieldId, dir } };
        const after = ids(await sliced(songs, prefs, 0));
        log("column order", { field, dir, count: after.length, last: after.slice(-3) });
        expect(after).toEqual(ids(shownParrotSongs(songs, prefs, context)));
      }
  }, 60_000);

  it("covers the whole library, pausing between slices, and says how long its slices held the thread", async () => {
    const counted = countPauses();
    const fresh = syntheticSongs(3_000, 12);
    const { after, stats } = await new Promise<{ after: typeof fresh; stats: SliceStats }>((resolve) =>
      shownParrotSongsInSlices(fresh, { sort: "artist", filters: {} }, context, (after, stats) => resolve({ after, stats }), 0)
    );
    log("pauses", { songs: after.length, pauses: counted.pauses, stats });
    expect(after.length).toBe(3_000);
    expect(new Set(ids(after)).size).toBe(3_000);
    expect(counted.pauses).toBeGreaterThan(5);
    expect(stats.slices).toBe(counted.pauses);
    expect(stats.longestSliceMs).toBeGreaterThan(0);
    expect(stats.workMs).toBeGreaterThanOrEqual(stats.longestSliceMs);
  }, 60_000);

  it("drops the older work when stopped: its list never arrives", async () => {
    const fresh = syntheticSongs(3_000, 13);
    let older = 0;
    const stop = shownParrotSongsInSlices(fresh, { sort: "title", filters: {} }, context, () => older++, 0);
    await new Promise((resolve) => realSetTimeout(resolve, 0));
    stop();
    const newer = await sliced(fresh, { sort: "year", filters: {} }, 0);
    await new Promise((resolve) => realSetTimeout(resolve, 20));
    log("stopped", { older, newer: newer.length });
    expect(older).toBe(0);
    expect(ids(newer)).toEqual(ids(shownParrotSongs(fresh, { sort: "year", filters: {} }, context)));
  }, 60_000);
});

describe("the genre tree worked out in slices for the phone's search (PAR-PERF-01)", () => {
  it("gives the very same tree as at once, over every song, pausing between slices", async () => {
    const counted = countPauses();
    const albums = [...new Map(songs.map((song) => [song.albumId, { id: song.albumId, genre: song.genre, coverObjectKey: `c-${song.albumId}` }])).values()];
    const { tree, stats } = await new Promise<{ tree: ReturnType<typeof buildParrotGenreLibrary>; stats: SliceStats }>((resolve) =>
      runInSlices(parrotGenreLibrarySlices(albums, songs, genreIndex), (tree, stats) => resolve({ tree, stats }), 0)
    );
    const atOnce = buildParrotGenreLibrary(albums, songs, genreIndex);
    const pages = (library: typeof tree) => [...library.tiles.map((tile) => library.page([tile.id])), ...library.genres.map((genre) => library.page(genre.path))];
    const rock = songs.filter((song) => /rock/i.test(song.genre ?? "")).length;
    log("genre tree", { genres: tree.genres.map((genre) => genre.name), tiles: tree.tiles.map((tile) => [tile.id, tile.songIds.length]), rock, pauses: counted.pauses, stats });
    expect(tree.genres).toEqual(atOnce.genres);
    expect(tree.tiles).toEqual(atOnce.tiles);
    expect(pages(tree)).toEqual(pages(atOnce));
    expect(tree.tiles.find((tile) => tile.id === "rock")?.songIds.length).toBe(rock);
    expect(counted.pauses).toBeGreaterThan(5);
    expect(stats.slices).toBe(counted.pauses);
  }, 60_000);
});

describe("the Songs tab's filter choices kept per song list (PAR-PERF-01)", () => {
  it("hands out the same choices as reading every song again, each time a copy of its own", () => {
    const fresh = syntheticSongs(3_000, 17);
    const fields: ParrotSongFieldId[] = ["year", "bpm", "f:energy"];
    // The same songs in a new list: nothing kept for it, so every song is read again.
    const copy = [...fresh];
    const readAgain = {
      genres: parrotLibraryGenreOptions("songs", { albums: [], songs: copy, genreIndex }),
      decades: parrotLibraryDecadeOptions("songs", { albums: [], songs: copy }),
      bounds: fields.map((field) => parrotSongFieldBounds(copy, field)),
      withoutIndex: parrotLibraryGenreOptions("songs", { albums: [], songs: copy, genreIndex: null }),
    };
    const first = {
      genres: parrotLibraryGenreOptions("songs", { albums: [], songs: fresh, genreIndex }),
      decades: parrotLibraryDecadeOptions("songs", { albums: [], songs: fresh }),
      bounds: fields.map((field) => parrotSongFieldBounds(fresh, field)),
    };
    first.genres.push("changed by a caller");
    first.decades.length = 0;
    if (first.bounds[0]) first.bounds[0].min = -1;
    const again = {
      genres: parrotLibraryGenreOptions("songs", { albums: [], songs: fresh, genreIndex }),
      decades: parrotLibraryDecadeOptions("songs", { albums: [], songs: fresh }),
      bounds: fields.map((field) => parrotSongFieldBounds(fresh, field)),
    };
    const withoutIndex = parrotLibraryGenreOptions("songs", { albums: [], songs: fresh, genreIndex: null });
    log("options kept", { genres: again.genres.length, decades: again.decades, bounds: again.bounds, withoutIndex: withoutIndex.length });
    expect(again.genres).not.toContain("changed by a caller");
    expect(again.genres.length).toBeGreaterThan(1);
    expect(again).toEqual({ genres: readAgain.genres, decades: readAgain.decades, bounds: readAgain.bounds });
    expect(again.bounds.some((bounds) => bounds !== null)).toBe(true);
    expect(withoutIndex).toEqual(readAgain.withoutIndex);
    expect(readAgain.bounds).toEqual(
      fields.map((field) => {
        const values = fresh.map((song) => parrotSongFieldValue(song, field)).filter((value): value is number => typeof value === "number");
        return values.length ? { min: Math.min(...values), max: Math.max(...values) } : null;
      })
    );
  });
});

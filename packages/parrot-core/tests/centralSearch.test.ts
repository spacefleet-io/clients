/**
 * @test-id PARROT-CORE-CENTRAL-SEARCH-001
 * @level unit
 * @why UX-SEARCH-03 (Chris 2026-11-30): Parrot has one search, the palette. Its results come in groups by kind with the
 *      page's kind first ("gym" on the Playlists page lists the "Gym" playlist first), a few per group with how many
 *      match in all, genres, tags, decades and song-field values offered as filters, and "/" with a kind's name then a
 *      space searches that kind only: in the app's language, or in English in every language. A 100,000-song library
 *      is indexed and searched in short slices (PAR-PERF-01): the test counts the points where the work may pause, a
 *      count no machine changes, and logs how long the slices took. Timing alone fails on a loaded runner: staging run
 *      64430 held one slice 54 ms while 31 other suites ran, though no step between two pauses takes 3 ms here.
 * @covers packages/parrot-core/src/centralSearch.ts
 * @req UX-SEARCH-03[parrot]
 */
import { describe, expect, it } from "bun:test";
import { SLICE, allAtOnce, runInSlices, type SliceStats } from "@space/shared/slices";
import {
  PARROT_CENTRAL_SEARCH_KINDS,
  PARROT_CENTRAL_SEARCH_PER_GROUP,
  parrotCentralSearchFilters,
  parrotCentralSearchGroupsFor,
  parrotCentralSearchGroupsSlices,
  parrotCentralSearchKindsMatching,
  parrotCentralSearchSize,
  parrotCentralSearchSlices,
  parseParrotCentralSearchInput,
  type ParrotCentralSearchGroups,
  type ParrotCentralSearchKindNames,
  type ParrotCentralSearchScope,
  type ParrotCentralSearchSource,
} from "../src/centralSearch";
import { SHELL_EN, SHELL_FR, SHELL_DE } from "../src/shellStrings";
import { SYNTHETIC_SONG_FIELDS, syntheticSongs } from "./fixtures/syntheticSongs";

const log = (label: string, payload: unknown) => console.info(`[PARROT-CORE-CENTRAL-SEARCH] ${label}`, JSON.stringify(payload));

const namesOf = (strings: Record<string, string>) =>
  Object.fromEntries(PARROT_CENTRAL_SEARCH_KINDS.map((kind) => [kind, strings[`search.slash.${kind}`]!])) as ParrotCentralSearchKindNames;
const EN = namesOf(SHELL_EN);
const FR = namesOf(SHELL_FR);
const DE = namesOf(SHELL_DE);

const words = { decadeField: "Decade", decade: (decade: number) => `${decade}s`, yes: "yes" };

const source = (songCount: number): ParrotCentralSearchSource => {
  const songs = syntheticSongs(songCount, 7);
  return {
    artists: [
      { kind: "artist", id: "ar-gym", name: "Gymnopédie Ensemble" },
      { kind: "artist", id: "ar-1", name: "Benny Goodman" },
    ],
    albums: [{ kind: "album", id: "al-gym", title: "Gym Hits", artistName: "Various" }],
    songs: [
      { kind: "song", id: "s-gym", title: "Gym Class Heroes", artistName: "Band", albumId: "al-1", albumTitle: "One" },
      ...songs.map((song) => ({ kind: "song" as const, id: song.id, title: song.title, artistName: song.artistName, artistId: song.artistId, albumId: song.albumId, albumTitle: song.albumTitle })),
    ],
    playlists: [
      { kind: "playlist", id: "pl-gym", name: "Gym" },
      { kind: "playlist", id: "pl-2", name: "Sunday" },
    ],
    genres: [{ kind: "genre", id: "lindy hop", name: "Lindy hop", detail: "Swing › Lindy hop" }],
    tags: [{ kind: "tag", id: "t-1", name: "Workout" }],
    filters: parrotCentralSearchFilters([1960, 1990, 2000], SYNTHETIC_SONG_FIELDS, words),
  };
};

const search = (groups: ParrotCentralSearchGroups, query: string, scope: ParrotCentralSearchScope) => allAtOnce(parrotCentralSearchSlices(groups, query, scope));
const build = (songs: number) => allAtOnce(parrotCentralSearchGroupsSlices(source(songs)));

describe("UX-SEARCH-03 central search", () => {
  // @req UX-SEARCH-03[parrot]
  it("lists the page's kind first: \"gym\" on the Playlists page opens with the Gym playlist", () => {
    const groups = build(200);
    const onPlaylists = search(groups, "gym", { page: "playlists", stamp: null, opened: null });
    log("gym.playlists", onPlaylists.map((group) => ({ id: group.id, total: group.total, first: group.hits[0]?.item })));
    expect(onPlaylists[0]?.id).toBe("playlists");
    expect(onPlaylists[0]?.hits[0]?.item).toMatchObject({ kind: "playlist", name: "Gym" });
    const onHome = search(groups, "gym", { page: null, stamp: null, opened: null });
    log("gym.home", onHome.map((group) => group.id));
    expect(onHome.map((group) => group.id)).toEqual(["artists", "albums", "songs", "playlists"]);
    expect(parrotCentralSearchGroupsFor(groups, "genres", null).map((group) => group.id)).toEqual(["genres", "artists", "albums", "songs", "playlists", "tags", "filters"]);
  });

  // @req UX-SEARCH-03[parrot]
  it("keeps a few results per group, with how many match in all, and every match once opened or stamped", () => {
    const groups = build(3_000);
    const [songs] = search(groups, "track", { page: "songs", stamp: null, opened: null });
    log("track.few", { id: songs?.id, shown: songs?.hits.length, total: songs?.total });
    expect(songs?.id).toBe("songs");
    expect(songs?.hits).toHaveLength(PARROT_CENTRAL_SEARCH_PER_GROUP);
    expect(songs!.total).toBeGreaterThan(PARROT_CENTRAL_SEARCH_PER_GROUP);
    const opened = search(groups, "track", { page: "songs", stamp: null, opened: "songs" });
    expect(opened[0]?.hits).toHaveLength(songs!.total);
    expect(opened[0]?.hits.slice(0, PARROT_CENTRAL_SEARCH_PER_GROUP)).toEqual(songs!.hits);
    const stamped = search(groups, "track", { page: null, stamp: "songs", opened: null });
    log("track.stamped", stamped.map((group) => ({ id: group.id, total: group.total })));
    expect(stamped.map((group) => group.id)).toEqual(["songs"]);
    expect(stamped[0]?.hits).toHaveLength(songs!.total);
    expect(parrotCentralSearchSize(groups)).toBe(3_000 + 1 + 2 + 1 + 2 + 1 + 1 + groups.at(-1)!.index.size);
  });

  // @req UX-SEARCH-03[parrot]
  it("offers decades, choice values and yes/no fields as filters; number, date and note fields name none", () => {
    const filters = parrotCentralSearchFilters([1990], SYNTHETIC_SONG_FIELDS, words);
    log("filters", filters.map((filter) => `${filter.field}: ${filter.value}`));
    expect(filters.map((filter) => `${filter.field}: ${filter.value}`)).toEqual([
      "Decade: 1990s",
      "Style: Lindy hop",
      "Style: Balboa",
      "Style: Shag",
      "Style: Blues",
      "Live: yes",
    ]);
    expect(filters[1]?.filter).toEqual({ kind: "pick", fieldId: "f:style", option: "Lindy hop" });
    expect(filters[5]?.filter).toEqual({ kind: "yes", fieldId: "f:live" });
    const groups = build(10);
    for (const query of ["90s", "1990", "lindy"]) {
      const found = search(groups, query, { page: null, stamp: null, opened: null });
      log(`filters.${query}`, found.map((group) => ({ id: group.id, first: group.hits[0]?.item })));
      expect(found.some((group) => group.id === "filters" || group.id === "genres")).toBe(true);
    }
    expect(search(groups, "90s", { page: null, stamp: null, opened: null }).find((group) => group.id === "filters")?.hits[0]?.item).toMatchObject({ value: "1990s" });
  });

  // @req UX-SEARCH-03[parrot]
  it("reads \"/\" and a kind's name then a space as a stamp, in the app's language or in English", () => {
    const cases: [string, ParrotCentralSearchKindNames, unknown][] = [
      ["gym", EN, { kind: "plain", query: "gym" }],
      ["/", EN, { kind: "slash", typed: "", kinds: ["songs", "albums", "artists", "playlists", "genres", "tags"] }],
      ["/pl", EN, { kind: "slash", typed: "pl", kinds: ["playlists"] }],
      ["/a", EN, { kind: "slash", typed: "a", kinds: ["albums", "artists"] }],
      ["/playlists gym", EN, { kind: "stamp", stamp: "playlists", query: "gym" }],
      ["/pl ", EN, { kind: "stamp", stamp: "playlists", query: "" }],
      ["/xyz", EN, { kind: "plain", query: "/xyz" }],
      ["/xyz gym", EN, { kind: "plain", query: "/xyz gym" }],
      ["/ gym", EN, { kind: "plain", query: "/ gym" }],
      ["/morceaux été", FR, { kind: "stamp", stamp: "songs", query: "été" }],
      ["/songs été", FR, { kind: "stamp", stamp: "songs", query: "été" }],
      ["/art", FR, { kind: "slash", typed: "art", kinds: ["artists"] }],
      ["/kunstler ", DE, { kind: "stamp", stamp: "artists", query: "" }],
      ["/ALBEN x", DE, { kind: "stamp", stamp: "albums", query: "x" }],
    ];
    for (const [text, names, expected] of cases) {
      const parsed = parseParrotCentralSearchInput(text, names);
      log("parse", { text, parsed });
      expect(parsed).toEqual(expected as never);
    }
    expect(parrotCentralSearchKindsMatching("géné", { ...EN, genres: "géneros" })).toEqual(["genres"]);
    expect(parrotCentralSearchKindsMatching("x", { ...EN, genres: "géneros" })).toEqual([]);
  });

  // @req UX-SEARCH-03[parrot] @req PAR-PERF-01[parrot]
  it("indexes and searches a 100,000-song library in short slices", async () => {
    const big = source(100_000);
    const items = big.songs.length + big.artists.length + big.albums.length;
    /** Runs `steps` in slices as the palette does, counting the points where it may pause. */
    const sliced = <T>(steps: Generator<void, T, void>) => {
      let pauses = 0;
      function* counted(): Generator<void, T, void> {
        for (;;) {
          const next = steps.next();
          if (next.done) return next.value;
          pauses++;
          yield;
        }
      }
      const { promise, resolve } = Promise.withResolvers<{ value: T; stats: SliceStats; ms: number; pauses: number }>();
      const started = performance.now();
      runInSlices(counted(), (value, stats) => resolve({ value, stats, ms: performance.now() - started, pauses }));
      return promise;
    };
    const index = await sliced(parrotCentralSearchGroupsSlices(big));
    log("100k.index", { ms: Math.round(index.ms), work: Math.round(index.stats.workMs), longest: Math.round(index.stats.longestSliceMs * 10) / 10, slices: index.stats.slices, pauses: index.pauses });
    // Building folds at most 16 items between two pauses; a search scores at most SLICE items.
    expect(index.pauses).toBeGreaterThanOrEqual(Math.floor(items / 16));
    expect(index.stats.slices).toBeGreaterThan(1);
    for (const query of ["t", "tr", "tra", "trac", "track", "track 1", "gym"]) {
      const found = await sliced(parrotCentralSearchSlices(index.value, query, { page: "songs", stamp: null, opened: null }));
      log(`100k.typed`, { query, ms: Math.round(found.ms), work: Math.round(found.stats.workMs), longest: Math.round(found.stats.longestSliceMs * 10) / 10, slices: found.stats.slices, pauses: found.pauses, groups: found.value.map((group) => [group.id, group.total]) });
      expect(found.pauses).toBeGreaterThanOrEqual(Math.floor(items / SLICE));
    }
    const opened = await sliced(parrotCentralSearchSlices(index.value, "track", { page: "songs", stamp: "songs", opened: null }));
    const total = opened.value[0]?.total ?? 0;
    log("100k.stamped", { ms: Math.round(opened.ms), longest: Math.round(opened.stats.longestSliceMs * 10) / 10, slices: opened.stats.slices, pauses: opened.pauses, total });
    // Every match is kept and put in order, so the sort pauses too: at least once per SLICE matches it goes through.
    expect(total).toBeGreaterThan(10_000);
    expect(opened.pauses).toBeGreaterThanOrEqual(Math.floor(big.songs.length / SLICE) + Math.floor(total / SLICE));
    expect(opened.value[0]?.hits).toHaveLength(total);
  }, 60_000);
});

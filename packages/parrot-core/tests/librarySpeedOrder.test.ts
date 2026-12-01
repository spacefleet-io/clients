/**
 * @test-id PARROT-CORE-LIBRARY-SPEED-ORDER-001
 * @level unit
 * @why PAR-PERF-01 (Chris 2026-12-01): the faster Songs list must give the very same list as before, in the same order
 *      with the same ties, missing values last, text compared without case or accents and numbers inside text by
 *      size. The old code is kept here as the reference and run against the new on a varied made-up library, for
 *      every sort, every column order both ways, the filters and the playlists that keep themselves up to date.
 * @covers packages/parrot-core/src/libraryView.ts
 * @req PAR-PERF-01[parrot,parrot-web-player]
 */
import { describe, expect, it } from "bun:test";
import {
  PARROT_LIBRARY_SORTS,
  isParrotUserSongField,
  namedParrotSongSort,
  parrotDecade,
  parrotSmartPlaylistSongs,
  parrotSongFieldValue,
  parrotSongsMatching,
  shownParrotSongs,
  type ParrotLibraryFilters,
  type ParrotLibrarySongFacts,
  type ParrotLibraryTabPrefs,
  type ParrotSongFieldId,
  type ParrotSongMatchContext,
  type ParrotSongOrder,
  type ParrotSongRange,
  type ParrotUserSongFieldId,
} from "../src/libraryView";
import { buildParrotGenreIndex, parrotGenreHas } from "../src/genres";
import { SYNTHETIC_SONG_FIELDS, syntheticSongs } from "./fixtures/syntheticSongs";

const log = (label: string, payload: unknown) => console.info(`[PARROT-CORE-LIBRARY-SPEED-ORDER] ${label}`, JSON.stringify(payload));

// ---- The code as it was before PAR-PERF-01, word for word: the reference. ----
const byText = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });
const byNewest = (a: number | null | undefined, b: number | null | undefined) => (b ?? -Infinity) - (a ?? -Infinity) || 0;
const hasGenre = (genre: string | null | undefined, wanted: string, index?: ParrotSongMatchContext["genreIndex"]) => parrotGenreHas(genre, wanted.trim(), index);
const byOrder =
  ({ field, dir }: ParrotSongOrder) =>
  (a: ParrotLibrarySongFacts, b: ParrotLibrarySongFacts): number => {
    const left = parrotSongFieldValue(a, field);
    const right = parrotSongFieldValue(b, field);
    if (left === null || right === null) return left === right ? 0 : left === null ? 1 : -1;
    const compared = typeof left === "number" && typeof right === "number" ? left - right : byText(String(left), String(right));
    return dir === "asc" ? compared : -compared;
  };
const inRange = (song: ParrotLibrarySongFacts, field: ParrotSongFieldId, range: ParrotSongRange | undefined): boolean => {
  if (!range) return true;
  const value = parrotSongFieldValue(song, field);
  return typeof value === "number" && (range.min === undefined || value >= range.min) && (range.max === undefined || value <= range.max);
};
const hasPick = (song: ParrotLibrarySongFacts, field: ParrotUserSongFieldId, picks: readonly string[] | undefined): boolean => {
  if (!picks?.length) return true;
  const value = song.fields?.[field.slice(2)];
  return Array.isArray(value) && value.some((one: string) => picks.some((pick) => one.localeCompare(pick, undefined, { sensitivity: "base" }) === 0));
};
const oldMatching = <S extends ParrotLibrarySongFacts>(songs: readonly S[], filters: ParrotLibraryFilters, context: ParrotSongMatchContext): S[] => {
  const known = (field: string) => !isParrotUserSongField(field) || (context.songFields ?? []).some((def) => `f:${def.id}` === field);
  const ranges = (Object.entries(filters.ranges ?? {}) as Array<[ParrotSongFieldId, ParrotSongRange | undefined]>).filter(([field]) => known(field));
  const picks = (Object.entries(filters.picks ?? {}) as Array<[ParrotUserSongFieldId, string[] | undefined]>).filter(([field]) => known(field));
  const yes = (Object.keys(filters.yes ?? {}) as ParrotUserSongFieldId[]).filter((field) => known(field) && filters.yes?.[field]);
  return songs.filter(
    (song) =>
      (!filters.liked || context.likedSongIds.has(song.id)) &&
      (!filters.genre || hasGenre(song.genre, filters.genre, context.genreIndex)) &&
      (filters.decade === undefined || parrotDecade(song.year) === filters.decade) &&
      (!filters.lyrics || !!song.hasLyrics) &&
      (!filters.lossless || !!song.lossless) &&
      ranges.every(([field, range]) => inRange(song, field, range)) &&
      picks.every(([field, list]) => hasPick(song, field, list)) &&
      yes.every((field) => song.fields?.[field.slice(2)] === true)
  );
};
const oldShown = <S extends ParrotLibrarySongFacts>(songs: readonly S[], prefs: ParrotLibraryTabPrefs<"songs">, context: ParrotSongMatchContext): S[] => {
  const { filters, order } = prefs;
  const kept = oldMatching(songs, filters, context);
  const sort = order ? namedParrotSongSort(order) : prefs.sort;
  if (!sort) {
    const compare = byOrder(order!);
    return kept.sort((a, b) => compare(a, b) || byText(a.title, b.title) || byText(a.artistName, b.artistName));
  }
  return kept.sort((a, b) => {
    switch (sort) {
      case "artist":
        return byText(a.artistName, b.artistName) || byText(a.albumTitle, b.albumTitle) || byText(a.title, b.title);
      case "album":
        return byText(a.albumTitle, b.albumTitle) || byText(a.title, b.title);
      case "year":
        return byNewest(a.year, b.year) || byText(a.artistName, b.artistName) || byText(a.title, b.title);
      case "duration":
        return byNewest(a.durationMs, b.durationMs) || byText(a.title, b.title);
      default:
        return byText(a.title, b.title) || byText(a.artistName, b.artistName);
    }
  });
};
const oldSmart = <S extends ParrotLibrarySongFacts>(songs: readonly S[], filters: ParrotLibraryFilters, context: ParrotSongMatchContext, sorted?: Pick<ParrotLibraryTabPrefs<"songs">, "sort" | "order"> | null): S[] => {
  if (sorted) return oldShown(songs, { ...sorted, filters }, context);
  return oldMatching(songs, filters, context).sort((a, b) => byNewest(a.addedAt, b.addedAt) || byText(a.title, b.title) || byText(a.artistName, b.artistName));
};
// ---- End of the reference. ----

const songs = syntheticSongs(2_500, 7);
const genreIndex = buildParrotGenreIndex({
  version: "test",
  genres: [
    { name: "rock", otherNames: [], parents: [] },
    { name: "electronic", otherNames: [], parents: [] },
    { name: "ambient", otherNames: [], parents: ["electronic"] },
  ],
});
const context: ParrotSongMatchContext = { likedSongIds: new Set(songs.filter((_, index) => index % 3 === 0).map((song) => song.id)), genreIndex, songFields: SYNTHETIC_SONG_FIELDS };
const ids = (rows: readonly { id: string }[]) => rows.map((row) => row.id);
const FIELDS: ParrotSongFieldId[] = ["title", "artist", "album", "year", "duration", "bpm", ...SYNTHETIC_SONG_FIELDS.map((def) => `f:${def.id}` as ParrotUserSongFieldId), "f:gone"];
const FILTERS: ParrotLibraryFilters[] = [
  {},
  { liked: true },
  { genre: "rock" },
  { genre: "ambient", lossless: true },
  { decade: 1990 },
  { lyrics: true },
  { ranges: { bpm: { min: 90, max: 130 } } },
  { ranges: { duration: { max: 200 }, "f:energy": { min: 3 } } },
  { picks: { "f:style": ["LINDY HOP", "balboa"] } },
  { yes: { "f:live": true } },
  { picks: { "f:gone": ["x"] }, ranges: { "f:gone": { min: 1 } } },
  { liked: true, genre: "Electronic", ranges: { year: { min: 1970, max: 2000 } }, picks: { "f:style": ["shag"] } },
];

describe("the faster Songs list gives the same list as before (PAR-PERF-01)", () => {
  it("keeps the same songs for every filter", () => {
    for (const filters of FILTERS) {
      const before = ids(oldMatching(songs, filters, context));
      const after = ids(parrotSongsMatching(songs, filters, context));
      log("filter", { filters, kept: after.length });
      expect(after).toEqual(before);
    }
  }, 60_000);

  it("runs every named sort in the same order with the same ties", () => {
    for (const sort of PARROT_LIBRARY_SORTS.songs)
      for (const filters of [FILTERS[0]!, FILTERS[11]!, FILTERS[6]!]) {
        const before = ids(oldShown(songs, { sort, filters }, context));
        const after = ids(shownParrotSongs(songs, { sort, filters }, context));
        log("named sort", { sort, filters, first: after.slice(0, 5), count: after.length });
        expect(after).toEqual(before);
      }
  }, 60_000);

  it("runs every column order both ways in the same order, missing values last", () => {
    for (const field of FIELDS)
      for (const dir of ["asc", "desc"] as const)
        for (const filters of [FILTERS[0]!, FILTERS[2]!]) {
          const prefs: ParrotLibraryTabPrefs<"songs"> = { sort: "title", filters, order: { field, dir } };
          const before = ids(oldShown(songs, prefs, context));
          const after = ids(shownParrotSongs(songs, prefs, context));
          log("column order", { field, dir, filters, first: after.slice(0, 3), last: after.slice(-3) });
          expect(after).toEqual(before);
        }
  }, 60_000);

  it("lists a playlist that keeps itself up to date in the same order, sorted or not", () => {
    for (const filters of FILTERS)
      for (const sorted of [null, { sort: "artist" as const }, { sort: "title" as const, order: { field: "f:energy" as ParrotSongFieldId, dir: "desc" as const } }]) {
        const before = ids(oldSmart(songs, filters, context, sorted));
        const after = ids(parrotSmartPlaylistSongs(songs, filters, context, sorted));
        log("smart playlist", { filters, sorted, count: after.length });
        expect(after).toEqual(before);
      }
  }, 60_000);

  it("gives the same order again after the library changes under the same list", () => {
    const changed = songs.slice(0, 1_500).map((song, index) => (index % 50 === 0 ? { ...song, title: `ZZ ${song.title}` } : song));
    const first = ids(shownParrotSongs(changed, { sort: "title", filters: {} }, context));
    changed.push({ ...songs[1_500]!, title: "Ångström brand new" });
    const grown = ids(shownParrotSongs(changed, { sort: "title", filters: {} }, context));
    log("changed library", { first: first.length, grown: grown.length });
    expect(first).toEqual(ids(oldShown(changed.slice(0, 1_500), { sort: "title", filters: {} }, context)));
    expect(grown).toEqual(ids(oldShown(changed, { sort: "title", filters: {} }, context)));
  }, 60_000);
});

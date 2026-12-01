/**
 * @test-id PARROT-CORE-SONG-COLUMNS-001
 * @level unit
 * @why PAR-LIB-08 (Chris 2026-11-30): the Songs list sorts by a click on a column's name (ascending, descending, back
 *      to the tab's default), the Sort panel marks the same order (one extra line when it has no name for it), the
 *      columns shown are the user's pick and come back as left, and every number field filters by a from–to range.
 *      One model for the desktop, the web player and the phone, so the same picks give the same list everywhere.
 * @covers packages/parrot-core/src/libraryView.ts
 * @req PAR-LIB-08[parrot,parrot-web-player]
 */
import { describe, expect, it } from "bun:test";
import {
  PARROT_SONG_DEFAULT_COLUMNS,
  countParrotLibraryFilters,
  defaultParrotLibraryPrefs,
  formatParrotSongFieldValue,
  namedParrotSongSort,
  nextParrotSongPrefs,
  parrotSongFieldBounds,
  parrotSongFieldValue,
  parrotSongColumns,
  parrotSongFieldName,
  parrotSongOrderLabelKey,
  parrotSongRangeFields,
  parrotSongRange,
  parrotSongSortArrow,
  parrotSongSortMark,
  parseHistory,
  parseParrotLibraryPrefs,
  parseParrotSongFieldValue,
  shownParrotSongs,
  type ParrotLibraryContext,
  type ParrotLibraryTabPrefs,
} from "../src";
import { SHELL_EN, SHELL_FR } from "../src/shellStrings";

const log = (label: string, payload: unknown) => console.info(`[PARROT-CORE-SONG-COLUMNS-001] ${label}`, JSON.stringify(payload));

const songs = [
  { id: "s-nook", albumId: "a1", title: "Nook", artistName: "Linnet Park", albumTitle: "Meltway", durationMs: 187_900, year: 2003 },
  { id: "s-forecast", albumId: "a1", title: "Forecast", artistName: "Linnet Park", albumTitle: "Meltway", durationMs: 13_000, year: 2003 },
  { id: "s-paper", albumId: "a2", title: "Paperboat", artistName: "Cloudline", albumTitle: "Hollow Signal", durationMs: 301_000, year: 1998 },
  { id: "s-saffron", albumId: "a3", title: "Saffron", artistName: "Arden", albumTitle: "Parasails", durationMs: 240_000, year: 1994 },
  { id: "s-untagged", albumId: "a4", title: "Untagged", artistName: "Arden", albumTitle: "Loose", durationMs: null, year: null },
];
const context: ParrotLibraryContext = { albums: [], songs, history: parseHistory(null), likedSongIds: new Set() };
const say = (strings: Record<string, string>, field: "title" | "artist" | "year" | "duration" | "bpm", dir: "asc" | "desc") =>
  strings[parrotSongOrderLabelKey({ field, dir })]!.replace("{sort}", parrotSongFieldName(field, [], (key) => strings[key]!));
const ids = (rows: readonly { id: string }[]) => rows.map((row) => row.id);
const songsPrefs = (extra: Partial<ParrotLibraryTabPrefs<"songs">> = {}): ParrotLibraryTabPrefs<"songs"> => ({ sort: "title", filters: {}, ...extra });

describe("Songs columns and column sorts (PAR-LIB-08)", () => {
  it("keeps today's columns as the default and offers year and BPM as columns, title always shown", () => {
    log("columns", { all: parrotSongColumns(), default: PARROT_SONG_DEFAULT_COLUMNS, ranges: parrotSongRangeFields() });
    expect(parrotSongColumns()).toEqual(["artist", "album", "year", "duration", "bpm"]);
    expect(PARROT_SONG_DEFAULT_COLUMNS).toEqual(["artist", "album", "duration"]);
    expect(parrotSongRangeFields()).toEqual(["year", "duration", "bpm"]);
    expect(defaultParrotLibraryPrefs().songs).toEqual({ sort: "title", filters: {} });
  });

  it("remembers the columns, the column order and the ranges; anything unreadable falls back", () => {
    const stored = JSON.stringify({
      songs: {
        sort: "artist",
        order: { field: "year", dir: "asc" },
        columns: ["duration", "year", "bogus", "year"],
        filters: { ranges: { year: { min: 2000, max: 1990 }, duration: { min: "x" }, title: { min: 1 }, bogus: { min: 1 } } },
      },
      albums: { sort: "recent", order: { field: "year", dir: "asc" }, columns: ["year"] },
    });
    const prefs = parseParrotLibraryPrefs(stored);
    log("parsed", prefs);
    expect(prefs.songs).toEqual({ sort: "artist", order: { field: "year", dir: "asc" }, columns: ["year", "duration"], filters: { ranges: { year: { min: 1990, max: 2000 } } } });
    expect(prefs.albums).toEqual({ sort: "recent", filters: {} });
    expect(parseParrotLibraryPrefs(JSON.stringify({ songs: { sort: "title", columns: [] } })).songs.columns).toEqual([]);
    expect(parseParrotLibraryPrefs(JSON.stringify({ songs: { sort: "title", columns: "year", order: { field: "pitch", dir: "asc" } } })).songs).toEqual(songsPrefs());
    expect(parseParrotLibraryPrefs(JSON.stringify({ songs: { order: { field: "year", dir: "sideways" } } })).songs.order).toBeUndefined();
  });

  it("counts each ranged field as one filter and builds ranges from typed ends", () => {
    expect(countParrotLibraryFilters({ liked: true, ranges: { year: { min: 1990 }, duration: { max: 200 } } })).toBe(3);
    expect(parrotSongRange(undefined, undefined)).toBeUndefined();
    expect(parrotSongRange(2000, 1990)).toEqual({ min: 1990, max: 2000 });
    expect(parrotSongRange(undefined, 1990)).toEqual({ max: 1990 });
    expect(parrotSongRange(0, undefined)).toEqual({ min: 0 });
  });

  it("cycles a header click ascending → descending → the tab's default, with the arrow on the column in use", () => {
    let prefs = songsPrefs({ filters: { liked: true }, columns: ["year"] });
    expect(parrotSongSortArrow(prefs)).toBeNull();
    const steps: unknown[] = [];
    for (let click = 0; click < 3; click += 1) {
      prefs = nextParrotSongPrefs(prefs, "artist");
      steps.push({ order: prefs.order, sort: prefs.sort, arrow: parrotSongSortArrow(prefs) });
    }
    log("artist clicks", steps);
    expect(steps).toEqual([
      { order: { field: "artist", dir: "asc" }, sort: "title", arrow: { field: "artist", dir: "asc" } },
      { order: { field: "artist", dir: "desc" }, sort: "title", arrow: { field: "artist", dir: "desc" } },
      { order: undefined, sort: "title", arrow: null },
    ]);
    expect(prefs).toEqual(songsPrefs({ filters: { liked: true }, columns: ["year"] }));
    expect("order" in prefs).toBe(false);
    // Another column restarts ascending; the title column itself can be sorted and then shows its arrow.
    expect(nextParrotSongPrefs(songsPrefs({ order: { field: "year", dir: "desc" } }), "title").order).toEqual({ field: "title", dir: "asc" });
  });

  it("treats a named sort as the column's state: Release year (newest first) clicked on Year goes back to the default", () => {
    const named = songsPrefs({ sort: "year" });
    expect(parrotSongSortArrow(named)).toEqual({ field: "year", dir: "desc" });
    const clicked = nextParrotSongPrefs(named, "year");
    log("named year then click", clicked);
    expect(clicked).toEqual(songsPrefs());
    expect(nextParrotSongPrefs(songsPrefs({ sort: "artist" }), "artist").order).toEqual({ field: "artist", dir: "desc" });
    expect(nextParrotSongPrefs(songsPrefs({ sort: "duration" }), "year").order).toEqual({ field: "year", dir: "asc" });
  });

  it("marks the named sort when one runs the order, else one extra line named for the order", () => {
    expect(parrotSongSortMark(songsPrefs({ sort: "album" }))).toEqual({ sort: "album" });
    expect(parrotSongSortMark(songsPrefs({ order: { field: "artist", dir: "asc" } }))).toEqual({ sort: "artist" });
    expect(parrotSongSortMark(songsPrefs({ order: { field: "duration", dir: "desc" } }))).toEqual({ sort: "duration" });
    expect(parrotSongSortMark(songsPrefs({ order: { field: "title", dir: "desc" } }))).toEqual({ order: { field: "title", dir: "desc" } });
    expect(namedParrotSongSort({ field: "year", dir: "asc" })).toBeUndefined();
    const lines = (["title", "artist", "year", "duration"] as const).map((field) => say(SHELL_EN, field, field === "title" ? "desc" : "asc"));
    log("extra lines (en)", lines);
    expect(lines).toEqual(["Title (Z–A)", "Artist (A–Z)", "Release year (oldest first)", "Shortest first"]);
    expect(say(SHELL_FR, "year", "asc")).toBe("Année de sortie (plus ancien d'abord)");
    expect(say(SHELL_EN, "bpm", "desc")).toBe("BPM (highest first)");
  });

  it("sorts by a column order: missing values last both ways, ties by title; named orders keep their ties", () => {
    const byYearAsc = ids(shownParrotSongs(songs, songsPrefs({ order: { field: "year", dir: "asc" } }), context));
    const byYearDesc = ids(shownParrotSongs(songs, songsPrefs({ order: { field: "year", dir: "desc" } }), context));
    const byLengthAsc = ids(shownParrotSongs(songs, songsPrefs({ order: { field: "duration", dir: "asc" } }), context));
    const byTitleDesc = ids(shownParrotSongs(songs, songsPrefs({ order: { field: "title", dir: "desc" } }), context));
    log("orders", { byYearAsc, byYearDesc, byLengthAsc, byTitleDesc });
    expect(byYearAsc).toEqual(["s-saffron", "s-paper", "s-forecast", "s-nook", "s-untagged"]);
    expect(byYearDesc).toEqual(["s-forecast", "s-nook", "s-paper", "s-saffron", "s-untagged"]);
    expect(byLengthAsc).toEqual(["s-forecast", "s-nook", "s-saffron", "s-paper", "s-untagged"]);
    expect(byTitleDesc).toEqual(["s-untagged", "s-saffron", "s-paper", "s-nook", "s-forecast"]);
    // Release year (newest first) clicked or picked gives the same list.
    expect(byYearDesc).toEqual(ids(shownParrotSongs(songs, songsPrefs({ sort: "year" }), context)).filter((id) => id !== "s-untagged").concat("s-untagged"));
    expect(ids(shownParrotSongs(songs, songsPrefs({ order: { field: "artist", dir: "asc" } }), context))).toEqual(ids(shownParrotSongs(songs, songsPrefs({ sort: "artist" }), context)));
  });

  it("filters a number field to a range, ends included, one-sided allowed, songs without a value left out", () => {
    const run = (ranges: NonNullable<ParrotLibraryTabPrefs<"songs">["filters"]["ranges"]>) => ids(shownParrotSongs(songs, songsPrefs({ filters: { ranges } }), context));
    const nineties = run({ year: { min: 1990, max: 1998 } });
    const from2000 = run({ year: { min: 2000 } });
    const upTo3min7 = run({ duration: { max: 187 } });
    const both = run({ year: { max: 2003 }, duration: { min: 200 } });
    log("ranges", { nineties, from2000, upTo3min7, both });
    expect(nineties).toEqual(["s-paper", "s-saffron"]);
    expect(from2000).toEqual(["s-forecast", "s-nook"]);
    // 187.9 s shows as 3:07, so "up to 3:07" keeps it.
    expect(upTo3min7).toEqual(["s-forecast", "s-nook"]);
    expect(both).toEqual(["s-paper", "s-saffron"]);
  });

  it("reads each field's value, its bounds across the library, and what the user types in a range box", () => {
    expect(parrotSongRangeFields().map((field) => parrotSongFieldValue(songs[4]!, field))).toEqual([null, null, null]);
    expect(parrotSongFieldValue(songs[0]!, "duration")).toBe(187);
    expect(parrotSongFieldValue(songs[0]!, "artist")).toBe("Linnet Park");
    expect(parrotSongFieldBounds(songs, "year")).toEqual({ min: 1994, max: 2003 });
    expect(parrotSongFieldBounds(songs, "duration")).toEqual({ min: 13, max: 301 });
    expect(parrotSongFieldBounds([songs[4]!], "year")).toBeNull();
    expect(formatParrotSongFieldValue("duration", 187)).toBe("3:07");
    expect(formatParrotSongFieldValue("year", 1994)).toBe("1994");
    const typed = {
      empty: parseParrotSongFieldValue("year", "  "),
      year: parseParrotSongFieldValue("year", " 1990 "),
      yearFraction: parseParrotSongFieldValue("year", "1990.5"),
      yearWord: parseParrotSongFieldValue("year", "nineties"),
      clock: parseParrotSongFieldValue("duration", "3:07"),
      hours: parseParrotSongFieldValue("duration", "1:02:30"),
      minutes: parseParrotSongFieldValue("duration", "4"),
      badClock: parseParrotSongFieldValue("duration", "3:75"),
      text: parseParrotSongFieldValue("title", "x"),
    };
    log("typed", typed);
    expect(typed).toEqual({ empty: undefined, year: 1990, yearFraction: null, yearWord: null, clock: 187, hours: 3750, minutes: 240, badClock: null, text: null });
  });
});

/**
 * @test-id PARROT-CORE-PAGE-SONG-COLUMNS-001
 * @level unit
 * @why PAR-LIB-08 (Chris 2026-12-01: "if I open an album's details the song list should work the same"): an album's,
 *      a playlist's and a genre's song list sort by a click on a column's name (ascending, descending, back to the
 *      page's own order: track order on an album), songs with no value last, ties in the page's order, and each kind
 *      of page keeps one choice of columns read leniently.
 * @covers packages/parrot-core/src/pageSongColumns.ts
 * @req PAR-LIB-08[parrot,parrot-web-player]
 */
import { describe, expect, it } from "bun:test";
import {
  PARROT_PAGE_DEFAULT_COLUMNS,
  PARROT_SONG_DEFAULT_COLUMNS,
  nextParrotPageSongOrder,
  parrotPageSongColumns,
  parseParrotPageSongColumns,
  sortParrotPageItems,
  sortParrotPageSongs,
  type ParrotLibrarySongFacts,
  type ParrotSongFieldDef,
  type ParrotSongOrder,
} from "../src";

const log = (label: string, payload: unknown) => console.info(`[PARROT-CORE-PAGE-SONG-COLUMNS-001] ${label}`, JSON.stringify(payload));

// An album in track order: BPM missing on track 3, the same year on tracks 1 and 4, no year on track 2.
const album: ParrotLibrarySongFacts[] = [
  { id: "t1", albumId: "a", title: "Opening", artistName: "Band", albumTitle: "Blue", durationMs: 200_000, year: 1999, bpm: 128, fields: { energy: 4 } },
  { id: "t2", albumId: "a", title: "Bridge", artistName: "Band", albumTitle: "Blue", durationMs: 150_000, year: null, bpm: 90, fields: {} },
  { id: "t3", albumId: "a", title: "Calm", artistName: "Band", albumTitle: "Blue", durationMs: 300_000, year: 2001, bpm: null },
  { id: "t4", albumId: "a", title: "Anthem", artistName: "Band", albumTitle: "Blue", durationMs: 180_000, year: 1999, bpm: 140, fields: { energy: 9 } },
];
const ids = (songs: readonly ParrotLibrarySongFacts[]) => songs.map((song) => song.id);
const energy: ParrotSongFieldDef = { id: "energy", name: "Energy", kind: "number", choices: [], position: 0 };

describe("a page's header click", () => {
  it("cycles ascending, descending, then the page's own order; another column starts ascending", () => {
    const steps: Array<ParrotSongOrder | null> = [];
    let order: ParrotSongOrder | null = null;
    for (let click = 0; click < 3; click++) steps.push((order = nextParrotPageSongOrder(order, "bpm")));
    log("bpm clicks", steps);
    expect(steps).toEqual([{ field: "bpm", dir: "asc" }, { field: "bpm", dir: "desc" }, null]);
    expect(nextParrotPageSongOrder({ field: "bpm", dir: "desc" }, "year")).toEqual({ field: "year", dir: "asc" });
  });
});

describe("a page's songs in a column order", () => {
  it("runs BPM both ways with the song that has none last, and no order keeps track order", () => {
    const up = ids(sortParrotPageSongs(album, { field: "bpm", dir: "asc" }));
    const down = ids(sortParrotPageSongs(album, { field: "bpm", dir: "desc" }));
    const none = ids(sortParrotPageSongs(album, null));
    log("bpm", { up, down, none });
    expect(up).toEqual(["t2", "t1", "t4", "t3"]);
    expect(down).toEqual(["t4", "t1", "t2", "t3"]);
    expect(none).toEqual(["t1", "t2", "t3", "t4"]);
  });

  it("keeps the page's order between ties instead of the Songs list's title tie-break", () => {
    const up = ids(sortParrotPageSongs(album, { field: "year", dir: "asc" }));
    const down = ids(sortParrotPageSongs(album, { field: "year", dir: "desc" }));
    log("year", { up, down });
    // Opening (t1) stays before Anthem (t4) as on the album, though Anthem sorts first by title.
    expect(up).toEqual(["t1", "t4", "t3", "t2"]);
    expect(down).toEqual(["t3", "t1", "t4", "t2"]);
  });

  it("sorts by a field of the user's, and sorts a playlist's entries by their songs without losing positions", () => {
    const entries = album.map((song, position) => ({ position, song }));
    const sorted = sortParrotPageItems(entries, { field: "f:energy", dir: "desc" }, (entry) => entry.song);
    log("energy entries", sorted.map((entry) => [entry.position, entry.song.id]));
    expect(sorted.map((entry) => entry.position)).toEqual([3, 0, 1, 2]);
    expect(sortParrotPageItems(entries, null, (entry) => entry.song)).not.toBe(entries);
  });
});

describe("each kind of page's columns", () => {
  it("shows today's columns until the user picks: no album column on an album", () => {
    expect(PARROT_PAGE_DEFAULT_COLUMNS.album).toEqual(["artist", "duration"]);
    expect(parrotPageSongColumns({}, "playlist", [])).toEqual([...PARROT_SONG_DEFAULT_COLUMNS]);
    expect(parrotPageSongColumns({}, "genre", [])).toEqual([...PARROT_SONG_DEFAULT_COLUMNS]);
  });

  it("reads the stored picks leniently and drops a field the user no longer has", () => {
    const picked = parseParrotPageSongColumns({ album: ["bpm", "year", "artist", "bpm", "nope", "f:energy", "f:gone"], playlist: "x", artist: ["year"] });
    log("parsed", picked);
    expect(picked).toEqual({ album: ["artist", "year", "bpm", "f:energy", "f:gone"] });
    expect(parrotPageSongColumns(picked, "album", [energy])).toEqual(["artist", "year", "bpm", "f:energy"]);
    expect(parrotPageSongColumns(picked, "playlist", [energy])).toEqual([...PARROT_SONG_DEFAULT_COLUMNS]);
    expect(parseParrotPageSongColumns(null)).toEqual({});
    expect(parseParrotPageSongColumns([["album"]])).toEqual({});
    expect(parseParrotPageSongColumns({ genre: [] })).toEqual({ genre: [] });
  });
});

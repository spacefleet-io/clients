/**
 * @test-id PARROT-CORE-ARTIST-SONGS-001
 * @level unit
 * @why PAR-LIB-11 (Chris 2026-12-01: "Go with design A"): an artist page's Songs tab lists the artist's songs in album
 *      order (oldest album first, then disc and track number), the phone's artist Songs order, and keeps one choice of
 *      columns for every artist page, Album, Year, Length and BPM until the user picks.
 * @covers packages/parrot-core/src/pageSongColumns.ts
 * @req PAR-LIB-11[parrot]
 */
import { describe, expect, it } from "bun:test";
import { PARROT_PAGE_DEFAULT_COLUMNS, parrotPageSongColumns, parseParrotPageSongColumns, sortParrotArtistSongs, sortParrotPageSongs } from "../src";

const log = (label: string, payload: unknown) => console.info(`[PARROT-CORE-ARTIST-SONGS-001] ${label}`, JSON.stringify(payload));

const albums = [
  { id: "meteora", title: "Meteora", year: 2003 },
  { id: "hybrid", title: "Hybrid Theory", year: 2000 },
  { id: "live", title: "b-sides", year: 2003 },
  { id: "demo", title: "Demos", year: null },
];
const song = (id: string, albumId: string, disc: number, number: number | null) => ({ id, albumId, disc, number, title: id, artistName: "LP", albumTitle: albumId, durationMs: 1000 });
// As the library hands them over: in no useful order.
const songs = [
  song("numb", "meteora", 1, 13),
  song("crawling", "hybrid", 1, 5),
  song("faint", "meteora", 1, 7),
  song("papercut", "hybrid", 1, 1),
  song("bonus", "hybrid", 2, 1),
  song("live1", "live", 1, 1),
  song("demo1", "demo", 1, null),
  song("demo0", "demo", 1, 2),
  song("stray", "elsewhere", 1, 1),
];

describe("an artist's songs in album order", () => {
  it("runs album by album as the phone does (no year first, then oldest, same year by title), then disc and number", () => {
    const ordered = sortParrotArtistSongs(songs, albums).map((each) => each.id);
    log("album order", ordered);
    expect(ordered).toEqual(["demo0", "demo1", "papercut", "crawling", "bonus", "live1", "faint", "numb", "stray"]);
  });

  it("is the page's own order a third header click comes back to", () => {
    const own = sortParrotArtistSongs(songs, albums);
    expect(sortParrotPageSongs(own, null).map((each) => each.id)).toEqual(own.map((each) => each.id));
  });
});

describe("the artist page's columns", () => {
  it("shows Album, Year, Length and BPM until the user picks, and remembers one pick for every artist page", () => {
    expect(PARROT_PAGE_DEFAULT_COLUMNS.artist).toEqual(["album", "year", "duration", "bpm"]);
    expect(parrotPageSongColumns({}, "artist", [])).toEqual(["album", "year", "duration", "bpm"]);
    const picked = parseParrotPageSongColumns({ artist: ["duration", "artist"] });
    log("parsed", picked);
    expect(parrotPageSongColumns(picked, "artist", [])).toEqual(["artist", "duration"]);
    expect(parrotPageSongColumns(picked, "album", [])).toEqual([...PARROT_PAGE_DEFAULT_COLUMNS.album]);
  });
});

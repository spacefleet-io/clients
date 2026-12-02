/**
 * @test-id PARROT-CORE-COLLATOR-ONCE-001
 * @level unit
 * @why PAR-PERF-01 (Chris 2026-12-01): a 100,000-song library never freezes. On the phone (Hermes) every
 *      `localeCompare` call builds a new ICU collator: Home's artist row and album sort on 100k songs ran into GC for
 *      84 s and an ANR. The library's sorts compare with collators made once, so no sort calls `localeCompare`.
 * @req PAR-PERF-01
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { artistsByPlays, emptyHistory } from "../src/history";
import { sortParrotAlbums } from "../src/librarySort";

const original = String.prototype.localeCompare;
let calls = 0;

beforeEach(() => {
  calls = 0;
  String.prototype.localeCompare = function (this: string, ...args: Parameters<typeof original>) {
    calls += 1;
    return original.apply(this, args);
  };
});

afterEach(() => {
  String.prototype.localeCompare = original;
});

const albums = [
  { title: "Track 10", artistName: "Émile", year: 2001, addedAt: 1 },
  { title: "track 2", artistName: "emile", year: 2001, addedAt: 1 },
  { title: "Ärger", artistName: "Zed", year: null, addedAt: 2 },
  { title: "B", artistName: "alba", year: 1999, addedAt: 2 },
];

describe("the library's sorts never call localeCompare", () => {
  it("sorts albums by recent, title and artist with the same accent-, case- and number-aware order", () => {
    expect(sortParrotAlbums(albums, "recent").map((a) => a.title)).toEqual(["Ärger", "B", "track 2", "Track 10"]);
    expect(sortParrotAlbums(albums, "title").map((a) => a.title)).toEqual(["Ärger", "B", "track 2", "Track 10"]);
    expect(sortParrotAlbums(albums, "artist").map((a) => a.title)).toEqual(["B", "track 2", "Track 10", "Ärger"]);
    expect(calls).toBe(0);
  });

  it("sorts Home's artists by plays, then by name in the default locale order", () => {
    const history = { ...emptyHistory(), artistPlays: { zed: 3 } };
    const artists = [
      { id: "bee", name: "bee" },
      { id: "zed", name: "Zed" },
      { id: "alba", name: "Alba" },
      { id: "alba2", name: "alba" },
    ];
    expect(artistsByPlays(history, artists).map((a) => a.id)).toEqual(["zed", "alba2", "alba", "bee"]);
    expect(calls).toBe(0);
  });

  it("keeps only the first ones with a limit, the same as the whole sort cut, ties in library order", () => {
    const names = ["Zed", "émile", "Emile", "alba", "Alba", "bee", "Ärger", "track 2", "Track 10"];
    const artists = Array.from({ length: 500 }, (_, i) => ({ id: `a${i}`, name: names[(i * 7) % names.length]! }));
    const artistPlays = Object.fromEntries(artists.filter((_, i) => i % 3 === 0).map((a, i) => [a.id, i % 4]));
    const history = { ...emptyHistory(), artistPlays };
    const whole = artistsByPlays(history, artists);
    for (const limit of [0, 1, 12, 200, 499, 500, 900]) expect(artistsByPlays(history, artists, limit)).toEqual(whole.slice(0, limit));
    expect(calls).toBe(0);
  });
});

/**
 * @test-id SHARED-FUZZY-SEARCH-HEAP-001
 * @level unit
 * @why PAR-PERF-01 (Chris 2026-12-02): on a OnePlus 6 the first search index of a 100,000-song library froze the screen
 *      68 to 207 ms at a time, and those pauses were the engine's garbage collections: the index kept about 17 small
 *      objects per song (each text's folded copy, its words cut into new strings, an object and an array per text, an
 *      array per song), and every collection while it was built went through all of them again. The index now keeps
 *      each distinct word once and a library's texts in a few long strings and number arrays. The engine is measured,
 *      not the clock (a busy machine changes nothing): what the index keeps alive, per song, after a full collection.
 */
import { runInNewContext } from "node:vm";
import { setFlagsFromString } from "node:v8";
import { describe, expect, it } from "vitest";
import { createFuzzyIndex, fuzzyScore } from "../src/fuzzySearch";

setFlagsFromString("--expose-gc");
const collect = runInNewContext("gc") as () => void;

const log = (label: string, payload: unknown) => console.info(`[SHARED-FUZZY-SEARCH-HEAP] ${label}`, JSON.stringify(payload));

// The words of the 100,000-song test library (scripts/dev-seed-parrot-synthetic.ts): titles of two words and a number.
const WORDS = ["Atlas", "bloom", "Élan", "harbour", "Gale", "zéphyr", "Night", "ocean", "Ünder", "Velvet", "ember", "Ça", "Àrbor", "quartz", "Lumière", "drift", "Fjord", "Saga", "neon", "Æther", "river", "Søren", "Mirage", "tide"];
type Song = { id: number; title: string; artist: string; album: string };
const makeSongs = (count: number): Song[] => {
  let seed = 11;
  const next = () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648;
  const pick = () => WORDS[Math.floor(next() * WORDS.length)]!;
  // Joined, not pieced together with `${}`: the engine would flatten pieced names when first read, freeing memory
  // while the index is measured.
  return Array.from({ length: count }, (_, id) => ({
    id,
    title: [pick(), pick(), Math.floor(next() * 200)].join(" "),
    artist: [pick(), pick()].join(" "),
    album: [pick(), pick(), Math.floor(next() * 400)].join(" "),
  }));
};
const fields = (song: Song) => [song.title, song.artist, song.album];

/** Memory in use after full collections, the engine's own and the blocks of numbers it holds outside it. */
const inUse = () => {
  collect();
  collect();
  const { heapUsed, arrayBuffers } = process.memoryUsage();
  return heapUsed + arrayBuffers;
};

const warmUp = (songs: Song[]): void => {
  createFuzzyIndex(songs, fields).search("ocean");
};

describe("what the search index keeps alive (PAR-PERF-01)", () => {
  // @req PAR-PERF-01[parrot]
  it("keeps a few bytes per song, not a folded copy and an object per text", () => {
    const songs = makeSongs(30_000);
    // A small first index, thrown away in a call of its own, so loading and warming the code is not counted (small:
    // the engine frees the blocks of numbers of a thrown-away one later, which would hide what the next one keeps).
    warmUp(makeSongs(1_000));
    const before = inUse();
    const index = createFuzzyIndex(songs, fields);
    const perSong = (inUse() - before) / songs.length;
    log("retained", { songs: songs.length, bytesPerSong: Math.round(perSong) });
    // Kept alive until here, so the index is what was measured.
    expect(index.search("fjord ocean", 3).map((hit) => hit.score)).toEqual(
      songs
        .map((song) => Math.max(...fields(song).map((text, f) => (fuzzyScore("fjord ocean", text) ?? -1) * (f === 0 ? 1 : 0.85))))
        .filter((score) => score > 0)
        .sort((a, b) => b - a)
        .slice(0, 3),
    );
    // Before: about 195 bytes a song here (about 17 objects, which the phone's collector goes through one by one);
    // now about 41, in a few long strings and blocks of numbers.
    expect(perSong).toBeLessThan(100);
  });
});

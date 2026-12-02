/**
 * @test-id SHARED-FUZZY-SEARCH-SLICES-001
 * @level unit
 * @why PAR-PERF-01 (Chris 2026-12-01): on a phone the search runs on the screen's thread, and at 100,000 songs building
 *      its index took 12 s and each key 0.8 s, so taps and typing froze. The index and each search are now worked out
 *      in short slices. They must give the very same hits, in the same order, over every item as a plain scoring of
 *      every text; a few asked for must be the first few of the whole list, with the full count; and no slice may hold
 *      the thread for more than a few hundred items.
 */
import { describe, expect, it } from "vitest";
import { createFuzzyIndex, fuzzyIndexSlices, fuzzyScore, searchFuzzyGroups, searchFuzzyGroupsSlices, type FuzzyHit } from "../src/fuzzySearch";
import { allAtOnce, runInSlices, SLICE, type Slices } from "../src/slices";

const log = (label: string, payload: unknown) => console.info(`[SHARED-FUZZY-SEARCH-SLICES] ${label}`, JSON.stringify(payload));

const WORDS = ["Été", "ete", "Zoë", "zoe", "Ångström", "apple", "Apple", "Œuvre", "naïve", "Track 2", "Track 10", "Ça va", "Ünder", "東京", "Fjord", "Linkin", "Park", ""];
type Song = { id: number; title: string; artist: string; album: string };
/** 3,000 made-up songs whose names repeat, as a library's do (seeded, so a failure replays). */
const songs: Song[] = (() => {
  let seed = 7;
  const next = () => ((seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648);
  const pick = () => WORDS[Math.floor(next() * WORDS.length)]!;
  return Array.from({ length: 3_000 }, (_, id) => ({
    id,
    title: `${pick()} ${next() < 0.5 ? Math.floor(next() * 3_000) : pick()}`,
    artist: `${pick()} Artist ${Math.floor(next() * 75)}`,
    album: `${pick()} Album ${Math.floor(next() * 300)}`,
  }));
})();
const fields = (song: Song) => [song.title, song.artist, song.album];
const QUERIES = ["ete", "fjord", "apple 12", "artist 7", "zoe album", "linkn prk", "東京", "zzzz", " "];

/** Every text scored on its own, the best field kept (the main name over a later one at an equal score), best first. */
const plainRank = (query: string): FuzzyHit<Song>[] =>
  songs
    .flatMap((item): FuzzyHit<Song>[] => {
      const hits = fields(item).flatMap((text, field) => {
        const raw = fuzzyScore(query, text);
        return raw === null ? [] : [{ item, score: field === 0 ? raw : raw * 0.85, field }];
      });
      // The first field with the best score wins.
      const best = hits.reduce<FuzzyHit<Song> | null>((kept, hit) => (!kept || hit.score > kept.score ? hit : kept), null);
      return best ? [best] : [];
    })
    .sort((a, b) => b.score - a.score);

/** Runs `steps` one step at a time, noting the most items any one step went through (counted by the caller). */
const drain = <T>(steps: Slices<T>): { value: T; steps: number } => {
  let count = 0;
  for (;;) {
    const step = steps.next();
    count++;
    if (step.done) return { value: step.value, steps: count };
  }
};

describe("the search worked out in slices (PAR-PERF-01)", () => {
  // @req PAR-PERF-01[parrot]
  it("finds the very same hits, in the same order, as scoring every text on its own", () => {
    const index = createFuzzyIndex(songs, fields);
    for (const query of QUERIES) {
      const plain = plainRank(query);
      const hits = index.search(query);
      log("query", { query, hits: hits.length, first: hits.slice(0, 3).map((hit) => hit.item.id) });
      expect(hits.map((hit) => [hit.item.id, hit.score, hit.field])).toEqual(plain.map((hit) => [hit.item.id, hit.score, hit.field]));
    }
  });

  // @req PAR-PERF-01[parrot]
  it("keeps the first few of the whole list when a few are asked for, with how many match in all", () => {
    const index = createFuzzyIndex(songs, fields);
    for (const query of QUERIES)
      for (const limit of [1, 5, 40]) {
        const all = index.search(query);
        const { hits, total } = allAtOnce(index.rankSlices(query, limit));
        expect(hits).toEqual(all.slice(0, limit));
        expect(total).toBe(all.length);
      }
  });

  // @req PAR-PERF-01[parrot]
  it("pauses every few hundred items, building and searching, and covers every item", async () => {
    const built = drain(fuzzyIndexSlices(songs, fields));
    const searched = drain(built.value.rankSlices("ete"));
    log("steps", { build: built.steps, search: searched.steps, hits: searched.value.total });
    // A step of the build folds at most 16 items; one of a search scores at most SLICE items.
    expect(built.steps).toBeGreaterThanOrEqual(songs.length / 16);
    expect(searched.steps).toBeGreaterThanOrEqual(songs.length / SLICE);
    expect(built.value.size).toBe(songs.length);
    expect(searched.value.total).toBe(plainRank("ete").length);

    const groups = [
      { id: "songs", index: built.value },
      { id: "titles", index: createFuzzyIndex(songs, (song) => [song.title]) },
    ];
    const limit = (id: string) => (id === "songs" ? Infinity : 5);
    const sliced = await new Promise((resolve) => runInSlices(searchFuzzyGroupsSlices(groups, "apple", limit), resolve, 0));
    expect(sliced).toEqual(searchFuzzyGroups(groups, "apple", limit));
  });
});

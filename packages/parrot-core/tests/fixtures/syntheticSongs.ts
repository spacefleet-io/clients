/**
 * A made-up library of any size for the long-list tests (PAR-PERF-01): titles, artists and albums with accents, case
 * and numbers that sort as text, songs with and without each value, the user's fields of every kind, and ties.
 * The same `size` and `seed` give the same songs.
 */
import type { ParrotLibrarySongFacts } from "../../src/libraryView";
import type { ParrotSongFieldDef } from "../../src/songFields";

export const SYNTHETIC_SONG_FIELDS: ParrotSongFieldDef[] = [
  { id: "energy", name: "Energy", kind: "number", choices: [], position: 0 },
  { id: "style", name: "Style", kind: "choice", choices: ["Lindy hop", "Balboa", "Shag", "Blues"], position: 1 },
  { id: "live", name: "Live", kind: "yesno", choices: [], position: 2 },
  { id: "learnt", name: "Learnt", kind: "date", choices: [], position: 3 },
  { id: "note", name: "Note", kind: "note", choices: [], position: 4 },
  // A field whose songs carry a number on some and text on others (an edit on an older device): sorts still run.
  { id: "mixed", name: "Mixed", kind: "number", choices: [], position: 5 },
];

const WORDS = ["Été", "ete", "ÉTÉ", "Zoë", "zoe", "Ångström", "apple", "Apple", "Œuvre", "naïve", "Naive", "Track 2", "Track 10", "track 1", "10 Years", "9 Lives", "Ça", "ça va", "Ünder", "under", "Δέλτα", "東京", "Nook", "Forecast", "", " "];
const STYLES = ["Lindy hop", "lindy HOP", "Balboa", "balbóa", "Shag", "Blues"];
const GENRES = ["Rock", "Rock; Pop", "Electronic", "Electronic; Ambient", "Jazz", "rock", null];

/** A small seeded generator (mulberry32), so a failing order can be replayed. */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

export const syntheticSongs = (size: number, seed = 1): ParrotLibrarySongFacts[] => {
  const next = random(seed);
  const pick = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)]!;
  const maybe = <T>(value: T, chance = 0.8): T | null => (next() < chance ? value : null);
  const artists = Math.max(4, Math.floor(size / 40));
  const albums = Math.max(8, Math.floor(size / 10));
  return Array.from({ length: size }, (_, index) => {
    const artist = Math.floor(next() * artists);
    const album = Math.floor(next() * albums);
    const fields: Record<string, number | boolean | string | string[]> = {};
    if (next() < 0.7) fields.energy = Math.floor(next() * 11);
    if (next() < 0.6) fields.style = next() < 0.1 ? [] : [pick(STYLES), ...(next() < 0.3 ? [pick(STYLES)] : [])];
    if (next() < 0.5) fields.live = next() < 0.5;
    if (next() < 0.4) fields.learnt = 19_000 + Math.floor(next() * 2_000);
    if (next() < 0.4) fields.note = `${pick(WORDS)} ${Math.floor(next() * 20)}`;
    if (next() < 0.5) fields.mixed = next() < 0.7 ? Math.floor(next() * 50) : `${Math.floor(next() * 50)}`;
    return {
      id: `s-${index}`,
      albumId: `al-${album}`,
      // Many songs share a title, so the artist and the input order break ties.
      title: next() < 0.3 ? pick(WORDS) : `${pick(WORDS)} ${Math.floor(next() * size)}`,
      artistName: `${pick(WORDS)} Artist ${artist}`,
      artistId: `ar-${artist}`,
      albumTitle: `${pick(WORDS)} Album ${album % 500}`,
      durationMs: maybe(Math.floor(next() * 600_000), 0.9),
      year: maybe(1950 + Math.floor(next() * 76), 0.8),
      genre: pick(GENRES),
      lossless: next() < 0.4,
      hasLyrics: next() < 0.3,
      bpm: maybe(60 + next() * 120, 0.6),
      fields,
      addedAt: maybe(1_700_000_000_000 + Math.floor(next() * 1_000) * 86_400_000, 0.9),
    };
  });
};

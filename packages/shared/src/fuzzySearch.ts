/**
 * Typo-tolerant search used by the search palette of Badger and Parrot (UX-SEARCH-02).
 *
 * Every word of the query must match a word of the text: exactly, as the start of the word (typing in progress),
 * inside it, or with a few typos (one per word of 4 to 7 letters, two from 8 letters, none below 4 so "cat" never
 * finds "car"). A typo in a word still being typed (the start of a longer word) counts only from 6 letters typed:
 * "brekai" finds "Breaking", but "star" never finds "Story" nor "State", "adle" never "Asleep". Accents and case are
 * ignored, and a query typed without spaces ("linkinpark") still finds the spaced name. Library data is decrypted on
 * the device, so this runs in the client, not in the API.
 */
import { allAtOnce, SLICE, sortSlices, TextShards, type Slices } from "./slices";

/** Lower-cases and strips accents, so "Beyoncé" and "beyonce" compare equal. */
export const foldSearchText = (value: string): string => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

const splitWords = (folded: string): string[] => folded.split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Typos allowed in one query word of this length. */
const allowedTypos = (length: number): number => (length < 4 ? 0 : length < 8 ? 1 : 2);

/**
 * Typos allowed when a query word of this length is compared with only the start of a longer word: none below 6
 * letters, as a short start with one letter changed is a different word far too often ("star" / "stor"y, "back" /
 * "jack"son).
 */
const allowedPrefixTypos = (length: number): number => (length < 6 ? 0 : allowedTypos(length));

/** Optimal string alignment distance (insertions, deletions, substitutions, swaps of two neighbours), or `max + 1` past `max`. */
const typoDistance = (a: string, b: string, max: number): number => {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const width = b.length + 1;
  let prevPrev = new Array<number>(width).fill(0);
  let prev = Array.from({ length: width }, (_, j) => j);
  let row = new Array<number>(width).fill(0);
  for (let i = 1; i <= a.length; i++) {
    row[0] = i;
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let d = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, prevPrev[j - 2]! + 1);
      row[j] = d;
      if (d < rowMin) rowMin = d;
    }
    if (rowMin > max) return max + 1;
    [prevPrev, prev, row] = [prev, row, prevPrev];
  }
  return prev[b.length]!;
};

/** How well one query word matches one text word, 0 when it does not. */
const wordScore = (query: string, word: string): number => {
  if (word === query) return 1;
  if (word.startsWith(query)) return 0.9;
  if (query.length >= 3 && word.includes(query)) return 0.6;
  const max = allowedTypos(query.length);
  if (max === 0) return 0;
  const whole = typoDistance(query, word, max);
  const prefixMax = allowedPrefixTypos(query.length);
  const prefix = prefixMax > 0 && word.length > query.length ? typoDistance(query, word.slice(0, query.length), prefixMax) : max + 1;
  const distance = Math.min(whole, prefix);
  return distance > max ? 0 : 0.75 - 0.15 * distance;
};

/** A searched text folded and cut into words once, so a query typed letter by letter never folds it again. */
type PreparedText = { folded: string; words: readonly string[]; joined: string };

const prepareText = (text: string): PreparedText | null => {
  const folded = foldSearchText(text);
  const words = splitWords(folded);
  return words.length === 0 ? null : { folded, words, joined: words.join("") };
};

type PreparedQuery = { folded: string; words: readonly string[] };

const prepareQuery = (query: string): PreparedQuery | null => {
  const folded = foldSearchText(query).trim();
  const words = splitWords(folded);
  return words.length === 0 ? null : { folded, words };
};

/** Score of a query word found only across the words typed together ("linkinpark"), 0 when it is not. */
const joinedScore = (queryWord: string, joined: string): number => {
  if (joined.includes(queryWord)) return 0.6;
  const max = allowedPrefixTypos(queryWord.length);
  return max > 0 && typoDistance(queryWord, joined.slice(0, queryWord.length), max) <= max ? 0.5 : 0;
};

type QueryMatcher = {
  /** `wordScore` of query word `i` against a text word. */
  word: (i: number, word: string) => number;
  /** `joinedScore` of query word `i` against a text's joined words. */
  joined: (i: number, joined: string) => number;
};

const directMatcher = (query: PreparedQuery): QueryMatcher => ({
  word: (i, word) => wordScore(query.words[i]!, word),
  joined: (i, joined) => joinedScore(query.words[i]!, joined),
});

const scorePrepared = (query: PreparedQuery, text: PreparedText, match: QueryMatcher): number | null => {
  let total = 0;
  for (let i = 0; i < query.words.length; i++) {
    let best = 0;
    for (const word of text.words) {
      const s = match.word(i, word);
      if (s > best) best = s;
      if (best === 1) break;
    }
    if (best === 0 && query.words[i]!.length >= 4) best = match.joined(i, text.joined);
    if (best === 0) return null;
    total += best;
  }
  const coverage = Math.min(1, query.words.length / text.words.length);
  const startsBonus = text.folded.startsWith(query.folded) ? 0.1 : 0;
  return (total / query.words.length) * 0.8 + coverage * 0.2 + startsBonus;
};

/** Score of `text` for `query` (higher is better), or null when it does not match. */
export const fuzzyScore = (query: string, text: string): number | null => {
  const preparedQuery = prepareQuery(query);
  const preparedText = preparedQuery ? prepareText(text) : null;
  if (!preparedQuery || !preparedText) return null;
  return scorePrepared(preparedQuery, preparedText, directMatcher(preparedQuery));
};

export type FuzzyHit<T> = {
  item: T;
  score: number;
  /** Index, in the list `fields` returned, of the text that matched best (0 = the main name). */
  field: number;
};

/** Weight of a match in a secondary field (a person, an artist) against one in the main name. */
const SECONDARY_FIELD_WEIGHT = 0.85;

export type FuzzyRanked<T> = {
  /** The best matches, at most the limit asked for. */
  hits: FuzzyHit<T>[];
  /** How many items match in all. */
  total: number;
};

export type FuzzyIndex<T> = {
  /** How many items it searches. */
  size: number;
  /** Items that match `query`, best first (ties keep the input order), at most `limit`. */
  search: (query: string, limit?: number) => FuzzyHit<T>[];
  /**
   * `search` in slices, pausing so a key typed meanwhile is answered (PAR-PERF-01), with how many items match in all:
   * the very same hits, worked out over every item.
   */
  rankSlices: (query: string, limit?: number) => Slices<FuzzyRanked<T>>;
};

type RankedHit<T> = FuzzyHit<T> & { order: number };

/** Best first; ties keep the input order. A total order, so keeping only the best few gives the same first ones. */
const byRank = <T>(a: RankedHit<T>, b: RankedHit<T>): number => b.score - a.score || a.order - b.order;

const unranked = <T>({ item, score, field }: RankedHit<T>): FuzzyHit<T> => ({ item, score, field });

/** Items prepared between two points where building an index may pause: folding a text is slow on a phone. */
const PREPARE_SLICE = 16;

/**
 * Folds and splits every searched text once, then answers each query by scoring every distinct text and word of the
 * library once: a big library repeats the same words (artists on every song, show names on every episode), so each
 * keystroke costs one pass over the items instead of re-folding and re-matching every text. Gives exactly the scores
 * of `fuzzyScore`. `fields` lists the searched texts of an item, its main name first. Built in slices, pausing so the
 * screen answers meanwhile (PAR-PERF-01); `createFuzzyIndex` builds it at once.
 */
export function* fuzzyIndexSlices<T>(items: readonly T[], fields: (item: T) => readonly string[]): Slices<FuzzyIndex<T>> {
  // Each distinct text is folded once and known by its place in `distinct` (-1: no words to search).
  const ids = new TextShards<number>();
  const distinct: PreparedText[] = [];
  const prepared = new Array<number[]>(items.length);
  for (let at = 0; at < items.length; at++) {
    prepared[at] = fields(items[at]!).map((text) => {
      let id = ids.get(text);
      if (id === undefined) {
        const ready = prepareText(text);
        id = ready ? distinct.push(ready) - 1 : -1;
        ids.set(text, id);
      }
      return id;
    });
    if (at % PREPARE_SLICE === PREPARE_SLICE - 1) yield;
  }
  function* rankSlices(query: string, limit = Infinity): Slices<FuzzyRanked<T>> {
    const preparedQuery = prepareQuery(query);
    if (!preparedQuery) return { hits: [], total: 0 };
    // Libraries repeat their words (and their names: an artist on every song), so each answer is worked out once.
    const direct = directMatcher(preparedQuery);
    const memo = (score: (i: number, text: string) => number) => {
      const seen = preparedQuery.words.map(() => new TextShards<number>());
      return (i: number, text: string): number => {
        let s = seen[i]!.get(text);
        if (s === undefined) seen[i]!.set(text, (s = score(i, text)));
        return s;
      };
    };
    const match: QueryMatcher = { word: memo(direct.word), joined: memo(direct.joined) };
    // Each distinct text's score: NaN not worked out yet, -1 no match (a match always scores above 0).
    const scores = new Float64Array(distinct.length).fill(Number.NaN);
    const textScore = (id: number): number => {
      let s = scores[id]!;
      if (Number.isNaN(s)) scores[id] = s = scorePrepared(preparedQuery, distinct[id]!, match) ?? -1;
      return s;
    };
    // A few asked for: only the best few are kept, in order, instead of sorting every match.
    const few = limit !== Infinity;
    const hits: RankedHit<T>[] = [];
    let total = 0;
    for (let order = 0; order < prepared.length; order++) {
      let score = -1;
      let field = -1;
      const texts = prepared[order]!;
      for (let f = 0; f < texts.length; f++) {
        const id = texts[f]!;
        if (id < 0) continue;
        const raw = textScore(id);
        if (raw < 0) continue;
        const weighted = f === 0 ? raw : raw * SECONDARY_FIELD_WEIGHT;
        if (weighted > score) [score, field] = [weighted, f];
      }
      if (field >= 0) {
        total++;
        const hit: RankedHit<T> = { item: items[order]!, order, score, field };
        if (!few) hits.push(hit);
        else {
          // Later items come after equal scores already kept: the first place whose score is strictly lower.
          let low = 0;
          let high = hits.length;
          while (low < high) {
            const at = (low + high) >> 1;
            if (hits[at]!.score >= score) low = at + 1;
            else high = at;
          }
          if (low < limit) {
            hits.splice(low, 0, hit);
            if (hits.length > limit) hits.pop();
          }
        }
      }
      if (order % SLICE === SLICE - 1) yield;
    }
    const ranked = few ? hits : yield* sortSlices(hits, byRank);
    return { hits: ranked.map(unranked), total };
  }
  return {
    size: items.length,
    search: (query, limit) => allAtOnce(rankSlices(query, limit)).hits,
    rankSlices,
  };
}

export const createFuzzyIndex = <T>(items: readonly T[], fields: (item: T) => readonly string[]): FuzzyIndex<T> => allAtOnce(fuzzyIndexSlices(items, fields));

/**
 * Items that match `query`, best first; `fields` lists the searched texts of an item, its main name first.
 * Ties keep the input order. For many queries over the same items, build a `createFuzzyIndex` once instead.
 */
export const fuzzyRank = <T>(items: readonly T[], query: string, fields: (item: T) => readonly string[], limit = Infinity): FuzzyHit<T>[] =>
  createFuzzyIndex(items, fields).search(query, limit);

export type FuzzyGroupHits<T> = {
  id: string;
  /** The best matches of this group, at most the limit asked for. */
  hits: FuzzyHit<T>[];
  /** How many items of the group match in all. */
  total: number;
};

/**
 * Searches several indexes for the same query (the phone search's groups), keeping their order and dropping empty
 * ones. `limit` is how many hits a group keeps: one number for all, or per group id (a group opened in full). In
 * slices, pausing so a key typed meanwhile is answered (PAR-PERF-01); `searchFuzzyGroups` searches at once.
 */
export function* searchFuzzyGroupsSlices<T>(
  groups: readonly { id: string; index: FuzzyIndex<T> }[],
  query: string,
  limit: number | ((id: string) => number),
): Slices<FuzzyGroupHits<T>[]> {
  const found: FuzzyGroupHits<T>[] = [];
  for (const { id, index } of groups) {
    const { hits, total } = yield* index.rankSlices(query, typeof limit === "number" ? limit : limit(id));
    if (total > 0) found.push({ id, hits, total });
  }
  return found;
}

export const searchFuzzyGroups = <T>(
  groups: readonly { id: string; index: FuzzyIndex<T> }[],
  query: string,
  limit: number | ((id: string) => number),
): FuzzyGroupHits<T>[] => allAtOnce(searchFuzzyGroupsSlices(groups, query, limit));

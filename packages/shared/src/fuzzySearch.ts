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

/**
 * The three rows `typoDistance` works in, reused: a search compares thousands of words, and new rows for each kept a
 * phone's garbage collector busy (PAR-PERF-01).
 */
let typoRows = [new Int32Array(32), new Int32Array(32), new Int32Array(32)];

/**
 * Optimal string alignment distance (insertions, deletions, substitutions, swaps of two neighbours) between `a` and the
 * `bLength` letters of `b` from `bFrom`, or `max + 1` past `max`.
 */
const typoDistance = (a: string, b: string, bFrom: number, bLength: number, max: number): number => {
  if (Math.abs(a.length - bLength) > max) return max + 1;
  const width = bLength + 1;
  if (typoRows[0]!.length < width) typoRows = typoRows.map(() => new Int32Array(width * 2));
  let prevPrev = typoRows[0]!;
  let prev = typoRows[1]!;
  let row = typoRows[2]!;
  for (let j = 0; j < width; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    row[0] = i;
    let rowMin = i;
    const ai = a.charCodeAt(i - 1);
    for (let j = 1; j <= bLength; j++) {
      const bj = b.charCodeAt(bFrom + j - 1);
      let d = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + (ai === bj ? 0 : 1));
      if (i > 1 && j > 1 && ai === b.charCodeAt(bFrom + j - 2) && a.charCodeAt(i - 2) === bj) d = Math.min(d, prevPrev[j - 2]! + 1);
      row[j] = d;
      if (d < rowMin) rowMin = d;
    }
    if (rowMin > max) return max + 1;
    const spare = prevPrev;
    prevPrev = prev;
    prev = row;
    row = spare;
  }
  return prev[bLength]!;
};

const ZERO = 48;

/** The same number, one of them written with zeros in front: "05" and "5". Both are words, never empty. */
const isSameNumber = (a: string, b: string): boolean => {
  let i = 0;
  let j = 0;
  while (i < a.length - 1 && a.charCodeAt(i) === ZERO) i++;
  while (j < b.length - 1 && b.charCodeAt(j) === ZERO) j++;
  if ((i === 0 && j === 0) || a.length - i !== b.length - j) return false;
  for (; i < a.length; i++, j++) {
    const digit = a.charCodeAt(i);
    if (digit < ZERO || digit > ZERO + 9 || digit !== b.charCodeAt(j)) return false;
  }
  return true;
};

/** How well one query word matches one text word, 0 when it does not. */
const wordScore = (query: string, word: string): number => {
  if (word === query) return 1;
  if (isSameNumber(query, word)) return 0.95;
  if (word.startsWith(query)) return 0.9;
  if (query.length >= 3 && word.includes(query)) return 0.6;
  const max = allowedTypos(query.length);
  if (max === 0) return 0;
  const whole = typoDistance(query, word, 0, word.length, max);
  const prefixMax = allowedPrefixTypos(query.length);
  const prefix = prefixMax > 0 && word.length > query.length ? typoDistance(query, word, 0, query.length, prefixMax) : max + 1;
  const distance = Math.min(whole, prefix);
  return distance > max ? 0 : 0.75 - 0.15 * distance;
};

/** A searched text folded and cut into words. */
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

/**
 * Score of a query word found only across the words typed together ("linkinpark"), 0 when it is not; `joined` holds
 * them from `from`, `length` letters long.
 */
const joinedScore = (queryWord: string, joined: string, from = 0, length = joined.length): number => {
  const last = from + length - queryWord.length;
  for (let at = from; at <= last; at++) if (joined.startsWith(queryWord, at)) return 0.6;
  const max = allowedPrefixTypos(queryWord.length);
  return max > 0 && typoDistance(queryWord, joined, from, Math.min(queryWord.length, length), max) <= max ? 0.5 : 0;
};

/** The score from how well the query words matched in all (each above 0), how many words the text has, and its start. */
const combinedScore = (total: number, queryWords: number, textWords: number, startsWithQuery: boolean): number =>
  (total / queryWords) * 0.8 + Math.min(1, queryWords / textWords) * 0.2 + (startsWithQuery ? 0.1 : 0);

const scorePrepared = (query: PreparedQuery, text: PreparedText): number | null => {
  let total = 0;
  for (const queryWord of query.words) {
    let best = 0;
    for (const word of text.words) {
      const s = wordScore(queryWord, word);
      if (s > best) best = s;
      if (best === 1) break;
    }
    if (best === 0 && queryWord.length >= 4) best = joinedScore(queryWord, text.joined);
    if (best === 0) return null;
    total += best;
  }
  return combinedScore(total, query.words.length, text.words.length, text.folded.startsWith(query.folded));
};

/** Score of `text` for `query` (higher is better), or null when it does not match. */
export const fuzzyScore = (query: string, text: string): number | null => {
  const preparedQuery = prepareQuery(query);
  const preparedText = preparedQuery ? prepareText(text) : null;
  if (!preparedQuery || !preparedText) return null;
  return scorePrepared(preparedQuery, preparedText);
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

/** A match while ranking: the item by its place, which also breaks ties. */
type RankedHit = { order: number; score: number; field: number };

/** Best first; ties keep the input order. A total order, so keeping only the best few gives the same first ones. */
const byRank = (a: RankedHit, b: RankedHit): number => b.score - a.score || a.order - b.order;

/** Items prepared between two points where building an index may pause: folding a text is slow on a phone. */
const PREPARE_SLICE = 16;

/** Texts whose folded letters (and their words typed together) are kept in one string. */
const TEXTS_PER_RUN = 256;

/** Whole numbers pushed one by one into one block of memory, not one array slot each the collector goes through. */
class IntList {
  private values = new Int32Array(1024);
  length = 0;
  push(value: number): void {
    if (this.length === this.values.length) {
      const more = new Int32Array(this.length * 2);
      more.set(this.values);
      this.values = more;
    }
    this.values[this.length++] = value;
  }
  at(index: number): number {
    return this.values[index]!;
  }
  /** The numbers pushed, in a block of their own size. */
  done(): Int32Array {
    return this.values.slice(0, this.length);
  }
}

/** Numbers each distinct string by its first appearance; the map lives only while an index is built. */
class StringIds {
  readonly strings: string[] = [];
  // A native map hashes a text far faster than a loop over its letters on a phone's JS engine.
  private readonly ids = new TextShards<number>();
  /** The number of `text`: a new one, the count of strings so far, when it is not known yet. */
  id(text: string): number {
    let id = this.ids.get(text);
    if (id === undefined) {
      id = this.strings.push(text) - 1;
      this.ids.set(text, id);
    }
    return id;
  }
}

/**
 * The searched texts of an index, in a few long strings and blocks of numbers: a phone's garbage collector goes through
 * every object kept at each pass, and a folded copy, its words, an object and an array per text (17 per song) made the
 * first index of a 100,000-song library pause the screen for up to 207 ms (PAR-PERF-01).
 */
type IndexedTexts = {
  /** Each distinct word of the texts, once. */
  words: readonly string[];
  /** The words of text `t`, as places in `words`, from `wordStart[t]` to `wordStart[t + 1]` (none: nothing to search). */
  wordStart: Int32Array;
  wordIds: Int32Array;
  /**
   * Text `t` folded, in `folded[t / TEXTS_PER_RUN]` up to `foldedEnd[t]`, from where the text before it in that run
   * ends; its words typed together in `joined` and `joinedEnd` the same way.
   */
  folded: readonly string[];
  foldedEnd: Int32Array;
  joined: readonly string[];
  joinedEnd: Int32Array;
  /** The texts of item `i`, field by field, as text numbers from `itemStart[i]` to `itemStart[i + 1]`. */
  itemStart: Int32Array;
  itemTexts: Int32Array;
};

/** Where text `text` starts in its run, given where each text ends. */
const runStart = (ends: Int32Array, text: number): number => (text % TEXTS_PER_RUN === 0 ? 0 : ends[text - 1]!);

const runOf = (text: number): number => Math.floor(text / TEXTS_PER_RUN);

/**
 * Folds and splits every searched text once, then answers each query by scoring every distinct text and word of the
 * library once: a big library repeats the same words (artists on every song, show names on every episode), so each
 * keystroke costs one pass over the items instead of re-folding and re-matching every text. Gives exactly the scores
 * of `fuzzyScore`. `fields` lists the searched texts of an item, its main name first; `hit` is what a hit shows for an
 * item (made only for the hits returned), the item itself by default. Built in slices, pausing so the screen answers
 * meanwhile (PAR-PERF-01); `createFuzzyIndex` builds it at once.
 */
export function* fuzzyIndexSlices<T, H = T>(
  items: readonly T[],
  fields: (item: T) => readonly string[],
  hit: (item: T) => H = (item) => item as unknown as H,
): Slices<FuzzyIndex<H>> {
  // Known only while building: each distinct text is folded once and known by its number.
  const texts = new StringIds();
  const words = new StringIds();
  const wordStart = new IntList();
  wordStart.push(0);
  const wordIds = new IntList();
  const folded: string[] = [];
  const joined: string[] = [];
  const foldedEnd = new IntList();
  const joinedEnd = new IntList();
  const foldedRun: string[] = [];
  const joinedRun: string[] = [];
  let foldedAt = 0;
  let joinedAt = 0;
  const endRun = () => {
    folded.push(foldedRun.join(""));
    joined.push(joinedRun.join(""));
    foldedRun.length = joinedRun.length = 0;
    foldedAt = joinedAt = 0;
  };
  const itemStart = new Int32Array(items.length + 1);
  const itemTexts = new IntList();
  for (let at = 0; at < items.length; at++) {
    for (const text of fields(items[at]!)) {
      const known = texts.strings.length;
      const id = texts.id(text);
      itemTexts.push(id);
      if (id < known) continue;
      const foldedText = foldSearchText(text);
      const textWords = splitWords(foldedText);
      for (const word of textWords) wordIds.push(words.id(word));
      wordStart.push(wordIds.length);
      const joinedText = textWords.join("");
      foldedRun.push(foldedText);
      foldedEnd.push((foldedAt += foldedText.length));
      joinedRun.push(joinedText);
      joinedEnd.push((joinedAt += joinedText.length));
      if (foldedRun.length === TEXTS_PER_RUN) endRun();
    }
    itemStart[at + 1] = itemTexts.length;
    if (at % PREPARE_SLICE === PREPARE_SLICE - 1) yield;
  }
  if (foldedRun.length > 0) endRun();
  return indexOver(items, hit, {
    words: words.strings,
    wordStart: wordStart.done(),
    wordIds: wordIds.done(),
    folded,
    foldedEnd: foldedEnd.done(),
    joined,
    joinedEnd: joinedEnd.done(),
    itemStart,
    itemTexts: itemTexts.done(),
  });
}

const indexOver = <T, H>(items: readonly T[], hit: (item: T) => H, texts: IndexedTexts): FuzzyIndex<H> => {
  const { words, wordStart, wordIds, folded, foldedEnd, joined, joinedEnd, itemStart, itemTexts } = texts;
  function* rankSlices(query: string, limit = Infinity): Slices<FuzzyRanked<H>> {
    const preparedQuery = prepareQuery(query);
    if (!preparedQuery) return { hits: [], total: 0 };
    const queryWords = preparedQuery.words;
    // Libraries repeat their words (and their names: an artist on every song), so each answer is worked out once:
    // each word's score per query word, and each distinct text's (NaN: not worked out yet, -1: no match).
    const wordScores = queryWords.map(() => new Float64Array(words.length).fill(Number.NaN));
    const scores = new Float64Array(wordStart.length - 1).fill(Number.NaN);
    const scoreText = (text: number): number => {
      const from = wordStart[text]!;
      const to = wordStart[text + 1]!;
      if (from === to) return -1;
      let total = 0;
      for (let i = 0; i < queryWords.length; i++) {
        const queryWord = queryWords[i]!;
        const known = wordScores[i]!;
        let best = 0;
        for (let at = from; at < to; at++) {
          const word = wordIds[at]!;
          let s = known[word]!;
          if (Number.isNaN(s)) known[word] = s = wordScore(queryWord, words[word]!);
          if (s > best) best = s;
          if (best === 1) break;
        }
        if (best === 0 && queryWord.length >= 4) {
          const start = runStart(joinedEnd, text);
          best = joinedScore(queryWord, joined[runOf(text)]!, start, joinedEnd[text]! - start);
        }
        if (best === 0) return -1;
        total += best;
      }
      const start = runStart(foldedEnd, text);
      const startsWithQuery = preparedQuery.folded.length <= foldedEnd[text]! - start && folded[runOf(text)]!.startsWith(preparedQuery.folded, start);
      return combinedScore(total, queryWords.length, to - from, startsWithQuery);
    };
    const textScore = (text: number): number => {
      let s = scores[text]!;
      if (Number.isNaN(s)) scores[text] = s = scoreText(text);
      return s;
    };
    // A few asked for: only the best few are kept, in order, instead of sorting every match.
    const few = limit !== Infinity;
    const hits: RankedHit[] = [];
    let total = 0;
    for (let order = 0; order < items.length; order++) {
      let score = -1;
      let field = -1;
      const first = itemStart[order]!;
      const end = itemStart[order + 1]!;
      for (let at = first; at < end; at++) {
        const raw = textScore(itemTexts[at]!);
        if (raw < 0) continue;
        const weighted = at === first ? raw : raw * SECONDARY_FIELD_WEIGHT;
        if (weighted > score) {
          score = weighted;
          field = at - first;
        }
      }
      if (field >= 0) {
        total++;
        const ranked: RankedHit = { order, score, field };
        if (!few) hits.push(ranked);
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
            hits.splice(low, 0, ranked);
            if (hits.length > limit) hits.pop();
          }
        }
      }
      if (order % SLICE === SLICE - 1) yield;
    }
    const ranked = few ? hits : yield* sortSlices(hits, byRank);
    return { hits: ranked.map(({ order, score, field }) => ({ item: hit(items[order]!), score, field })), total };
  }
  return {
    size: items.length,
    search: (query, limit) => allAtOnce(rankSlices(query, limit)).hits,
    rankSlices,
  };
};

export const createFuzzyIndex = <T, H = T>(items: readonly T[], fields: (item: T) => readonly string[], hit?: (item: T) => H): FuzzyIndex<H> =>
  allAtOnce(fuzzyIndexSlices(items, fields, hit));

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

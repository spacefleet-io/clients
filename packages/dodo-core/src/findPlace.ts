/**
 * Finding the same place in an ebook and in its recording by listening to short pieces of it (DODO-SYNC-02).
 *
 * Nothing is known of the recording but its length and what the pieces say; a recogniser made for phones mishears, so a
 * piece is matched as a whole: rare words count for more than common ones, and a place is accepted only when it says
 * clearly more than chance would. Times are in seconds, places in the text are word numbers.
 */

/** One word as it was heard, in the whole recording's time. `word` is folded by `foldWords`. */
export type HeardWord = { word: string; start: number; end: number };
/** A recording to listen to. */
export type Sound = {
  duration: number;
  /** Where each of its files starts, from 0: a piece never lies in two of them. */
  fileStarts: readonly number[];
  /** Says what is heard in the `length` seconds from `start`. */
  listen: (start: number, length: number) => Promise<HeardWord[]>;
};

const WORD = /[\p{L}\p{N}\p{M}]+/gu;
const PLAIN = /^[a-z0-9]+$/;

/** Calls `found` with each word of `text`, without case, accents or punctuation, and where it starts. */
export const eachWord = (text: string, found: (word: string, at: number) => void): void => {
  for (const match of text.matchAll(WORD)) {
    const word = match[0].toLowerCase();
    if (PLAIN.test(word)) found(word, match.index);
    else for (const part of foldAccents(word).match(/[a-z0-9]+/g) ?? []) found(part, match.index);
  }
};

const foldAccents = (word: string) =>
  word.replaceAll("œ", "oe").replaceAll("æ", "ae").replaceAll("ß", "ss").normalize("NFKD").replace(/\p{Mn}+/gu, "");

export const foldWords = (text: string): string[] => {
  const words: string[] = [];
  eachWord(text, (word) => words.push(word));
  return words;
};

/** What a word shares with its other forms: enough to find it again when it was heard or written a little differently. */
const stemOf = (word: string): string => {
  let end = Math.min(5, word.length);
  while (end > 0 && "sxe".includes(word[end - 1]!)) end -= 1;
  return word.slice(0, end) || word;
};

/** How many letters two words share in the same order, by their longest common runs. */
const sharedLetters = (a: string, b: string, a0 = 0, a1 = a.length, b0 = 0, b1 = b.length): number => {
  let size = 0;
  let atA = a0;
  let atB = b0;
  for (let i = a0; i < a1; i += 1) {
    for (let j = b0; j < b1; j += 1) {
      let run = 0;
      while (i + run < a1 && j + run < b1 && a[i + run] === b[j + run]) run += 1;
      if (run > size) [size, atA, atB] = [run, i, j];
    }
  }
  return size === 0 ? 0 : size + sharedLetters(a, b, a0, atA, b0, atB) + sharedLetters(a, b, atA + size, a1, atB + size, b1);
};

const NEAR_SPELLING = 0.6;

/** 1 for the same word, less for a near spelling, 0 for another word. */
const likeness = (a: string, b: string): number => {
  if (a === b) return 1;
  if (a.length < 4 || b.length < 4) return 0;
  if (stemOf(a) === stemOf(b)) return NEAR_SPELLING;
  const letters = a.length + b.length;
  // Even with every letter of the shorter one shared.
  if ((2 * Math.min(a.length, b.length)) / letters <= 0.72) return 0;
  return (2 * sharedLetters(a, b)) / letters > 0.72 ? NEAR_SPELLING : 0;
};

/** A word heard and the word of the text it is: [index in what was heard, word number]. */
type Pair = readonly [heard: number, word: number];
type Fit = { evidence: number; pairs: Pair[] };
/** `margin` is what the place says over what chance would; above 0 it is accepted. */
type Found = { margin: number; pairs: Pair[] };

const NOTHING: Found = { margin: -99, pairs: [] };
const MOST_WEIGHT = 8;
/** What a word that is nowhere in the text would have weighed. */
const UNKNOWN_WEIGHT = 6;
/** Evidence wanted on top of what the size of the searched text asks for: over a large part of it, and over a small one. */
const NEEDED_WIDE = 29;
const NEEDED_NARROW = 9;
const BUCKET_WORDS = 16;

export type TextIndex = {
  words: readonly string[];
  /** How many words the whole book holds, about, when `words` is only the part of it that was read. */
  total: number;
  locate: (heard: readonly string[], options?: { from?: number; to?: number; near?: number | null }) => Found;
};

/** Everything a search needs to know of a text, built once. */
export const indexText = (words: readonly string[], total = words.length): TextIndex => {
  const positions = new Map<string, number[]>();
  words.forEach((word, at) => {
    const stem = stemOf(word);
    const known = positions.get(stem);
    if (known) known.push(at);
    else positions.set(stem, [at]);
  });
  const weightOf = (stem: string) => {
    const count = positions.get(stem)?.length;
    return count === undefined ? UNKNOWN_WEIGHT : Math.min(MOST_WEIGHT, Math.log(words.length / count));
  };

  /** The best stretch of the words [from, to) for what was heard, allowing words missed, added and misheard. */
  const fit = (heard: readonly string[], from: number, to: number): Fit => {
    const width = to - from + 1;
    const scores = new Float64Array((heard.length + 1) * width);
    /** How each cell was reached: 1 the same word, 2 another word, 3 a word heard too much, 4 a word not heard. */
    const steps = new Uint8Array(scores.length);
    let evidence = 0;
    let best = 0;
    for (let i = 1; i <= heard.length; i += 1) {
      const word = heard[i - 1]!;
      const weight = weightOf(stemOf(word));
      for (let j = 1; j < width; j += 1) {
        const at = i * width + j;
        const like = likeness(word, words[from + j - 1]!);
        let score = scores[at - width - 1]! + (like ? weight * like : -1.5);
        let step = like ? 1 : 2;
        if (scores[at - width]! - 1 > score) [score, step] = [scores[at - width]! - 1, 3];
        if (scores[at - 1]! - 1 > score) [score, step] = [scores[at - 1]! - 1, 4];
        if (score <= 0) continue;
        scores[at] = score;
        steps[at] = step;
        if (score > evidence) [evidence, best] = [score, at];
      }
    }
    const pairs: Pair[] = [];
    for (let at = best; steps[at]; ) {
      const step = steps[at]!;
      if (step === 1) pairs.push([Math.floor(at / width) - 1, from + (at % width) - 1]);
      at -= step === 4 ? 1 : step === 3 ? width : width + 1;
    }
    return { evidence, pairs: pairs.reverse() };
  };

  /** Where in [from, to) what was heard may be: the places that hold most of its rarer words. */
  const candidates = (heard: readonly string[], from: number, to: number, near: number | null): number[] => {
    const votes = new Map<number, number>();
    heard.forEach((word, index) => {
      const stem = stemOf(word);
      const known = positions.get(stem);
      if (!known || known.length > words.length / 150) return;
      const weight = weightOf(stem);
      for (const at of known) {
        if (at < from) continue;
        if (at >= to) break;
        const bucket = Math.floor((at - index) / BUCKET_WORDS);
        votes.set(bucket, (votes.get(bucket) ?? 0) + weight);
      }
    });
    // What was heard may lie over the edge of two buckets.
    const joined = [...votes].map(([bucket, weight]) => ({ bucket, weight: weight + (votes.get(bucket + 1) ?? 0) }));
    joined.sort((a, b) => b.weight - a.weight);
    const chosen: number[] = [];
    for (const { bucket } of joined.slice(0, 24)) {
      if (chosen.length < 6 && chosen.every((other) => Math.abs(bucket - other) > 1)) chosen.push(bucket);
    }
    // The best one around the expected word always gets a look.
    const expected = near === null ? undefined : joined.find(({ bucket }) => Math.abs(bucket * BUCKET_WORDS - near) < 1500);
    if (expected && !chosen.includes(expected.bucket)) chosen.push(expected.bucket);
    return chosen.map((bucket) => Math.max(from, bucket * BUCKET_WORDS - 12));
  };

  /** `near` is the expected word; it only settles ties. */
  const locate: TextIndex["locate"] = (heard, { from: wantedFrom = 0, to: wantedTo = words.length, near = null } = {}) => {
    const from = Math.max(0, wantedFrom);
    const to = Math.min(wantedTo, words.length);
    if (heard.length < 3 || to <= from) return NOTHING;
    const isSmall = to - from < 250;
    const starts = isSmall ? [from] : candidates(heard, from, to, near);
    const span = isSmall ? to - from : heard.length + 40;
    const fits = starts.map((start) => fit(heard, start, Math.min(to, start + span))).filter(({ pairs }) => pairs.length > 0);
    fits.sort((a, b) => b.evidence - a.evidence);
    let chosen = fits[0];
    if (!chosen) return NOTHING;
    const placeOf = ({ pairs }: Fit) => pairs[0]![1];
    const away = (one: Fit) => (near === null ? 0 : Math.abs(placeOf(one) - near));
    if (near !== null) {
      // A title that is also in the table of contents, a repeated sentence.
      const least = chosen.evidence * 0.6;
      for (const one of fits) if (one.evidence > least && away(one) < away(chosen)) chosen = one;
    }
    const { evidence, pairs } = chosen;
    const place = placeOf(chosen);
    const reach = 5 * away(chosen) + 500;
    const other = fits.find((one) => Math.abs(placeOf(one) - place) > 30 && (near === null || away(one) < reach))?.evidence ?? 0;
    const needed = to - from > 10_000 ? NEEDED_WIDE : NEEDED_NARROW;
    return { margin: Math.min(evidence - needed - Math.log(to - from), (evidence - other) * 2), pairs };
  };

  return { words, total, locate };
};

/** Drops a recogniser's loop: the same one to four words, four times or more. */
export const withoutLoops = (heard: readonly HeardWord[]): HeardWord[] => {
  const kept = [...heard];
  for (let length = 1; length <= 4; length += 1) {
    for (let at = 0; at + 4 * length <= kept.length; ) {
      let end = at + length;
      while (end < kept.length && kept[end]!.word === kept[end - length]!.word) end += 1;
      if (end - at >= 4 * length) kept.splice(at, end - at);
      else at += 1;
    }
  }
  return kept;
};

/** Where the piece of `length` seconds nearest to `start` begins in the file that holds `time`. */
const pieceStart = ({ duration, fileStarts }: Pick<Sound, "duration" | "fileStarts">, time: number, start: number, length: number) => {
  const file = Math.max(0, fileStarts.findLastIndex((at) => at <= time));
  return Math.max(fileStarts[file]!, Math.min(start, (fileStarts[file + 1] ?? duration) - length));
};

const hear = async (sound: Sound, time: number, start: number, length: number) => {
  const at = pieceStart(sound, time, start, length);
  const heard = withoutLoops(await sound.listen(at, length));
  return { start: at, heard, words: heard.map(({ word }) => word) };
};

/** How long a switch looks for the same place, from when the app says so (DODO-SYNC-04). */
export const SEARCH_LIMIT_MS = 5_000;

/** What `findWord` listens to first: the seconds just before. */
const BEFORE = 10;
/** What `findTime` listens to. */
const PIECE = 8;
const LONGER_PIECE = PIECE * 1.6;

/**
 * The farthest a place may be from the words that were recognised around it, in seconds. Past it, one version leaves
 * out or adds something there, and a place reckoned from the reading speed would look right and be wrong.
 */
const FARTHEST = 5;

/** The first piece `findWord` listens to for `time`, or `findTime` for `guess`: it can be made ready before the text is read. */
export const firstPiece = (sound: Pick<Sound, "duration" | "fileStarts">, from: { time: number } | { guess: number }): { start: number; length: number } => {
  if ("time" in from) return { start: pieceStart(sound, from.time, from.time - BEFORE, BEFORE), length: BEFORE };
  const time = Math.min(Math.max(from.guess, 0), sound.duration - 1);
  return { start: pieceStart(sound, time, time - PIECE * 0.4, PIECE), length: PIECE };
};

/** Where the text says what the recording says at `time`, null when nothing heard there is found in the text. */
export const findWord = async (
  text: TextIndex,
  sound: Sound,
  { time, guess }: { time: number; guess: number | null }
): Promise<{ word: number; margin: number } | null> => {
  const rate = text.total / sound.duration;
  let wasDoubted = false;
  // Just before, further back, just after, then beside those.
  for (const [start, length] of [[time - BEFORE, BEFORE], [time - 20, 20], [time + 1, 10], [time - 11, 10], [time - 35, 15]] as const) {
    const { heard, words } = await hear(sound, time, start, length);
    const { margin, pairs } = text.locate(words, { near: guess });
    if (margin <= 0) continue;
    const [firstHeard, firstWord] = pairs[0]!;
    // Weak, and far from the expected place: another piece must say it too.
    if (margin < 15 && guess !== null && Math.abs(firstWord - guess) > text.total * 0.15 && !wasDoubted) {
      wasDoubted = true;
      continue;
    }
    const firstAt = heard[firstHeard]!.start;
    if (firstAt - time > FARTHEST) continue;
    if (firstAt > time) return { word: Math.max(0, Math.trunc(firstWord - Math.min(firstAt - time, 3) * rate)), margin };
    const [lastHeard, lastWord] = pairs.findLast(([index]) => heard[index]!.start <= time)!;
    const since = Math.max(0, time - heard[lastHeard]!.end);
    if (since > FARTHEST) continue;
    return { word: Math.min(text.words.length - 1, lastWord + 1 + Math.trunc(since * rate)), margin };
  }
  return null;
};

/** A word of the text and when the recording says it. */
type Point = { time: number; word: number; margin: number };

const MOST_LISTENS = 14;
const MOST_MISSES = 6;

/** The middle of the widest stretch of [from, to] that none of `heard` is in, and how wide it is. */
const widestGap = (from: number, to: number, heard: readonly number[]) => {
  const edges = [from, ...heard.filter((at) => at > from && at < to).sort((a, b) => a - b), to];
  let widest = 0;
  for (let index = 1; index < edges.length - 1; index += 1) {
    if (edges[index + 1]! - edges[index]! > edges[widest + 1]! - edges[widest]!) widest = index;
  }
  return { middle: (edges[widest]! + edges[widest + 1]!) / 2, width: edges[widest + 1]! - edges[widest]! };
};

/** When the recording says the word `target` of the text, null when that is not found. `guess` is where it may be. */
export const findTime = async (
  text: TextIndex,
  sound: Sound,
  { target, guess }: { target: number; guess: number }
): Promise<{ time: number; margin: number } | null> => {
  const { duration } = sound;
  const meanRate = text.total / duration;
  const rate = meanRate > 1.5 && meanRate < 4.5 ? meanRate : 2.6;
  /** What was heard and found in the text, in the order of the recording. */
  let points: Point[] = [];
  const before = () => points.filter(({ word }) => word <= target).reduce<Point | null>((best, one) => (best && best.word >= one.word ? best : one), null);
  const after = () => points.filter(({ word }) => word > target).reduce<Point | null>((best, one) => (best && best.word <= one.word ? best : one), null);
  const nearest = (low: Point | null, high: Point | null) =>
    low && high ? (Math.abs(high.word - target) < Math.abs(low.word - target) ? high : low) : (low ?? high);
  const heardAt: number[] = [];
  let time = guess;
  let length = PIECE;
  let misses = 0;
  let hasMoved = false;
  let lastWidth = 0;
  let low: Point | null = null;
  let high: Point | null = null;

  for (let count = 0; count < MOST_LISTENS; count += 1) {
    time = Math.min(Math.max(time, 0), duration - 1);
    const { start, heard, words } = await hear(sound, time, time - length * 0.4, length);
    heardAt.push(start);
    let found = NOTHING;
    const closest = points.reduce<Point | null>((best, one) => (best && Math.abs(best.time - time) <= Math.abs(one.time - time) ? best : one), null);
    if (closest && Math.abs(time - closest.time) < 600) {
      // What is read around here is roughly known.
      const expected = closest.word + (time - closest.time) * rate;
      const reach = 60 + Math.abs(time - closest.time) * rate * 0.5;
      found = text.locate(words, { from: Math.trunc(expected - reach), to: Math.trunc(expected + reach) });
    } else if (!closest) {
      found = text.locate(words, { from: target - 4000, to: target + 4000 });
    }
    if (found.margin <= 0) found = text.locate(words, { near: target });
    if (found.margin <= 0) {
      // Music, silence, a note: listen beside it, for longer.
      misses += 1;
      length = LONGER_PIECE;
      if (misses > MOST_MISSES) break;
      const gap = widestGap(low?.time ?? 0, high?.time ?? duration, heardAt);
      time =
        misses > 1 && points.length > 0 && (high?.time ?? duration) - (low?.time ?? 0) > 120
          ? gap.middle
          : start + length * (misses % 2 ? 1 : -1) * Math.floor((misses + 1) / 2) * (misses > 2 ? 2 : 1) + length * 0.4;
      continue;
    }
    const { margin } = found;
    const said = found.pairs.map(([index, word]): Point => ({ time: heard[index]!.start, word, margin }));
    const first = said[0]!;
    const last = said.at(-1)!;
    length = PIECE;
    misses = 0;
    if (first.word <= target && target <= last.word) {
      const under = said.findLast(({ word }) => word <= target)!;
      const over = said.find(({ word }) => word >= target)!;
      return { time: under.time + ((over.time - under.time) * (target - under.word)) / Math.max(1, over.word - under.word), margin };
    }
    // Two places that would need an impossible reading speed: the weaker one is wrong.
    let isKept = true;
    for (const point of [...points]) {
      const mine = point.time < first.time ? first : last;
      const seconds = Math.abs(point.time - mine.time);
      const between = (point.word - mine.word) * (point.time > mine.time ? 1 : -1);
      const speed = between / Math.max(seconds, 1);
      const isOdd = Math.abs(between - seconds * rate) > 300 && !(speed > 0.45 * rate && speed < 1.8 * rate);
      // A strong pair with an odd speed is a shortened recording: both stay.
      if (!(between < 0 || (isOdd && Math.min(point.margin, margin) < 15))) continue;
      if (point.margin <= margin) points = points.filter((one) => one !== point);
      else {
        isKept = false;
        break;
      }
    }
    if (isKept) points = [...points, first, last].sort((a, b) => a.time - b.time || a.word - b.word);
    low = before();
    high = after();
    if (!low && !high) {
      time = start + length * 1.4;
      continue;
    }
    if (low && high && (high.time - low.time < 3 || high.word - low.word < 4)) break;
    const from = nearest(low, high)!;
    const around = points.filter((point) => Math.abs(point.time - from.time) < 1800);
    let speed = rate;
    if (around.length > 1 && around.at(-1)!.time - around[0]!.time > 60) {
      const measured = (around.at(-1)!.word - around[0]!.word) / (around.at(-1)!.time - around[0]!.time);
      if (measured > 1.2 && measured < 5) speed = measured;
    }
    time = from.time + (target - from.word) / speed;
    if (low && high && low.time < high.time && !(low.time < time && time < high.time)) {
      time = low.time + ((target - low.word) * (high.time - low.time)) / (high.word - low.word);
    }
    // It would run off an end: a shortened recording.
    if (!high && time > duration - 20 && duration - low!.time > 60) time = (low!.time + duration) / 2;
    if (!low && time < 20 && high!.time > 60) time = high!.time / 2;
    if (low && high) {
      // The guesses keep landing on one side: cut the range in two.
      const width = high.time - low.time;
      if (lastWidth && width > lastWidth * 0.5 && width > 20) time = (low.time + high.time) / 2;
      lastWidth = width;
    }
    const wanted = pieceStart(sound, time, time - length * 0.4, length);
    if (heardAt.some((at) => Math.abs(wanted - at) < 0.7)) {
      // It would hear the same thing again.
      if (!hasMoved) {
        hasMoved = true;
        time += length * 0.8;
      } else {
        if (!(low && high && high.time - low.time > 25)) break;
        const gap = widestGap(low.time, high.time, heardAt);
        if (gap.width < length) break;
        time = gap.middle;
      }
    }
  }
  if (low && high && high.time >= low.time && high.time - low.time <= 2 * FARTHEST) {
    return { time: low.time + ((high.time - low.time) * (target - low.word)) / (high.word - low.word), margin: Math.min(low.margin, high.margin) };
  }
  return null;
};

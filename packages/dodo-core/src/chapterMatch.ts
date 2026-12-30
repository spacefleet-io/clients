/**
 * The same place in an ebook and in its audiobook (DODO-SYNC-03). Both list chapters, but rarely the same ones: a
 * recording joins short chapters, leaves out the title page and the licence, and numbers what it holds in its own way.
 * What they share is how long each chapter is, so runs of chapters are paired by length, and by name where names agree.
 */
import type { BookAudio, BookChapter } from "@space/dodo-library-db-definition";
import { foldSearchText } from "@space/shared/fuzzySearch";

/** Places in the text, as shares of it, and the moments of the recording that say the same. Both only grow. */
type Anchor = { share: number; ms: number };
export type ChapterMatch = readonly Anchor[];

type Segment = { start: number; length: number; name: string; number: number | null };
type Group = { text: number; texts: number; sound: number; sounds: number; isNamed: boolean };

/** The most chapters of one version that make one chapter of the other. */
const MAX_JOINED = 8;
/** How far apart two readings of one chapter usually are, as a share of its length, and what that never goes under. */
const USUAL_DRIFT = 0.1;
const LEAST_DRIFT = 0.003;
/** A chapter whose name agrees is the same one, unless its length says something else entirely. */
const MOST_NAMED_COST = 16;
/** Over this share of length out of place, the chapters do not match. */
const MAX_DRIFT = 0.2;
/** Less of the recording than this in matched chapters says nothing of the rest. */
const MIN_COVERED = 0.6;
const ROUNDS = 4;

const CHAPTER_WORD = /^(?:chapter|chap|part|book|section|track|chapitre|partie|livre|piste|hoofdstuk|deel|kapitel|teil|cap[ií]tulo|parte|libro|pista)\b[\s.:]*/iu;
const NUMBER = /^(\d{1,4})(?![\d\p{L}])[\s.:)\-–—]*/u;
const ROMAN = /^([ivxlc]{1,8})(?=$|\s*[.:)\-–—]|\s*$)[\s.:)\-–—]*/iu;
const ROMAN_AFTER_WORD = /^([ivxlc]{1,8})(?![\p{L}\p{N}])[\s.:)\-–—]*/iu;
const DIGITS: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100 };
const romanValue = (roman: string): number =>
  [...roman.toLowerCase()].reduce((sum, letter, index, letters) => sum + (DIGITS[letter]! < (DIGITS[letters[index + 1] ?? ""] ?? 0) ? -DIGITS[letter]! : DIGITS[letter]!), 0);

/** "Chapter IV: The Trap" as 4 and "the trap". */
const readTitle = (title: string): Pick<Segment, "name" | "number"> => {
  const written = title.normalize("NFC").trim();
  const bare = written.replace(CHAPTER_WORD, "");
  const digits = NUMBER.exec(bare);
  const roman = digits ? null : (bare === written ? ROMAN : ROMAN_AFTER_WORD).exec(bare);
  const rest = bare.slice((digits ?? roman)?.[0].length ?? 0);
  return {
    name: foldSearchText(rest).replace(/[^\p{L}\p{N}\p{M}]+/gu, " ").trim(),
    number: digits ? Number(digits[1]) : roman ? romanValue(roman[1]!) : null,
  };
};

/** What lies before the first chapter is one too; a chapter without length is none. */
const segmentsOf = (chapters: readonly { title: string; start: number }[], end: number): Segment[] => {
  const starts = [...(chapters[0]?.start === 0 ? [] : [{ title: "", start: 0 }]), ...chapters];
  return starts.flatMap(({ title, start }, index) => {
    const length = (starts[index + 1]?.start ?? end) - start;
    return length > 0 ? [{ start, length, ...readTitle(title) }] : [];
  });
};

/** What it costs to leave out this share of a version, at its beginning or its end only. */
const skipCost = (share: number) => (share > 0 ? 0.3 + 30 * share : 0);

/** The cheapest way to pair all the chapters, in their order; the ends of either version may stay alone. */
const pair = (texts: readonly Segment[], sounds: readonly Segment[], rate: number): Group[] => {
  const width = sounds.length + 1;
  const costs = new Float64Array((texts.length + 1) * width).fill(Number.POSITIVE_INFINITY);
  const steps = new Array<Group | null>(costs.length).fill(null);
  const textAt = (index: number) => texts[index]?.start ?? 1;
  const soundAt = (index: number) => (sounds[index]?.start ?? sounds.at(-1)!.start + sounds.at(-1)!.length) * rate;
  const [textEnd, soundEnd] = [textAt(texts.length), soundAt(sounds.length)];
  let best = { cost: Number.POSITIVE_INFINITY, at: 0 };

  const tryGroup = (text: number, count: number, sound: number, soundCount: number, before: number) => {
    const [a, b] = [texts[text]!, sounds[sound]!];
    const read = textAt(text + count) - a.start;
    const heard = soundAt(sound + soundCount) - soundAt(sound);
    const drift = Math.abs(read - heard) / (USUAL_DRIFT * Math.max(read, heard) + LEAST_DRIFT);
    const isNamed = a.name !== "" && a.name === b.name;
    let cost = before + (isNamed ? 0.25 * Math.min(drift * drift, MOST_NAMED_COST) - 1 : drift * drift);
    if (!isNamed && a.number !== null && a.number === b.number) cost -= 0.5;
    // Joining chapters always makes lengths agree better: each one must earn it.
    for (let index = text + 1; index < text + count; index++) cost += 0.1 + Math.min(1, texts[index]!.length / 0.01);
    for (let index = sound + 1; index < sound + soundCount; index++) cost += 0.1 + Math.min(1, (sounds[index]!.length * rate) / 0.01);
    const to = (text + count) * width + sound + soundCount;
    if (cost < costs[to]!) {
      costs[to] = cost;
      steps[to] = { text, texts: count, sound, sounds: soundCount, isNamed };
    }
  };

  for (let text = 0; text <= texts.length; text++) {
    for (let sound = 0; sound <= sounds.length; sound++) {
      const at = text * width + sound;
      // One version alone may have a beginning of its own.
      if (text === 0 || sound === 0) {
        const alone = skipCost(textAt(text) - textAt(0)) + skipCost(soundAt(sound) - soundAt(0));
        if (alone < costs[at]!) costs[at] = alone;
      }
      const cost = costs[at]!;
      if (cost === Number.POSITIVE_INFINITY) continue;
      if (text === texts.length || sound === sounds.length) {
        const ended = cost + skipCost(textEnd - textAt(text)) + skipCost(soundEnd - soundAt(sound));
        if (ended < best.cost) best = { cost: ended, at };
        continue;
      }
      for (let count = 1; count <= MAX_JOINED && text + count <= texts.length; count++) tryGroup(text, count, sound, 1, cost);
      for (let count = 2; count <= MAX_JOINED && sound + count <= sounds.length; count++) tryGroup(text, 1, sound, count, cost);
    }
  }
  const groups: Group[] = [];
  for (let step = steps[best.at]; step; step = steps[step.text * width + step.sound]) groups.unshift(step);
  return groups;
};

/** Null when the chapters of the two do not match: only the place in the whole book is left then. */
export const matchChapters = (chapters: readonly BookChapter[], recording: Pick<BookAudio, "chapters" | "durationMs">): ChapterMatch | null => {
  const { durationMs } = recording;
  const texts = segmentsOf(chapters, 1);
  const sounds = segmentsOf(recording.chapters.map(({ title, startMs }) => ({ title, start: startMs })), durationMs);
  if (texts.length < 2 || sounds.length < 2) return null;
  const lengthOf = (segments: readonly Segment[], from: number, count: number) => segments.slice(from, from + count).reduce((sum, { length }) => sum + length, 0);

  // How much text a millisecond says is known only once the parts that one version lacks are set aside.
  let rate = 1 / durationMs;
  let groups: (Group & { read: number; heard: number })[] = [];
  for (let round = 0; round < ROUNDS; round++) {
    groups = pair(texts, sounds, rate).map((group) => ({
      ...group,
      read: lengthOf(texts, group.text, group.texts),
      heard: lengthOf(sounds, group.sound, group.sounds),
    }));
    if (groups.length < 2) return null;
    const next = groups.reduce((sum, { read }) => sum + read, 0) / groups.reduce((sum, { heard }) => sum + heard, 0);
    if (Math.abs(next / rate - 1) < 0.001) break;
    rate = next;
  }
  const heard = groups.reduce((sum, group) => sum + group.heard, 0);
  const drift = groups.reduce((sum, group) => sum + (group.isNamed ? 0 : Math.abs(group.read / rate - group.heard)), 0);
  if (heard < MIN_COVERED * durationMs || drift > MAX_DRIFT * heard) return null;

  const last = groups.at(-1)!;
  return [
    ...groups.map(({ text, sound }) => ({ share: texts[text]!.start, ms: sounds[sound]!.start })),
    { share: texts[last.text]!.start + last.read, ms: sounds[last.sound]!.start + last.heard },
  ];
};

/** What lies outside the chapters both have is told as the nearest end of them. */
const convert = (match: ChapterMatch, from: keyof Anchor, to: keyof Anchor, value: number): number => {
  const next = match.findIndex((anchor) => anchor[from] > value);
  if (next === 0) return match[0]![to];
  if (next < 0) return match.at(-1)![to];
  const [a, b] = [match[next - 1]!, match[next]!];
  return a[to] + ((value - a[from]) / (b[from] - a[from])) * (b[to] - a[to]);
};
export const msOfShare = (match: ChapterMatch, share: number): number => Math.round(convert(match, "share", "ms", share));
export const shareOfMs = (match: ChapterMatch, ms: number): number => convert(match, "ms", "share", ms);

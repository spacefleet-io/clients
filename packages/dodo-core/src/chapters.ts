/** The chapters a text book lists, for finding the same place in its audiobook (DODO-SYNC-03). */
import type { BookChapter } from "@space/dodo-library-db-definition";
import { cleanName } from "./bookInfo";

export const MAX_CHAPTERS = 400;

/** `level` counts from 0: a part of the book, then its chapters, then what they hold. */
export type ListedChapter = BookChapter & { level: number };

/** Sorted, one for each place, without its finest levels when it lists more than a book has chapters. */
export const chapterListOf = (listed: readonly ListedChapter[]): BookChapter[] => {
  let chapters: ListedChapter[] = [];
  for (const chapter of [...listed].sort((a, b) => a.start - b.start)) {
    // "Part One" above "Chapter 1": the place is the chapter's.
    if (chapters.at(-1)?.start === chapter.start) chapters.pop();
    chapters.push(chapter);
  }
  while (chapters.length > MAX_CHAPTERS) {
    const deepest = chapters.reduce((level, chapter) => Math.max(level, chapter.level), 0);
    chapters = deepest === 0 ? [] : chapters.filter(({ level }) => level < deepest);
  }
  return chapters.map(({ title, start }) => ({ title: cleanName(title), start }));
};

/** The share of the book read at `within` (0 to 1) of a section, counted as the reader counts it. */
export const shareAt = (sizes: readonly number[]) => {
  const total = sizes.reduce((sum, size) => sum + size, 0);
  const before: number[] = [];
  let sum = 0;
  for (const size of sizes) {
    before.push(sum);
    sum += size;
  }
  return (section: number, within: number): number => (total > 0 ? (before[section]! + within * sizes[section]!) / total : 0);
};

/** A picture or a line, then what nobody sees, then a letter. A space that keeps words together may be written as two bytes. */
const MARKUP = /(<(?:img|image|svg|video|audio|hr)\b)|<[^<>]*>|&nbsp;|\u00c2\u00a0|\s+|(\S)/gi;
/** Where the first thing a reader would see stands in it from `from` on; its length when there is none. */
export const firstShown = (markup: string, from = 0): number => {
  MARKUP.lastIndex = from;
  for (let found = MARKUP.exec(markup); found; found = MARKUP.exec(markup)) if (found[1] || found[2]) return found.index;
  return markup.length;
};
/** Whether a reader would see anything of it. */
export const showsSomething = (markup: string) => firstShown(markup) < markup.length;

/** The text with one letter for each byte, so that a place in it is a place in the bytes. */
export const bytesAsText = (bytes: Uint8Array): string => new TextDecoder("latin1").decode(bytes);
/** Where what a reader sees of a page of HTML begins. */
export const bodyStartOf = (raw: string): number => {
  const body = /<body\b[^<>]*>/i.exec(raw);
  return body ? body.index + body[0].length : 0;
};

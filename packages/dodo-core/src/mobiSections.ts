/** The sections of a Kindle book as the reader shows them, and the chapters it lists in them. */
import { bodyStartOf, bytesAsText, chapterListOf, firstShown, type ListedChapter, shareAt, showsSomething } from "./chapters";
import { withHtmlSigns } from "./htmlSigns";
import type { MobiPart } from "./mobi";
import { type MobiChapter, type MobiContentsItem, readMobiContents } from "./mobiIndex";

/** What a crafted book may cost, far above any real one. */
const MAX_SECTIONS = 20_000;

export type OlderSections = {
  /** One letter for each byte. */
  raw: string;
  bodyStart: number;
  pieces: { start: number; end: number }[];
};

/** The older form is one run of HTML, cut at its page breaks. */
export const cutOlderText = (text: Uint8Array): OlderSections => {
  const raw = bytesAsText(text);
  const bodyStart = bodyStartOf(raw);
  const pieces: OlderSections["pieces"] = [];
  let start = 0;
  for (const { index, 0: tag } of raw.matchAll(/<\s*(?:mbp:)?pagebreak[^<>]*>/gi)) {
    if (pieces.length === MAX_SECTIONS - 1) break;
    // An empty page joins the next one.
    if (index < bodyStart || !showsSomething(raw.slice(Math.max(start, bodyStart), index))) continue;
    pieces.push({ start, end: index });
    start = index + tag.length;
  }
  if (pieces.length === 0 || showsSomething(raw.slice(Math.max(start, bodyStart)))) pieces.push({ start, end: raw.length });
  else pieces.at(-1)!.end = raw.length;
  return { raw, bodyStart, pieces };
};

/** `text` holds the chapters of the newer form alone. */
export const measureNewerChapters = (part: MobiPart, text: Uint8Array, chapters: readonly MobiChapter[]): { size: number; isLinear: boolean }[] => {
  const sections = chapters.map(({ offset, length, fragments }) => ({
    size: length + fragments.reduce((sum, { length }) => sum + length, 0),
    // A chapter without pieces mostly holds nothing.
    isLinear: fragments.length > 0 || showsSomething(part.decode(text.subarray(offset, offset + length)).replace(/^[^]*?<body\b/i, "<body")),
  }));
  return sections.some(({ isLinear }) => isLinear) ? sections : sections.map(({ size }) => ({ size, isLinear: true }));
};

/** Throws for a damaged table; empty for a book without one, as older files are whose contents are a page of links. */
export const readKindleContents = ({ record, tables }: MobiPart): MobiContentsItem[] => (tables.contents === null ? [] : readMobiContents(record, tables.contents));

const listChapters = (items: readonly MobiContentsItem[], startOf: (item: MobiContentsItem) => number | null) => {
  const listed: ListedChapter[] = [];
  const add = (list: readonly MobiContentsItem[], level: number) => {
    for (const item of list) {
      const start = startOf(item);
      if (start !== null) listed.push({ title: withHtmlSigns(item.label), start, level });
      add(item.children, level + 1);
    }
  };
  add(items, 0);
  return chapterListOf(listed);
};

export const olderChapters = (part: MobiPart, { raw, bodyStart, pieces }: OlderSections) => {
  const share = shareAt(pieces.map(({ start, end }) => end - start));
  return listChapters(readKindleContents(part), ({ position }) => {
    if (position === null || position >= raw.length) return null;
    const index = pieces.findLastIndex(({ start }) => start <= position);
    if (index < 0) return 0;
    const { start, end } = pieces[index]!;
    const isAtTop = position <= firstShown(raw, Math.max(start, bodyStart));
    return share(index, isAtTop ? 0 : Math.min(1, (position - start) / (end - start)));
  });
};

export const newerChapters = (part: MobiPart, text: Uint8Array, chapters: readonly MobiChapter[]) => {
  const sections = measureNewerChapters(part, text, chapters);
  const share = shareAt(sections.map(({ size, isLinear }) => (isLinear ? size : 0)));
  const fragments = chapters.flatMap((chapter, index) => chapter.fragments.map((fragment) => ({ ...fragment, index })));
  const shownFrom = new Map<number, number>();
  /** Where the first thing to see stands in a chapter's fragments, which follow each other in the text. */
  const firstShownIn = (index: number) => {
    let at = shownFrom.get(index);
    if (at === undefined) {
      const { offset } = chapters[index]!.fragments[0]!;
      const last = chapters[index]!.fragments.at(-1)!;
      shownFrom.set(index, (at = offset + firstShown(bytesAsText(text.subarray(offset, last.offset + last.length)))));
    }
    return at;
  };
  return listChapters(readKindleContents(part), ({ target }) => {
    const fragment = target && fragments[target.fragment];
    if (!fragment) return null;
    const within = Math.min(target.offset, fragment.length);
    const isAtTop = fragment.offset + within <= firstShownIn(fragment.index);
    return share(fragment.index, isAtTop ? 0 : (fragment.insertAt + within) / sections[fragment.index]!.size);
  });
};

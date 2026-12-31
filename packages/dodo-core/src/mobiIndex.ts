/**
 * The tables of a Kindle file: its contents, and where the pieces of its chapters are. After foliate-js `mobi.js` at
 * 78914aef4466eb960965702401634c2cb348e9b1 (MIT, licence in `packages/book-reader/vendor/foliate-js/LICENSE`).
 */
import { withHtmlSigns } from "./htmlSigns";
import type { MobiPart } from "./mobi";
import { DamagedMobiError, isNamed, u16, u32, u8 } from "./mobiData";

/** Far above any real book. */
const MAX_ENTRIES = 100_000;
const MAX_VALUES = 1_000_000;
const MAX_LABEL_BYTES = 4096;
const MAX_LEVEL = 100;

export type MobiIndexEntry = { name: string; tags: Map<number, number[]> };
export type MobiIndex = {
  entries: MobiIndexEntry[];
  /** The text a value of an entry points at; empty when there is none. */
  labelAt: (offset: number | undefined) => string;
};

export type MobiContentsItem = {
  label: string;
  /** Where it starts in the text, in the older form. */
  position: number | null;
  /** Its fragment and the offset inside, in the newer one. */
  target: { fragment: number; offset: number } | null;
  children: MobiContentsItem[];
};

/** Seven bits a byte, the last one marked. */
const variableAt = (bytes: Uint8Array, at: number) => {
  let value = 0;
  let next = at;
  for (; next < at + 4; next++) {
    const byte = u8(bytes, next);
    value = (value << 7) | (byte & 0x7f);
    if (byte & 0x80) return { value, next: next + 1 };
  }
  return { value, next };
};

const requireIndex = (record: Uint8Array) => {
  if (!isNamed(record, "INDX")) throw new DamagedMobiError("one of its tables is missing");
  return record;
};

/** `record` gives a record of this book by its number; the table starts at `first`. */
export const readMobiIndex = (record: (index: number) => Uint8Array, first: number): MobiIndex => {
  const head = requireIndex(record(first));
  const numRecords = u32(head, 24);
  const decoder = new TextDecoder(u32(head, 28) === 65001 ? "utf-8" : "windows-1252");
  const described = u32(head, 4);
  if (!isNamed(head, "TAGX", described)) throw new DamagedMobiError("one of its tables has no description");
  const numControlBytes = u32(head, described + 8);
  const tags: { tag: number; perValue: number; mask: number; isEnd: boolean }[] = [];
  for (let at = described + 12; at < described + u32(head, described + 4); at += 4) {
    tags.push({ tag: u8(head, at), perValue: u8(head, at + 1), mask: u8(head, at + 2), isEnd: (u8(head, at + 3) & 1) === 1 });
  }

  const entries: MobiIndexEntry[] = [];
  let numValues = 0;
  const readEntry = (data: Uint8Array, start: number): MobiIndexEntry => {
    const nameEnd = start + 1 + u8(data, start);
    let control = nameEnd;
    let at = nameEnd + numControlBytes;
    // Every length comes before the first value.
    const found: { tag: number; count: number; bytes: number }[] = [];
    for (const { tag, perValue, mask, isEnd } of tags) {
      if (isEnd) {
        control++;
        continue;
      }
      const value = u8(data, control) & mask;
      if (!value) continue;
      const lowest = mask & -mask;
      if (value !== mask || mask === lowest) {
        found.push({ tag, count: (value / lowest) * perValue, bytes: 0 });
        continue;
      }
      const length = variableAt(data, at);
      at = length.next;
      found.push({ tag, count: 0, bytes: length.value });
    }
    const entry: MobiIndexEntry = { name: decoder.decode(data.subarray(start + 1, nameEnd)), tags: new Map() };
    for (const { tag, count, bytes } of found) {
      const values: number[] = [];
      const end = at + bytes;
      while (bytes ? at < end : values.length < count) {
        const { value, next } = variableAt(data, at);
        values.push(value);
        at = next;
        if (++numValues > MAX_VALUES) throw new DamagedMobiError("one of its tables is too large");
      }
      entry.tags.set(tag, values);
    }
    return entry;
  };
  for (let index = 1; index <= numRecords; index++) {
    const data = requireIndex(record(first + index));
    const offsets = u32(data, 20) + 4;
    const count = u32(data, 24);
    if (entries.length + count > MAX_ENTRIES) throw new DamagedMobiError("one of its tables is too large");
    for (let entry = 0; entry < count; entry++) entries.push(readEntry(data, u16(data, offsets + entry * 2)));
  }

  const numLabelRecords = u32(head, 52);
  return {
    entries,
    labelAt: (offset) => {
      if (offset === undefined || offset >>> 16 >= numLabelRecords) return "";
      const labels = record(first + numRecords + 1 + (offset >>> 16));
      const { value, next } = variableAt(labels, offset & 0xffff);
      return decoder.decode(labels.subarray(next, next + Math.min(value, MAX_LABEL_BYTES)));
    },
  };
};

/** The texts the newer form is cut into: its chapters first, then the styles and drawings they use. */
export const readMobiFlows = ({ record, tables }: MobiPart, text: Uint8Array): [chapters: Uint8Array, ...others: Uint8Array[]] => {
  if (tables.flows === null) return [text];
  const table = record(tables.flows);
  const cut = (index: number) => {
    const [start, end] = [u32(table, 12 + index * 8), u32(table, 16 + index * 8)];
    if (!isNamed(table, "FDST") || start > end || end > text.length) throw new DamagedMobiError("its parts do not fit its text");
    return text.subarray(start, end);
  };
  return [cut(0), ...Array.from({ length: Math.min(u32(table, 8), MAX_ENTRIES) - 1 }, (_, index) => cut(index + 1))];
};

/** A chapter of the newer form: `length` bytes at `offset`, then its fragments, each of which belongs inside them. */
export type MobiChapter = {
  offset: number;
  length: number;
  /** `insertAt` counts from the start of the chapter, in the text the fragments before it already grew. */
  fragments: { insertAt: number; offset: number; length: number }[];
};

/** The chapters of the newer form, which take `size` bytes together. */
export const readMobiChapters = ({ record, tables }: MobiPart, size: number): MobiChapter[] => {
  if (tables.skeletons === null) return [{ offset: 0, length: size, fragments: [] }];
  const damaged = () => new DamagedMobiError("one of its chapters is damaged");
  const pieces = tables.fragments === null ? [] : readMobiIndex(record, tables.fragments).entries;
  let used = 0;
  let total = 0;
  const chapters = readMobiIndex(record, tables.skeletons).entries.map(({ tags }) => {
    const [offset, length] = tags.get(6) ?? [];
    const count = tags.get(1)?.[0] ?? 0;
    if (offset === undefined || length === undefined || used + count > pieces.length) throw damaged();
    let end = offset + length;
    const fragments = pieces.slice(used, used + count).map(({ name, tags: about }) => {
      const insertAt = Number(name) - offset;
      const pieceOffset = end;
      const pieceLength = about.get(6)?.[1] ?? Number.NaN;
      if (!(insertAt >= 0 && insertAt <= pieceOffset - offset && pieceLength >= 0)) throw damaged();
      end += pieceLength;
      return { insertAt, offset: pieceOffset, length: pieceLength };
    });
    used += count;
    total += end - offset;
    // Chapters may not share their text: a small file could then ask for endless memory.
    if (end > size || total > size) throw damaged();
    return { offset, length, fragments };
  });
  if (chapters.length === 0) throw new DamagedMobiError("it has no chapter");
  return chapters;
};

/** The table of contents as a tree. */
export const readMobiContents = (record: (index: number) => Uint8Array, first: number): MobiContentsItem[] => {
  const { entries, labelAt } = readMobiIndex(record, first);
  const items = entries.map(({ tags }) => {
    const [fragment, offset] = tags.get(6) ?? [];
    return {
      level: tags.get(4)?.[0] ?? 0,
      parent: tags.get(21)?.[0],
      item: {
        // The format keeps its names as HTML.
        label: withHtmlSigns(labelAt(tags.get(3)?.[0])),
        position: tags.get(1)?.[0] ?? null,
        target: fragment === undefined || offset === undefined ? null : { fragment, offset },
        children: [],
      } as MobiContentsItem,
    };
  });
  const roots: MobiContentsItem[] = [];
  for (const { item, level, parent } of items) {
    const above = parent === undefined ? undefined : items[parent];
    // Always deeper than its parent, so no item can hold itself.
    (above && above.level < level && level <= MAX_LEVEL ? above.item.children : roots).push(item);
  }
  return roots;
};

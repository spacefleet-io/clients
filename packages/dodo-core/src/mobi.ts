/**
 * What a Kindle file (MOBI, AZW, AZW3) holds: what it says about itself, its text, its tables and its pictures. One
 * container has two forms: the older one, a single run of HTML, and since 2011 "KF8", an EPUB in pieces; a file may
 * hold the book in both. After foliate-js `mobi.js` at 78914aef4466eb960965702401634c2cb348e9b1 (MIT, licence in
 * `packages/book-reader/vendor/foliate-js/LICENSE`). A file is untrusted: each size and number it declares is checked.
 */
import { unzlibSync } from "fflate";
import { authorNames, cleanName, isbnOf, LockedBookError, MAX_DESCRIPTION_CHARS, plainText, sortName, type BookInfo } from "./bookInfo";
import { DamagedMobiError, isNamed, u16, u32, u8 } from "./mobiData";
import { textUnpacker, withoutTrailing } from "./mobiText";

/** Far above any real book, whose pictures are not counted here. */
const MAX_TEXT_BYTES = 64 * 1024 * 1024;
const MAX_FONT_BYTES = 32 * 1024 * 1024;
const NONE = 0xffffffff;

/** The main languages of Windows, as the older files write theirs. */
const LANGUAGES: Record<number, string> = {
  1: "ar", 2: "bg", 3: "ca", 4: "zh", 5: "cs", 6: "da", 7: "de", 8: "el", 9: "en", 10: "es", 11: "fi", 12: "fr", 13: "he", 14: "hu", 15: "is",
  16: "it", 17: "ja", 18: "ko", 19: "nl", 20: "no", 21: "pl", 22: "pt", 24: "ro", 25: "ru", 26: "hr", 27: "sk", 29: "sv", 30: "th", 31: "tr",
  33: "id", 34: "uk", 36: "sl", 37: "et", 38: "lv", 39: "lt", 41: "fa", 42: "vi", 45: "eu", 86: "gl",
};

/** The book in one of its two forms. */
export type MobiPart = {
  /** 8 and above is KF8. */
  version: number;
  /** The whole text, whose bytes the tables count. */
  readText: () => Uint8Array;
  decode: (bytes: Uint8Array) => string;
  /** A record by its number in this form. */
  record: (index: number) => Uint8Array;
  /** The values of one kind the file says about the book, as text. */
  about: (kind: number) => string[];
  /** The first record of each table; null without it. Without `flows`, the whole text is chapters. */
  tables: Record<"contents" | "flows" | "fragments" | "skeletons" | "guide", number | null>;
};

export type MobiFile = {
  /** The newer form first. */
  parts: MobiPart[];
  info: BookInfo;
  /** A picture, font or sound by its number, from 0. */
  resource: (index: number) => Uint8Array;
  /** The first of the records after the text that carries this name. */
  namedRecord: (name: string) => Uint8Array | null;
  /** The cover picture as the file holds it (untrusted: decode it with care); null when it has none. */
  readCover: (maxBytes: number) => Uint8Array | null;
};

export const isMobi = (bytes: Uint8Array): boolean => isNamed(bytes, "BOOKMOBI", 60);

/** The file is a list of records. */
const recordsOf = (file: Uint8Array) => {
  const starts = Array.from({ length: u16(file, 76) }, (_, index) => u32(file, 78 + index * 8));
  if (starts.some((start, index) => start > (starts[index + 1] ?? file.length))) throw new DamagedMobiError("its parts are out of order");
  return {
    count: starts.length,
    record: (index: number): Uint8Array => {
      const start = starts[index];
      if (start === undefined) throw new DamagedMobiError("one of its parts is missing");
      return file.subarray(start, starts[index + 1]);
    },
  };
};

const readPart = (record: MobiPart["record"]) => {
  const head = record(0);
  if (!isNamed(head, "MOBI", 16)) throw new DamagedMobiError("its description is missing");
  const end = 16 + u32(head, 20);
  /** Older headers are shorter. */
  const field = (at: number, missing = NONE) => (at + 4 <= end ? u32(head, at) : missing);
  const table = (at: number) => {
    const first = field(at);
    return first === NONE ? null : first;
  };
  // 1 and 2 are the two locks of Amazon's own shop.
  if (u16(head, 12)) throw new LockedBookError("amazon");

  const decoder = new TextDecoder(u32(head, 28) === 65001 ? "utf-8" : "windows-1252");
  const version = u32(head, 36);
  const said = new Map<number, Uint8Array[]>();
  if (field(128, 0) & 0x40 && isNamed(head, "EXTH", end)) {
    for (let at = end + 12, left = u32(head, end + 8); left > 0 && at + 8 <= head.length; left--) {
      const length = u32(head, at + 4);
      if (length < 8) break;
      const kind = u32(head, at);
      const values = said.get(kind) ?? [];
      values.push(head.subarray(at + 8, at + length));
      said.set(kind, values);
      at += length;
    }
  }

  const part: MobiPart = {
    version,
    readText: () => {
      const unpack = textUnpacker(u16(head, 0), record, { first: field(112), count: field(116, 0) });
      const flags = field(240, 0);
      const pieces: Uint8Array[] = [];
      let size = 0;
      for (let index = 1; index <= u16(head, 8); index++) {
        const piece = unpack(withoutTrailing(record(index), flags));
        size += piece.length;
        if (size > MAX_TEXT_BYTES) throw new DamagedMobiError("its text is too large");
        pieces.push(piece);
      }
      if (size === 0) throw new DamagedMobiError("it has no text");
      const text = new Uint8Array(size);
      size = 0;
      for (const piece of pieces) {
        text.set(piece, size);
        size += piece.length;
      }
      return text;
    },
    decode: (bytes) => decoder.decode(bytes),
    record,
    about: (kind) => (said.get(kind) ?? []).map((value) => decoder.decode(value)),
    tables: version < 8
      ? { contents: table(244), flows: null, fragments: null, skeletons: null, guide: null }
      : { contents: table(244), flows: field(196, 0) > 1 ? table(192) : null, fragments: table(248), skeletons: table(252), guide: table(260) },
  };
  const title = head.subarray(field(84, 0), field(84, 0) + field(88, 0));
  return {
    part,
    /** A value the file gives as a number; null without one. */
    numberOf: (kind: number) => {
      const value = said.get(kind)?.[0];
      const number = value?.length === 4 ? u32(value, 0) : NONE;
      return number === NONE ? null : number;
    },
    name: decoder.decode(title),
    language: end >= 96 ? LANGUAGES[u8(head, 95)] ?? null : null,
    firstResource: field(108),
  };
};

const readInfo = (part: MobiPart, name: string, language: string | null): BookInfo => {
  const named = (kind: number) => part.about(kind).map((value) => cleanName(plainText(value.slice(0, MAX_DESCRIPTION_CHARS)))).filter(Boolean);
  const authors = authorNames(named(100));
  const year = Number(/(?:^|\D)(\d{4})(?!\d)/.exec(named(106)[0] ?? "")?.[1] ?? 0);
  return {
    title: named(503)[0] ?? (cleanName(name) || null),
    sortTitle: null,
    authors,
    sortAuthor: authors[0] ? sortName(authors[0]) : "",
    series: null,
    language: named(524).find((code) => /^[a-z]{2,3}(-[a-z\d]{1,8})*$/i.test(code)) ?? language,
    publisher: named(101)[0] ?? null,
    publishedYear: year >= 1000 ? year : null,
    isbn: named(104).map(isbnOf).find(Boolean) ?? null,
    description: plainText((part.about(103)[0] ?? "").slice(0, MAX_DESCRIPTION_CHARS)) || null,
  };
};

/** Fonts are packed, and their first bytes mixed with a key the file gives. */
const unpackFont = (record: Uint8Array): Uint8Array => {
  const size = u32(record, 4);
  const flags = u32(record, 8);
  const data = record.slice(u32(record, 12));
  if (flags & 2) {
    const key = record.subarray(u32(record, 20), u32(record, 20) + u32(record, 16));
    const mixed = Math.min(key.length === 16 ? 1024 : 1040, data.length);
    if (key.length) for (let index = 0; index < mixed; index++) data[index]! ^= key[index % key.length]!;
  }
  if (!(flags & 1)) return data;
  if (size > MAX_FONT_BYTES) throw new DamagedMobiError("one of its fonts is too large");
  return unzlibSync(data, { out: new Uint8Array(size) });
};

/** Throws `LockedBookError` or `DamagedMobiError`. The bytes must be those of a file `isMobi` knows. */
export const openMobi = (file: Uint8Array): MobiFile => {
  const { count, record } = recordsOf(file);
  const first = readPart(record);
  const parts = [first.part];
  const newer = first.numberOf(121);
  if (first.part.version < 8 && newer !== null) {
    try {
      parts.unshift(readPart((index) => record(newer + index)).part);
    } catch (error) {
      if (error instanceof LockedBookError) throw error;
      // The older form still reads.
    }
  }
  // Also those of the newer form: both share one list, counted from the start of the file.
  const resource = (index: number): Uint8Array => {
    const bytes = record(first.firstResource + index);
    if (isNamed(bytes, "FONT")) return unpackFont(bytes);
    return isNamed(bytes, "VIDE") || isNamed(bytes, "AUDI") ? bytes.subarray(12) : bytes;
  };
  return {
    parts,
    info: readInfo(first.part, first.name, first.language),
    resource,
    namedRecord: (name) => {
      for (let index = first.firstResource; index < count; index++) if (isNamed(record(index), name)) return record(index);
      return null;
    },
    readCover: (maxBytes) => {
      const index = first.numberOf(201) ?? first.numberOf(202);
      if (index === null) return null;
      try {
        const picture = resource(index);
        return picture.length && picture.length <= maxBytes ? picture : null;
      } catch {
        return null;
      }
    },
  };
};

/** What `open` makes of the newer form of the book, or of the older one when that is damaged. */
export const fromBestPart = <Opened>({ parts }: MobiFile, open: (part: MobiPart) => Opened): Opened => {
  let damage: unknown;
  for (const part of parts) {
    try {
      return open(part);
    } catch (error) {
      damage ??= error;
    }
  }
  throw damage;
};

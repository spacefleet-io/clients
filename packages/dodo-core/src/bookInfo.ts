/** What every kind of book file is read into, and how its own words are cleaned (DODO-FMT-01, DODO-FMT-03). */

/** Who locked a file; `password` when it opens with one, `unknown` when the file does not say. */
export const BOOK_LOCKS = ["adobe", "amazon", "apple", "audible", "kobo", "lcp", "password", "unknown"] as const;
export type BookLock = (typeof BOOK_LOCKS)[number];

/** DODO-FMT-03: the shop locked the file, so Dodo does not import it. */
export class LockedBookError extends Error {
  constructor(readonly lock: BookLock) {
    super(`locked_book: ${lock}`);
    this.name = "LockedBookError";
  }
}

const LOCKED = new RegExp(`^locked_book: (${BOOK_LOCKS.join("|")})$`);

/** Who locked the book an import failed on, from the failure's kept text; null for another failure. */
export const bookLockOf = (error: string): BookLock | null => (LOCKED.exec(error)?.[1] as BookLock | undefined) ?? null;

export type BookSeries = { title: string; position: number | null };

/** A book's own description of itself; null or empty where the file says nothing. */
export type BookInfo = {
  title: string | null;
  /** The title as its publisher sorts it ("Tempest, The"). */
  sortTitle: string | null;
  authors: string[];
  /** The first author as lists sort it ("Verne, Jules"); empty without an author. */
  sortAuthor: string;
  series: BookSeries | null;
  language: string | null;
  publisher: string | null;
  publishedYear: number | null;
  isbn: string | null;
  /** Plain text. */
  description: string | null;
};

/** Far above any real description; `plainText` takes quadratic time on a hostile one. */
export const MAX_DESCRIPTION_CHARS = 20_000;
const MAX_NAME_CHARS = 500;

/** A name of one line: some files hold line breaks, or a whole page, where a title belongs. */
export const cleanName = (text: string): string => text.replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, MAX_NAME_CHARS);

/** A description, which is often HTML, as text; also a name with its letters written as numbers. */
export const plainText = (html: string): string =>
  html
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6])\s*>/gi, "\n")
    .replace(/<\/?[a-z!][^>]*>/gi, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(?:x([\da-f]{1,6})|(\d{1,7}));/gi, (written, hex: string | undefined, decimal: string) => {
      const code = hex ? Number.parseInt(hex, 16) : Number(decimal);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : written;
    })
    .replace(/&amp;/g, "&")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** "Jules Verne" as "Verne, Jules"; a name already written that way, or of one word, stays as it is. */
export const sortName = (name: string): string => {
  const words = name.split(" ");
  return name.includes(",") || words.length < 2 ? name : `${words.at(-1)}, ${words.slice(0, -1).join(" ")}`;
};

/** The digits of a valid ISBN-10 or ISBN-13, or null. */
export const isbnOf = (value: string): string | null => {
  const digits = value.replace(/^urn:isbn:|^isbn:?/i, "").replace(/[\s-]/g, "").toUpperCase();
  if (/^97[89]\d{10}$/.test(digits)) {
    const sum = [...digits].reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1), 0);
    return sum % 10 === 0 ? digits : null;
  }
  if (/^\d{9}[\dX]$/.test(digits)) {
    const sum = [...digits].reduce((total, digit, index) => total + (digit === "X" ? 10 : Number(digit)) * (10 - index), 0);
    return sum % 11 === 0 ? digits : null;
  }
  return null;
};

/** The two-letter code of the languages files also name in three letters, or in a word. */
export const LANGUAGE_CODES: Readonly<Record<string, string>> = {
  eng: "en", english: "en", fre: "fr", fra: "fr", french: "fr", français: "fr", dut: "nl", nld: "nl", dutch: "nl", nederlands: "nl",
  ger: "de", deu: "de", german: "de", deutsch: "de", spa: "es", spanish: "es", español: "es", ita: "it", italian: "it", italiano: "it",
  por: "pt", portuguese: "pt", português: "pt", pol: "pl", polish: "pl", rus: "ru", russian: "ru", swe: "sv", dan: "da", nor: "no", fin: "fi",
  jpn: "ja", japanese: "ja", chi: "zh", zho: "zh", chinese: "zh", kor: "ko", korean: "ko", lat: "la", ara: "ar", tur: "tr",
};

/** "en-GB", "eng" and "en" are one language; null when nothing is written. */
export const languageCode = (language: string): string | null => {
  const code = language.trim().split(/[-_]/)[0]!.toLowerCase();
  return LANGUAGE_CODES[code] ?? (code || null);
};

/** What every kind of book file is read into, and how its own words are cleaned (DODO-FMT-01, DODO-FMT-03). */
import { findMediaLanguage } from "@space/shared/media-languages";
import { withoutGarbledLetters, withoutMarkdown } from "./descriptionText";
import { withHtmlSigns } from "./htmlSigns";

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

/** A volume's place in its series, as a file writes it. */
export const positionOf = (value: string): number | null => {
  const position = Number.parseFloat(value);
  return Number.isFinite(position) && position >= 0 ? position : null;
};

/** Far above any real description; `plainText` takes quadratic time on a hostile one. */
export const MAX_DESCRIPTION_CHARS = 20_000;
const MAX_NAME_CHARS = 500;

/** A name of one line: some files hold line breaks, or a whole page, where a title belongs. */
export const cleanName = (text: string): string => text.replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, MAX_NAME_CHARS);

/** A description, which is often HTML, as text; also a name with its letters written as numbers. */
export const plainText = (html: string): string =>
  withHtmlSigns(
    html
      .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, "")
      .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6])\s*>/gi, "\n")
      .replace(/<\/?[a-z!][^>]*>/gi, "")
  )
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** What a file says its book is about. Some copies begin it with the word "SUMMARY:". */
export const descriptionOf = (html: string): string | null =>
  withoutMarkdown(plainText(withoutGarbledLetters(html.slice(0, MAX_DESCRIPTION_CHARS)))).replace(/^summary:\s*/i, "") || null;

/** A name whose spaces were written as underscores: "Le_Tour_du_monde" is "Le Tour du monde". */
export const spacedName = (text: string): string => {
  const name = cleanName(text);
  return name.includes(" ") ? name : cleanName(name.replace(/_/g, " ")) || name;
};

/** A file's name as a title, without its ending. */
export const titleOfFile = (name: string): string => spacedName(name.replace(/\.[^.]+$/, "")) || name;

/** What a program writes when it knows no author, some in the user's language; or the address of the site a file came from. */
const NO_AUTHOR = /^(unknown|author|admin(istrator)?|user|owner|anonymous|inconnu(e|\(e\))?|unbekannt|onbekend|desconocido|https?:\/\/\S*)$/i;
const hasSpace = (name: string) => name.includes(" ");

const namesIn = (entry: string): string[] => {
  // Some files write a letter as HTML twice over ("J&auml;gare").
  const written = cleanName(withHtmlSigns(entry).normalize("NFC"));
  return written.split(/[;|]/).flatMap((part) => {
    // "Arnold Smith [Smith, Arnold]" gives the sorting form too.
    const people = part.replace(/\s*\[[^\]]*\]\s*$/, "");
    // "Paul and Sarah Edwards" and "Simon & Schuster" are left whole: a part of one word is not a full name.
    const joined = people.split(/\s(?:&|and|et|und|en)\s/i).map(cleanName);
    return (joined.every(hasSpace) ? joined : [people]).flatMap((some) => {
      const names = some.split(",").map(cleanName).filter(Boolean);
      // "de la Cruz, Juana Inés" begins with a small word: a last name written first.
      return names.length > 1 && names.every(hasSpace) && !/^\p{Ll}/u.test(names[0]!) ? names : [names.join(", ")];
    });
  });
};

/** The people a file names, each once. One entry may hold several; "Verne, Jules" is one person, "Jules Verne, Mary Shelley" are two. */
export const authorNames = (entries: readonly string[]): string[] => [...new Set(entries.flatMap(namesIn))].filter((name) => name && !NO_AUTHOR.test(name));

/** `info`, with what it does not say taken from `other`. */
export const withMissingFrom = (info: BookInfo, other: BookInfo): BookInfo => ({
  ...(info.title ? { title: info.title, sortTitle: info.sortTitle } : { title: other.title, sortTitle: other.sortTitle }),
  ...(info.authors.length > 0 ? { authors: info.authors, sortAuthor: info.sortAuthor } : { authors: other.authors, sortAuthor: other.sortAuthor }),
  series: info.series ?? other.series,
  language: info.language && languageCode(info.language) ? info.language : other.language,
  publisher: info.publisher ?? other.publisher,
  publishedYear: info.publishedYear ?? other.publishedYear,
  isbn: info.isbn ?? other.isbn,
  description: info.description ?? other.description,
});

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

/** Undetermined, several, uncoded and none. */
const NO_LANGUAGE = /^(und|mul|mis|zxx|xx)$/;

/** "en-GB", "eng" and "en" are one language; null when none is named, as by "und" or by a damaged file's "sF". */
export const languageCode = (language: string): string | null => {
  const code = language.trim().split(/[-_]/)[0]!.toLowerCase();
  if (LANGUAGE_CODES[code]) return LANGUAGE_CODES[code];
  return !NO_LANGUAGE.test(code) && (findMediaLanguage(code) || /^[a-z]{3}$/.test(code)) ? code : null;
};

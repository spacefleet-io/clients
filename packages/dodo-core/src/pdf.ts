/** What a PDF says about itself, made into what the library keeps (DODO-FMT-06). */
import { cleanName, sortName, type BookInfo } from "./bookInfo";
import type { BookFileSource } from "./zip";

/** The file's own words, untrusted, as the PDF page of `@space/book-reader` finds them. */
export type PdfDetails = {
  /** The best first. */
  titles: string[];
  /** One entry may name several people. */
  authors: string[];
  language: string | null;
};

/** What the program that made the file wrote there: a file name, or the program's own words. */
const NO_TITLE = /^(untitled|unknown|title|document\d*|microsoft (word|powerpoint) - .*|.*\.(docx?|rtf|odt|pdf|indd|qxd|tex|dvi|ps|p65|pages|pptx?|wpd))$/i;
const NO_AUTHOR = /^(unknown|author|admin(istrator)?|user|owner|anonymous)$/i;

/** "Verne, Jules" is one person; "Jules Verne, Mary Shelley" are two. */
const namesIn = (entry: string): string[] =>
  entry.split(/;|&|\s(?:and|et|und|en)\s/i).flatMap((part) => {
    const names = part.split(",").map(cleanName).filter(Boolean);
    return names.length > 1 && names.every((name) => name.includes(" ")) ? names : [names.join(", ")];
  });

export const pdfBookInfo = ({ titles, authors, language }: PdfDetails): BookInfo => {
  const people = [...new Set(authors.flatMap((entry) => namesIn(cleanName(entry))))].filter((name) => name && !NO_AUTHOR.test(name));
  return {
    title: titles.map(cleanName).find((title) => title && !NO_TITLE.test(title)) ?? null,
    sortTitle: null,
    authors: people,
    sortAuthor: people[0] ? sortName(people[0]) : "",
    series: null,
    language: language && /^[a-z]{2,3}(-[a-z\d]{1,8})*$/i.test(language.trim()) ? language.trim() : null,
    publisher: null,
    publishedYear: null,
    isbn: null,
    description: null,
  };
};

/** Readers take a file that begins a little late, and so does pdf.js. */
const HEADER_WITHIN_BYTES = 1024;

const includesAscii = (bytes: Uint8Array, text: string): boolean => {
  const first = text.charCodeAt(0);
  for (let at = bytes.indexOf(first); at !== -1; at = bytes.indexOf(first, at + 1)) {
    let length = 1;
    while (length < text.length && bytes[at + length] === text.charCodeAt(length)) length++;
    if (length === text.length) return true;
  }
  return false;
};

export const isPdf = (bytes: Uint8Array): boolean => includesAscii(bytes.subarray(0, HEADER_WITHIN_BYTES), "%PDF-");

const ADOBE_LOCK = "EBX_HANDLER";
const SEARCH_PART_BYTES = 1024 * 1024;

/** Whether a PDF locked by a shop's app names Adobe's lock, which may stand anywhere in the file. */
export const isAdobeLocked = async ({ size, read }: BookFileSource): Promise<boolean> => {
  // Each part begins with the end of the last one, where the name may be cut.
  for (let at = 0; at < size; at += SEARCH_PART_BYTES - ADOBE_LOCK.length) {
    if (includesAscii(await read(at, Math.min(SEARCH_PART_BYTES, size - at)), ADOBE_LOCK)) return true;
  }
  return false;
};

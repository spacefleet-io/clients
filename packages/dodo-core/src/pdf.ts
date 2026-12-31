/** What a PDF says about itself, made into what the library keeps (DODO-FMT-06). */
import { authorNames, cleanName, languageCode, sortName, type BookInfo } from "./bookInfo";
import type { BookFileSource } from "./zip";

/** The file's own words, untrusted, as the PDF page of `@space/book-reader` finds them. */
export type PdfDetails = {
  /** The best first. */
  titles: string[];
  /** One entry may name several people. */
  authors: string[];
  /** What made the file: a converter may name itself as the author. */
  programs?: string[];
  language: string | null;
};

/** What the program that made the file wrote there: a file name, or the program's own words; or the address of the site it came from. */
const NO_TITLE = /^(untitled|unknown|title|document\d*|microsoft (word|powerpoint) - .*|https?:\/\/\S*|.*\.(docx?|book|fm|rtf|odt|pdf|indd|qxd|tex|dvi|ps|p65|pages|pptx?|wpd))$/i;

export const pdfBookInfo = ({ titles, authors, programs = [], language }: PdfDetails): BookInfo => {
  const people = authorNames(authors.filter((author) => !programs.includes(author)));
  return {
    title: titles.map(cleanName).find((title) => title && !NO_TITLE.test(title)) ?? null,
    sortTitle: null,
    authors: people,
    sortAuthor: people[0] ? sortName(people[0]) : "",
    series: null,
    language: language && /^[a-z]{2,3}(-[a-z\d]{1,8})*$/i.test(language.trim()) && languageCode(language) ? language.trim() : null,
    publisher: null,
    publishedYear: null,
    isbn: null,
    description: null,
  };
};

/** Readers take a file that begins a little late, and so does pdf.js. */
export const PDF_HEAD_BYTES = 1024;

const includesAscii = (bytes: Uint8Array, text: string): boolean => {
  const first = text.charCodeAt(0);
  for (let at = bytes.indexOf(first); at !== -1; at = bytes.indexOf(first, at + 1)) {
    let length = 1;
    while (length < text.length && bytes[at + length] === text.charCodeAt(length)) length++;
    if (length === text.length) return true;
  }
  return false;
};

export const isPdf = (bytes: Uint8Array): boolean => includesAscii(bytes.subarray(0, PDF_HEAD_BYTES), "%PDF-");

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

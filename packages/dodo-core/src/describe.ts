/** What a book file says about itself, for its import: the same on a computer and in a phone's reader page (DODO-ADD-02). */
import { COVER_MAX_BYTES, type CoverCopies } from "@space/shared/coverPicture";
import type { BookChapter, BookFormat, BookKind, ComicPageList } from "@space/dodo-library-db-definition";
import type { BookInfo } from "./bookInfo";
import { withinCaps } from "./cover";
import { type Comic, openCbz } from "./comic";
import { NotAnEpubError, openEpub } from "./epub";
import { fromBestPart, isMobi, openMobi } from "./mobi";
import { readMobiChapters, readMobiFlows } from "./mobiIndex";
import { cutOlderText, newerChapters, olderChapters } from "./mobiSections";
import { sampleOf, samplePlaces, writtenLanguage } from "./textLanguage";
import type { BookFileSource } from "./zip";

export type BookDescription = { format: BookFormat; kind: BookKind; info: BookInfo; chapters: BookChapter[]; pageList: ComicPageList | null; cover: CoverCopies | null };

export type DescribedBook = {
  format: BookFormat;
  /** Where the library shows it (DODO-LIB-01). */
  kind: BookKind;
  info: BookInfo;
  /** Where the chapters it lists start; none for a book whose list is missing or damaged. */
  chapters: BookChapter[];
  /** Where the pages of a comic are in its file, for the kinds that say so nowhere in one place (DODO-READ-14). */
  pageList: ComicPageList | null;
  /** The picture as the file holds it; rejects for one no app should decode. */
  readCover: () => Promise<Uint8Array | null>;
};

/** Up to the name that marks a Kindle file. */
const HEAD_BYTES = 68;

export const describeComic = ({ info, kind, readCover }: Comic, format: "cbz" | "cbr", pageList: ComicPageList | null): DescribedBook => ({
  format,
  kind,
  info,
  chapters: [],
  pageList,
  readCover: async () => withinCaps(await readCover(COVER_MAX_BYTES)),
});

const describeZip = async (source: BookFileSource): Promise<DescribedBook> => {
  try {
    const { info, readCover, readChapters } = await openEpub(source);
    return { format: "epub", kind: "book", info, chapters: await readChapters(), pageList: null, readCover: async () => withinCaps(await readCover(COVER_MAX_BYTES)) };
  } catch (error) {
    const comic = error instanceof NotAnEpubError ? await openCbz(source) : null;
    if (comic) return describeComic(comic, "cbz", null);
    throw error;
  }
};

/**
 * An EPUB, a CBZ or a Kindle book, known by its content; a PDF and a CBR need the engines of `@space/book-reader`. Throws
 * `LockedBookError` for a locked one, and refuses one the reader could not open.
 */
export const describeBook = async (source: BookFileSource): Promise<DescribedBook> => {
  if (!isMobi(await source.read(0, HEAD_BYTES))) return describeZip(source);
  const mobi = openMobi(await source.read(0, source.size));
  const { chapters, samples } = fromBestPart(mobi, (part) => {
    let text = part.readText();
    let list: () => BookChapter[] = () => olderChapters(part, cutOlderText(text));
    if (part.version >= 8) {
      [text] = readMobiFlows(part, text);
      const sections = readMobiChapters(part, text.length);
      list = () => newerChapters(part, text, sections);
    }
    const samples = samplePlaces.map((share) => sampleOf(text.length, share, (from, to) => part.decode(text.subarray(from, to))));
    try {
      return { chapters: list(), samples };
    } catch {
      // The reader opens a book whose table of contents is damaged too.
      return { chapters: [], samples };
    }
  });
  return {
    // The older form comes last; an AZW3 file holds the newer one alone.
    format: mobi.parts.at(-1)!.version >= 8 ? "azw3" : "mobi",
    kind: "book",
    info: { ...mobi.info, language: await writtenLanguage(mobi.info.language, samples) },
    chapters,
    pageList: null,
    readCover: async () => withinCaps(mobi.readCover(COVER_MAX_BYTES)),
  };
};

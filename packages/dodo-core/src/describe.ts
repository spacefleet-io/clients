/** What a book file says about itself, for its import: the same on a computer and in a phone's reader page (DODO-ADD-02). */
import { COVER_MAX_BYTES, type CoverCopies } from "@space/shared/coverPicture";
import type { BookChapter } from "@space/dodo-library-db-definition";
import type { BookInfo } from "./bookInfo";
import { withinCaps } from "./cover";
import { openEpub } from "./epub";
import { fromBestPart, isMobi, openMobi } from "./mobi";
import { readMobiChapters, readMobiFlows } from "./mobiIndex";
import { cutOlderText, newerChapters, olderChapters } from "./mobiSections";
import type { ReaderFormat } from "./reading";
import type { BookFileSource } from "./zip";

export type BookDescription = { format: ReaderFormat; info: BookInfo; chapters: BookChapter[]; cover: CoverCopies | null };

export type DescribedBook = {
  format: ReaderFormat;
  info: BookInfo;
  /** Where the chapters it lists start; none for a book whose list is missing or damaged. */
  chapters: BookChapter[];
  /** The picture as the file holds it; rejects for one no app should decode. */
  readCover: () => Promise<Uint8Array | null>;
};

/** Up to the name that marks a Kindle file. */
const HEAD_BYTES = 68;

/**
 * An EPUB or a Kindle book, known by its content; a PDF needs the engine of `@space/book-reader`. Throws
 * `LockedBookError` for a locked one, and refuses one the reader could not open.
 */
export const describeBook = async (source: BookFileSource): Promise<DescribedBook> => {
  if (!isMobi(await source.read(0, HEAD_BYTES))) {
    const { info, readCover, readChapters } = await openEpub(source);
    return { format: "epub", info, chapters: await readChapters(), readCover: async () => withinCaps(await readCover(COVER_MAX_BYTES)) };
  }
  const mobi = openMobi(await source.read(0, source.size));
  const chapters = fromBestPart(mobi, (part) => {
    const text = part.readText();
    let list: () => BookChapter[] = () => olderChapters(part, cutOlderText(text));
    if (part.version >= 8) {
      const [shown] = readMobiFlows(part, text);
      const sections = readMobiChapters(part, shown.length);
      list = () => newerChapters(part, shown, sections);
    }
    try {
      return list();
    } catch {
      // The reader opens a book whose table of contents is damaged too.
      return [];
    }
  });
  return {
    // The older form comes last; an AZW3 file holds the newer one alone.
    format: mobi.parts.at(-1)!.version >= 8 ? "azw3" : "mobi",
    info: mobi.info,
    chapters,
    readCover: async () => withinCaps(mobi.readCover(COVER_MAX_BYTES)),
  };
};

/**
 * A comic is an archive of pictures, one per page. What its own ComicInfo.xml says about it, else its file's name
 * (DODO-FMT-10). The archive is untrusted, and only the parts asked for are read.
 */
import type { BookKind } from "@space/dodo-library-db-definition";
import { cleanName, descriptionOf, isbnOf, languageCode, LockedBookError, positionOf, sortName, type BookInfo } from "./bookInfo";
import { FIRST_YEAR } from "./comicName";
import { attribute, child, children, MAX_XML_BYTES, parseXml, textOf, type XmlNode } from "./xml";
import { NotAZipError, openZip, type BookFileSource, type ZipReader } from "./zip";

export { pictureSize } from "@space/shared/coverPicture";

export type ComicArchive = Pick<ZipReader, "names" | "read" | "isLocked">;

export type Comic = {
  /** The pictures' names in the archive, in the order they are read. */
  pages: string[];
  info: BookInfo;
  /** Manga when the file says so. */
  kind: BookKind;
  /** The file says it is read from right to left. */
  rightToLeft: boolean;
  /** The picture of a page as the file holds it. */
  readPage: (name: string, maxBytes: number) => Promise<Uint8Array | null>;
  readCover: (maxBytes: number) => Promise<Uint8Array | null>;
};

const PICTURE = /\.(jpe?g|png|webp|gif|avif)$/i;
/** Folders, and what macOS and Windows leave beside the pages. */
const LEFT_OUT = /\/$|(^|\/)(__MACOSX\/|\.|thumbs\.db$)/i;
const DETAILS = /(^|\/)comicinfo\.xml$/i;

const partsOf = (text: string) => text.toLowerCase().split(/(\d+)/);

/** Text as people sort it, 2 before 10, the same on every device: a language's own rules would differ. */
const compareText = (a: string, b: string): number => {
  const left = partsOf(a);
  const right = partsOf(b);
  for (let at = 0; at < Math.min(left.length, right.length); at += 1) {
    if (left[at] === right[at]) continue;
    // Every second part is a number, compared by its digits: some are too long for a number.
    const [x, y] = at % 2 ? [left[at]!.replace(/^0+/, ""), right[at]!.replace(/^0+/, "")] : [left[at]!, right[at]!];
    if (at % 2 && x.length !== y.length) return x.length - y.length;
    // A number goes before a letter: "page" ends where "page 1" goes on.
    if (x !== y) return x < y ? -1 : 1;
  }
  return left.length - right.length;
};

/** Folder by folder; the pictures of a folder go before those of the folders in it. */
const comparePages = (a: string, b: string): number => {
  const left = a.replace(PICTURE, "").split("/");
  const right = b.replace(PICTURE, "").split("/");
  for (let at = 0; at < Math.min(left.length, right.length); at += 1) {
    const isFile = Number(at === right.length - 1) - Number(at === left.length - 1);
    const order = isFile || compareText(left[at]!, right[at]!);
    if (order) return order;
  }
  return a < b ? -1 : 1;
};

export const isComicPage = (name: string): boolean => PICTURE.test(name) && !LEFT_OUT.test(name);
const comicPages = (names: readonly string[]): string[] => names.filter(isComicPage).sort(comparePages);

const detailsOf = async ({ names, read }: ComicArchive): Promise<XmlNode | undefined> => {
  const name = names.find((name) => DETAILS.test(name) && !LEFT_OUT.test(name));
  if (!name) return undefined;
  try {
    return child(parseXml((await read(name, MAX_XML_BYTES))!), "ComicInfo");
  } catch {
    // Damaged details cost the comic nothing else.
    return undefined;
  }
};

const peopleOf = (...fields: string[]): string[] => [...new Set(fields.flatMap((field) => field.split(",")).map(cleanName).filter(Boolean))];

const infoOf = (details: XmlNode | undefined): BookInfo => {
  const said = (name: string) => cleanName(textOf(child(details, name)));
  const volume = positionOf(said("Volume"));
  const series = said("Series");
  const authors = peopleOf(said("Writer"), said("Penciller"));
  const year = Number(/^\d{4}$/.exec(said("Year"))?.[0] ?? 0);
  const summary = child(details, "Summary")?.["#text"];
  return {
    title: said("Title") || null,
    sortTitle: null,
    authors,
    sortAuthor: authors[0] ? sortName(authors[0]) : "",
    series: series ? { title: series, position: positionOf(said("Number")) ?? (volume !== null && volume < FIRST_YEAR ? volume : null) } : null,
    language: languageCode(said("LanguageISO")),
    publisher: said("Publisher") || null,
    publishedYear: year >= FIRST_YEAR ? year : null,
    isbn: isbnOf(said("GTIN")),
    description: typeof summary === "string" ? descriptionOf(summary) : null,
  };
};

/** The page its details mark as the front, counted as they count: in the order of the archive's names. */
const coverOf = (pages: readonly string[], details: XmlNode | undefined): string => {
  const front = children(child(details, "Pages"), "Page").find((page) => attribute(page, "Type") === "FrontCover");
  return pages[Number(attribute(front, "Image") || 0)] ?? pages[0]!;
};

/** Null for an archive that is no comic: most of its files must be pictures. Throws `LockedBookError` for one that asks for a password. */
export const openComic = async (archive: ComicArchive): Promise<Comic | null> => {
  const pages = comicPages(archive.names);
  const files = archive.names.filter((name) => !LEFT_OUT.test(name) && !DETAILS.test(name));
  if (pages.length * 2 <= files.length) return null;
  if (pages.some(archive.isLocked)) throw new LockedBookError("password");
  const details = await detailsOf(archive);
  const manga = textOf(child(details, "Manga")).toLowerCase();
  const cover = coverOf(pages, details);
  return {
    pages,
    info: infoOf(details),
    kind: manga === "yes" || manga === "yesandrighttoleft" ? "manga" : "comic",
    rightToLeft: manga === "yesandrighttoleft",
    readPage: archive.read,
    readCover: (maxBytes) => archive.read(cover, maxBytes),
  };
};

/** Null for a file that is no ZIP of pictures. */
export const openCbz = async (source: BookFileSource): Promise<Comic | null> => {
  try {
    return await openComic(await openZip(source));
  } catch (error) {
    if (error instanceof NotAZipError) return null;
    throw error;
  }
};

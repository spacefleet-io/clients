/**
 * What an EPUB file says about itself, and whether its shop locked it (DODO-FMT-01, DODO-FMT-03). Reads EPUB 2 and 3.
 * The words of the errors here are what `importFailureReason` (`@space/shared/importFailure`) classes them by.
 */
import { XMLParser } from "fast-xml-parser";
import { DamagedZipError, LockedZipEntryError, NotAZipError, openZip, type BookFileSource, type ZipReader } from "./zip";

/** Who locked a file; `unknown` when the file does not say. */
export const BOOK_LOCKS = ["adobe", "apple", "kobo", "lcp", "unknown"] as const;
export type BookLock = (typeof BOOK_LOCKS)[number];

/** DODO-FMT-03: the shop locked the file, so Dodo does not import it. */
export class LockedBookError extends Error {
  constructor(readonly lock: BookLock) {
    super(`locked_book: ${lock}`);
    this.name = "LockedBookError";
  }
}

export class NotAnEpubError extends Error {
  constructor() {
    super("not an EPUB file");
    this.name = "NotAnEpubError";
  }
}

export class DamagedEpubError extends Error {
  constructor(reason: string) {
    super(`unreadable EPUB: ${reason}`);
    this.name = "DamagedEpubError";
  }
}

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

export type Epub = {
  info: BookInfo;
  /** The cover picture as the file holds it (untrusted: decode it with care); null when it has none. */
  readCover: (maxBytes: number) => Promise<Uint8Array | null>;
};

type XmlNode = { [name: string]: XmlNode | XmlNode[] | string | undefined };

const MAX_XML_BYTES = 8 * 1024 * 1024;
/** Far above any real description; `plainText` takes quadratic time on a hostile one. */
const MAX_DESCRIPTION_CHARS = 20_000;
/** Scrambles only the fonts, by a public recipe: not a lock. */
const FONT_SCRAMBLING = new Set(["http://www.idpf.org/2008/embedding", "http://ns.adobe.com/pdf/enc#RC"]);

const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@",
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  htmlEntities: true,
});

const list = (value: XmlNode[string]): Array<XmlNode | string> => (value === undefined ? [] : Array.isArray(value) ? value : [value]);
/** The elements named `name` in `node`; an element with text alone counts as one without attributes. */
const children = (node: XmlNode | undefined, name: string): XmlNode[] =>
  list(node?.[name]).map((child) => (typeof child === "string" ? { "#text": child } : child));
const child = (node: XmlNode | undefined, name: string) => children(node, name)[0];
const attribute = (node: XmlNode | undefined, name: string): string => {
  const value = node?.[`@${name}`];
  return typeof value === "string" ? value.trim() : "";
};
const textOf = (node: XmlNode | undefined): string => {
  const value = node?.["#text"];
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
};

const decodeXml = (bytes: Uint8Array): string => {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  return new TextDecoder().decode(bytes);
};

const readXml = async (zip: ZipReader, name: string): Promise<XmlNode | null> => {
  const bytes = await zip.read(name, MAX_XML_BYTES);
  if (!bytes) return null;
  try {
    return xml.parse(decodeXml(bytes)) as XmlNode;
  } catch (error) {
    throw new DamagedEpubError(`${name} is not valid XML (${error instanceof Error ? error.message : String(error)})`);
  }
};

/** `href` of a file at `from`, as a name in the ZIP; null for one that points outside it. */
const resolveHref = (from: string, href: string): string | null => {
  if (!href || /^[a-z][a-z0-9+.-]*:/i.test(href)) return null;
  let path = href.split(/[?#]/)[0]!;
  try {
    path = decodeURIComponent(path);
  } catch {
    // A lone "%" in a file name: the name is meant as written.
  }
  const parts = path.startsWith("/") ? [] : from.split("/").slice(0, -1);
  for (const part of path.split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/");
};

const lockOf = async (zip: ZipReader): Promise<BookLock | null> => {
  const encryption = await readXml(zip, "META-INF/encryption.xml");
  const locked = children(child(encryption ?? undefined, "encryption"), "EncryptedData").some(
    (data) => !FONT_SCRAMBLING.has(attribute(child(data, "EncryptionMethod"), "Algorithm"))
  );
  if (!locked) return null;
  if (zip.has("META-INF/license.lcpl")) return "lcp";
  if (zip.has("META-INF/sinf.xml")) return "apple";
  const rights = await zip.read("META-INF/rights.xml", MAX_XML_BYTES);
  const rightsText = rights ? decodeXml(rights) : "";
  if (/ns\.adobe\.com\/adept/i.test(rightsText)) return "adobe";
  if (/kobo|kdrm/i.test(rightsText)) return "kobo";
  return "unknown";
};

/** Descriptions are often HTML, escaped into the XML. */
const plainText = (html: string): string =>
  html
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6])\s*>/gi, "\n")
    .replace(/<\/?[a-z!][^>]*>/gi, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** "Jules Verne" as "Verne, Jules"; a name already written that way, or of one word, stays as it is. */
const sortName = (name: string): string => {
  const words = name.split(" ");
  return name.includes(",") || words.length < 2 ? name : `${words.at(-1)}, ${words.slice(0, -1).join(" ")}`;
};

/** The digits of a valid ISBN-10 or ISBN-13, or null. */
const isbnOf = (value: string): string | null => {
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

const positionOf = (value: string): number | null => {
  const position = Number.parseFloat(value);
  return Number.isFinite(position) && position >= 0 ? position : null;
};

const readInfo = (metadata: XmlNode | undefined): BookInfo => {
  const metas = children(metadata, "meta");
  /** What EPUB 3 says about the element `id` in a `<meta refines="#id">`. */
  const refined = (node: XmlNode, property: string): string => {
    const id = attribute(node, "id");
    if (!id) return "";
    return textOf(metas.find((meta) => attribute(meta, "refines") === `#${id}` && attribute(meta, "property") === property));
  };
  /** What EPUB 2 says in a `<meta name content>`. */
  const named = (name: string) => attribute(metas.find((meta) => attribute(meta, "name") === name), "content");
  const first = (name: string) => children(metadata, name).map(textOf).find(Boolean) ?? null;

  const titles = children(metadata, "title").filter((node) => textOf(node));
  const title = titles.find((node) => refined(node, "title-type") === "main") ?? titles[0];

  const creators = children(metadata, "creator").filter((node) => textOf(node));
  const roleOf = (node: XmlNode) => attribute(node, "role") || refined(node, "role");
  const writers = creators.filter((node) => ["", "aut"].includes(roleOf(node)));
  const authors = writers.length > 0 ? writers : creators;
  const firstAuthor = authors[0];

  const collection = metas.find(
    (meta) => attribute(meta, "property") === "belongs-to-collection" && textOf(meta) && ["", "series"].includes(refined(meta, "collection-type"))
  );
  const calibreSeries = named("calibre:series");
  const series = collection
    ? { title: textOf(collection), position: positionOf(refined(collection, "group-position")) }
    : calibreSeries
      ? { title: calibreSeries, position: positionOf(named("calibre:series_index")) }
      : null;

  const dates = children(metadata, "date");
  const published = dates.find((node) => attribute(node, "event") === "publication") ?? dates.find((node) => !attribute(node, "event"));
  // Calibre writes the year 0101 for "unknown".
  const year = Number(/^\d{4}/.exec(textOf(published))?.[0] ?? 0);

  const isbn = children(metadata, "identifier")
    .map((node) => isbnOf(textOf(node)))
    .find(Boolean);
  // Without its line breaks an escaped description runs together: it is read as written.
  const description = child(metadata, "description")?.["#text"];

  return {
    title: title ? textOf(title) : null,
    sortTitle: (title && (attribute(title, "file-as") || refined(title, "file-as"))) || named("calibre:title_sort") || null,
    authors: authors.map(textOf),
    sortAuthor: firstAuthor ? attribute(firstAuthor, "file-as") || refined(firstAuthor, "file-as") || sortName(textOf(firstAuthor)) : "",
    series,
    language: first("language"),
    publisher: first("publisher"),
    publishedYear: year >= 1000 ? year : null,
    isbn: isbn ?? null,
    description: (typeof description === "string" && plainText(description.slice(0, MAX_DESCRIPTION_CHARS))) || null,
  };
};

const coverNameOf = (opf: XmlNode, opfName: string): string | null => {
  const items = children(child(opf, "manifest"), "item");
  const named = attribute(
    children(child(opf, "metadata"), "meta").find((meta) => attribute(meta, "name") === "cover"),
    "content"
  );
  const cover =
    items.find((item) => attribute(item, "properties").split(/\s+/).includes("cover-image")) ??
    items.find((item) => named && attribute(item, "id") === named) ??
    items.find((item) => /^cover(-?image)?$/i.test(attribute(item, "id")));
  return cover && attribute(cover, "media-type").startsWith("image/") ? resolveHref(opfName, attribute(cover, "href")) : null;
};

const readEpub = async (source: BookFileSource): Promise<Epub> => {
  const zip = await openZip(source);
  const lock = await lockOf(zip);
  if (lock) throw new LockedBookError(lock);
  const container = await readXml(zip, "META-INF/container.xml");
  if (!container) throw new NotAnEpubError();
  const rootfile = children(child(child(container, "container"), "rootfiles"), "rootfile").find((node) => attribute(node, "full-path"));
  const opfName = resolveHref("", attribute(rootfile, "full-path"));
  const opf = opfName ? child((await readXml(zip, opfName)) ?? undefined, "package") : undefined;
  if (!opfName || !opf) throw new DamagedEpubError("its description of the book is missing");
  const coverName = coverNameOf(opf, opfName);
  return {
    info: readInfo(child(opf, "metadata")),
    readCover: async (maxBytes) => (coverName ? await zip.read(coverName, maxBytes) : null),
  };
};

/** Reads what an EPUB says about itself; throws `LockedBookError`, `NotAnEpubError` or `DamagedEpubError`. */
export const openEpub = async (source: BookFileSource): Promise<Epub> => {
  try {
    return await readEpub(source);
  } catch (error) {
    if (error instanceof NotAZipError) throw new NotAnEpubError();
    if (error instanceof LockedZipEntryError) throw new LockedBookError("unknown");
    if (error instanceof DamagedZipError) throw new DamagedEpubError(error.message);
    throw error;
  }
};

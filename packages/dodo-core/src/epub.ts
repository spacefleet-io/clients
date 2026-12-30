/**
 * What an EPUB file says about itself, and whether its shop locked it (DODO-FMT-01, DODO-FMT-03). Reads EPUB 2 and 3.
 * The words of the errors here are what `importFailureReason` (`@space/shared/importFailure`) classes them by.
 */
import type { BookChapter } from "@space/dodo-library-db-definition";
import { XMLParser } from "fast-xml-parser";
import { isbnOf, LockedBookError, MAX_DESCRIPTION_CHARS, plainText, sortName, type BookInfo, type BookLock } from "./bookInfo";
import { bodyStartOf, bytesAsText, chapterListOf, firstShown, type ListedChapter, shareAt } from "./chapters";
import { DamagedZipError, LockedZipEntryError, NotAZipError, openZip, type BookFileSource, type ZipReader } from "./zip";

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

export type Epub = {
  info: BookInfo;
  /** The cover picture as the file holds it (untrusted: decode it with care); null when it has none. */
  readCover: (maxBytes: number) => Promise<Uint8Array | null>;
  /** Where the chapters it lists start (DODO-SYNC-03). A list that cannot be read costs the book nothing else: there are none. */
  readChapters: () => Promise<BookChapter[]>;
};

type XmlNode = { [name: string]: XmlNode | XmlNode[] | string | undefined };

const MAX_XML_BYTES = 8 * 1024 * 1024;
/** What a crafted book may cost, far above any real one. */
const MAX_LISTED = 5000;
const MAX_SEARCHED_BYTES = 64 * 1024 * 1024;
/** The longest tag looked for around a name. */
const MAX_TAG_CHARS = 4096;
/** Scrambles only the fonts, by a public recipe: not a lock. */
const FONT_SCRAMBLING = new Set(["http://www.idpf.org/2008/embedding", "http://ns.adobe.com/pdf/enc#RC"]);

const XML_OPTIONS = {
  ignoreAttributes: false,
  attributeNamePrefix: "@",
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  htmlEntities: true,
};
const xml = new XMLParser(XML_OPTIONS);
/** A label may hold tags of its own: it is kept as written, so that its words stay in order. */
const contentsXml = new XMLParser({ ...XML_OPTIONS, stopNodes: ["*.a", "*.span"] });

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

const readXml = async (zip: ZipReader, name: string, parser = xml): Promise<XmlNode | null> => {
  const bytes = await zip.read(name, MAX_XML_BYTES);
  if (!bytes) return null;
  try {
    return parser.parse(decodeXml(bytes)) as XmlNode;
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

/** `href` as the book writes it, or empty for a heading that leads nowhere. */
type ContentsEntry = { title: string; href: string; level: number };

const contentsOf = async (zip: ZipReader, opf: XmlNode, opfName: string): Promise<{ from: string; entries: ContentsEntry[] }> => {
  const items = children(child(opf, "manifest"), "item");
  const nameOf = (item: XmlNode | undefined) => resolveHref(opfName, attribute(item, "href")) ?? "";
  const listOf = (node: XmlNode | undefined, below: (node: XmlNode) => XmlNode[], read: (node: XmlNode) => Omit<ContentsEntry, "level">) => {
    const entries: ContentsEntry[] = [];
    const pending = node ? below(node).map((entry) => ({ entry, level: 0 })).reverse() : [];
    for (let next = pending.pop(); next && entries.length < MAX_LISTED; next = pending.pop()) {
      const { entry, level } = next;
      entries.push({ ...read(entry), level });
      pending.push(...below(entry).map((entry) => ({ entry, level: level + 1 })).reverse());
    }
    return entries;
  };

  const page = nameOf(items.find((item) => attribute(item, "properties").split(/\s+/).includes("nav")));
  const pending: XmlNode[] = [(page && (await readXml(zip, page, contentsXml).catch(() => null))) || {}];
  for (let node = pending.pop(); node; node = pending.pop()) {
    const nav = children(node, "nav").find((nav) => attribute(nav, "type").split(/\s+/).includes("toc"));
    if (nav) {
      const entries = listOf(nav, (node) => children(child(node, "ol"), "li"), (node) => {
        const label = child(node, "a") ?? child(node, "span");
        const text = label?.["#text"];
        return { title: typeof text === "string" ? plainText(text.slice(0, MAX_DESCRIPTION_CHARS)) : "", href: attribute(label, "href") };
      });
      if (entries.length > 0) return { from: page, entries };
    }
    for (const value of Object.values(node)) pending.push(...list(value).filter((inner) => typeof inner !== "string"));
  }

  const older = attribute(child(opf, "spine"), "toc");
  const table = nameOf(items.find((item) => older && attribute(item, "id") === older) ?? items.find((item) => attribute(item, "media-type") === "application/x-dtbncx+xml"));
  const map = table ? child(child((await readXml(zip, table)) ?? undefined, "ncx"), "navMap") : undefined;
  return {
    from: table,
    entries: listOf(map, (node) => children(node, "navPoint"), (node) => ({ title: textOf(child(child(node, "navLabel"), "text")), href: attribute(child(node, "content"), "src") })),
  };
};

const chaptersOf = async (zip: ZipReader, opf: XmlNode, opfName: string): Promise<BookChapter[]> => {
  const hrefs = new Map(children(child(opf, "manifest"), "item").map((item) => [attribute(item, "id"), attribute(item, "href")]));
  const sections = children(child(opf, "spine"), "itemref").flatMap((item) => {
    const href = hrefs.get(attribute(item, "idref"));
    const name = href === undefined ? null : resolveHref(opfName, href);
    return name === null ? [] : [{ name, size: attribute(item, "linear") === "no" ? 0 : zip.sizeOf(name) }];
  });
  const share = shareAt(sections.map(({ size }) => size));
  let searched = 0;
  type Page = { raw: string; bodyStart: number; top: number; places: Map<string, number> };
  const pages = new Map<string, Page | null>();
  const pageOf = async (name: string): Promise<Page | null> => {
    let page = pages.get(name);
    if (page !== undefined) return page;
    page = null;
    searched += zip.sizeOf(name);
    const bytes = zip.sizeOf(name) <= MAX_XML_BYTES && searched <= MAX_SEARCHED_BYTES ? await zip.read(name, MAX_XML_BYTES) : null;
    if (bytes) {
      const raw = bytesAsText(bytes);
      const bodyStart = bodyStartOf(raw);
      const places = new Map<string, number>();
      for (const { index, 1: double, 2: single } of raw.matchAll(/\s(?:id|name)\s*=\s*(?:"([^"<>]*)"|'([^'<>]*)')/gi)) {
        const id = double ?? single!;
        if (!places.has(id)) places.set(id, index);
      }
      page = { raw, bodyStart, top: firstShown(raw, bodyStart), places };
    }
    pages.set(name, page);
    return page;
  };
  /** How far into its section a link leads; its start for a place that is not there. */
  const withinOf = async (name: string, fragment: string): Promise<number> => {
    const page = fragment ? await pageOf(name) : null;
    const place = page?.places.get(bytesAsText(new TextEncoder().encode(fragment)));
    if (!page || place === undefined) return 0;
    const { raw, bodyStart, top } = page;
    const from = Math.max(0, place - MAX_TAG_CHARS);
    const at = from + Math.max(0, raw.slice(from, place).lastIndexOf("<"));
    return at <= top ? 0 : (at - bodyStart) / (raw.length - bodyStart);
  };

  const { from, entries } = await contentsOf(zip, opf, opfName);
  const listed: ListedChapter[] = [];
  for (const { title, href, level } of entries) {
    const name = resolveHref(from, href);
    const section = name === null ? -1 : sections.findIndex((section) => section.name === name);
    if (section < 0) continue;
    const [, written = ""] = href.split("#");
    let fragment = written;
    try {
      fragment = decodeURIComponent(written);
    } catch {
      // A lone "%": the name is meant as written.
    }
    listed.push({ title, start: share(section, await withinOf(name!, fragment)), level });
  }
  return chapterListOf(listed);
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
    readChapters: () => chaptersOf(zip, opf, opfName).catch(() => []),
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

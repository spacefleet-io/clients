/**
 * What an EPUB file says about itself, and whether its shop locked it (DODO-FMT-01, DODO-FMT-03). Reads EPUB 2 and 3.
 * The words of the errors here are what `importFailureReason` (`@space/shared/importFailure`) classes them by.
 */
import type { BookChapter } from "@space/dodo-library-db-definition";
import { XMLParser } from "fast-xml-parser";
import { authorNames, cleanName, descriptionOf, isbnOf, languageCode, LockedBookError, MAX_DESCRIPTION_CHARS, plainText, positionOf, sortName, type BookInfo, type BookLock } from "./bookInfo";
import { bodyStartOf, bytesAsText, chapterListOf, firstShown, type ListedChapter, shareAt } from "./chapters";
import { withHtmlSigns } from "./htmlSigns";
import { sampleOf, samplePlaces, writtenLanguage } from "./textLanguage";
import { attribute, child, children, decodeXml, list, MAX_XML_BYTES, parseXml, textOf, XML_OPTIONS, type XmlNode } from "./xml";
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

/** What a crafted book may cost, far above any real one. */
const MAX_LISTED = 5000;
const MAX_SEARCHED_BYTES = 64 * 1024 * 1024;
/** The longest tag looked for around a name. */
const MAX_TAG_CHARS = 4096;
/** Scrambles only the fonts, by a public recipe: not a lock. */
const FONT_SCRAMBLING = new Set(["http://www.idpf.org/2008/embedding", "http://ns.adobe.com/pdf/enc#RC"]);

/** A label may hold tags of its own: it is kept as written, so that its words stay in order. */
const contentsXml = new XMLParser({ ...XML_OPTIONS, stopNodes: ["*.a", "*.span"] });

const readXml = async (zip: ZipReader, name: string, parser?: XMLParser): Promise<XmlNode | null> => {
  const bytes = await zip.read(name, MAX_XML_BYTES);
  if (!bytes) return null;
  try {
    return parseXml(bytes, parser);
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

/** Some files write the title's own HTML into it ("C<sup>++</sup>"), or a shop's number in its place. */
const titleIn = (written: string): string | null => {
  const title = cleanName(withHtmlSigns(written.replace(/<\/?(?:sup|sub|i|b|em|strong|span|small|u|br)\b[^<>]*>/gi, "")));
  return title && !/^\d{6,}$/.test(title) ? title : null;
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
  const sortedAs = (node: XmlNode) => attribute(node, "file-as") || refined(node, "file-as");
  const people = (writers.length > 0 ? writers : creators).map((node) => {
    const written = textOf(node);
    // Sorted as it is written: "García Márquez, Gabriel José" is one person.
    const names = written.split(",").length === 2 && sortedAs(node) === written ? [written] : authorNames([written]);
    return { names, sortedAs: names.length === 1 && authorNames([sortedAs(node)]).length === 1 ? sortedAs(node) : "" };
  });
  const authors = [...new Set(people.flatMap(({ names }) => names))];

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
    title: titleIn(textOf(title)),
    sortTitle: (title && (attribute(title, "file-as") || refined(title, "file-as"))) || named("calibre:title_sort") || null,
    authors,
    sortAuthor: authors[0] ? people.find(({ names }) => names.length > 0)!.sortedAs || sortName(authors[0]) : "",
    series,
    language: first("language"),
    publisher: first("publisher"),
    publishedYear: year >= 1000 ? year : null,
    isbn: isbn ?? null,
    description: typeof description === "string" ? descriptionOf(description) : null,
  };
};

/** What a description of a book beside its file says, in the words of an EPUB's own (`metadata.opf`, as Calibre writes it). */
export const readOpf = (bytes: Uint8Array): BookInfo => readInfo(child(child(parseXml(bytes), "package"), "metadata"));

/** Whether a page of the book holds any, and not only a picture. */
const hasWords = (page: string): boolean => {
  const body = page.slice(Math.max(0, page.search(/<body\b/i)));
  return body.length > MAX_DESCRIPTION_CHARS || !!plainText(body);
};

/** The files of the book's pages, in its order. */
const pageNames = (opf: XmlNode, opfName: string): Set<string> => {
  const hrefs = new Map(children(child(opf, "manifest"), "item").map((item) => [attribute(item, "id"), attribute(item, "href")]));
  const names = children(child(opf, "spine"), "itemref").map((item) => resolveHref(opfName, hrefs.get(attribute(item, "idref")) ?? ""));
  return new Set(names.filter((name): name is string => !!name));
};

const PAGE_LANGUAGE = /<(?:html|body)\b[^<>]*?\s(?:xml:)?lang\s*=\s*["']([^"'<>]+)/i;

/**
 * The language most pages are written in, among those a book lists; null for a book that lists one, or whose pages do not say.
 * Some files list first a language the book is not in. Only the listed ones count, and only on pages with words: Calibre calls its cover pages English.
 */
const languageByPages = async (zip: ZipReader, opf: XmlNode, opfName: string): Promise<string | null> => {
  const listed = [...new Set(children(child(opf, "metadata"), "language").map(textOf).filter(Boolean))];
  if (new Set(listed.map(languageCode)).size < 2) return null;
  const pages = new Map<string, number>();
  let searched = 0;
  for (const name of pageNames(opf, opfName)) {
    if (!zip.has(name) || zip.sizeOf(name) > MAX_XML_BYTES) continue;
    searched += zip.sizeOf(name);
    if (searched > MAX_SEARCHED_BYTES) break;
    // A damaged page says nothing of the language; the book is still read.
    const page = decodeXml((await zip.read(name, MAX_XML_BYTES).catch(() => null)) ?? new Uint8Array());
    const said = PAGE_LANGUAGE.exec(page)?.[1]!.trim().toLowerCase();
    const code = said && languageCode(said);
    if (!code) continue;
    const language = listed.find((one) => one.toLowerCase() === said) ?? listed.find((one) => languageCode(one) === code);
    if (language && hasWords(page)) pages.set(language, (pages.get(language) ?? 0) + 1);
  }
  const most = Math.max(...pages.values());
  return listed.find((language) => pages.get(language) === most) ?? null;
};

/** Words from all over the book; a damaged page gives none. */
const samplesOf = async (zip: ZipReader, opf: XmlNode, opfName: string): Promise<string[]> => {
  const names = [...pageNames(opf, opfName)].filter((name) => zip.has(name) && zip.sizeOf(name) > 0 && zip.sizeOf(name) <= MAX_XML_BYTES);
  const total = names.reduce((sum, name) => sum + zip.sizeOf(name), 0);
  const samples: string[] = [];
  let at = -1;
  let start = 0;
  let end = 0;
  let body = "";
  for (const share of names.length > 0 ? samplePlaces : []) {
    const place = total * share;
    if (place >= end) {
      while (place >= end) {
        start = end;
        end += zip.sizeOf(names[++at]!);
      }
      const page = decodeXml((await zip.read(names[at]!, MAX_XML_BYTES).catch(() => null)) ?? new Uint8Array());
      body = page.slice(Math.max(0, page.search(/<body\b/i)));
    }
    samples.push(sampleOf(body.length, (place - start) / (end - start), (from, to) => body.slice(from, to)));
  }
  return samples;
};

/** The pictures of a page of the book, as it links to them: `<img src>`, or `<image href>` inside an SVG. */
const PAGE_PICTURE = /<(?:img\b[^<>]*?\ssrc|(?:svg:)?image\b[^<>]*?\s(?:xlink:)?href)\s*=\s*(?:"([^"<>]*)"|'([^'<>]*)')/gi;

/** The names of the pictures that may be the cover, the surest first; a page is read only when no surer picture was taken. */
async function* coverNamesOf(zip: ZipReader, opf: XmlNode, opfName: string): AsyncGenerator<string> {
  const items = children(child(opf, "manifest"), "item").map((node) => ({
    id: attribute(node, "id"),
    name: resolveHref(opfName, attribute(node, "href")),
    type: attribute(node, "media-type"),
    properties: attribute(node, "properties").split(/\s+/),
  }));
  const types = new Map(items.map(({ name, type }) => [name, type]));
  const isPicture = (name: string) => types.get(name)?.startsWith("image/") ?? /\.(jpe?g|png|gif|webp|svg)$/i.test(name);

  const meta = attribute(children(child(opf, "metadata"), "meta").find((node) => attribute(node, "name") === "cover"), "content");
  const reference = children(child(opf, "guide"), "reference").filter((node) => /^(cover|other\.ms-coverimage.*)$/i.test(attribute(node, "type")));
  const declared = [
    ...items.filter(({ properties }) => properties.includes("cover-image")).map(({ name }) => name),
    ...items.filter(({ id }) => meta && id === meta).map(({ name }) => name),
    // Some books write the picture's name where its id belongs.
    resolveHref(opfName, meta),
    ...items.filter(({ id }) => /^cover(-?image)?$/i.test(id)).map(({ name }) => name),
    ...reference.map((node) => resolveHref(opfName, attribute(node, "href"))),
  ].filter((name): name is string => !!name && zip.has(name));
  yield* declared.filter(isPicture);

  const picturesOn = async (page: string) => {
    const text = decodeXml((await zip.read(page, MAX_XML_BYTES)) ?? new Uint8Array());
    const pictures = [...text.matchAll(PAGE_PICTURE)].map(([, double, single]) => resolveHref(page, double ?? single!));
    return { text, pictures: pictures.filter((name): name is string => !!name && zip.has(name) && isPicture(name)) };
  };
  for (const page of new Set(declared.filter((name) => !isPicture(name)))) {
    const [picture] = (await picturesOn(page)).pictures;
    if (picture) yield picture;
  }

  // Nothing is declared: a first page that is one picture and no words is the cover.
  const firstId = attribute(children(child(opf, "spine"), "itemref")[0], "idref");
  const firstPage = items.find(({ id }) => firstId && id === firstId)?.name;
  if (!firstPage || !zip.has(firstPage)) return;
  const { text, pictures } = await picturesOn(firstPage);
  if (pictures.length === 1 && !hasWords(text)) yield pictures[0]!;
}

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
    // Read as the reader's own list is: many books escape their signs twice.
    listed.push({ title: withHtmlSigns(title), start: share(section, await withinOf(name!, fragment)), level });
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
  const info = readInfo(child(opf, "metadata"));
  const declared = (await languageByPages(zip, opf, opfName)) ?? info.language;
  return {
    info: { ...info, language: await writtenLanguage(declared, await samplesOf(zip, opf, opfName)) },
    readCover: async (maxBytes) => {
      for await (const name of coverNamesOf(zip, opf, opfName)) {
        const picture = await zip.read(name, maxBytes);
        if (picture?.length) return picture;
      }
      return null;
    },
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

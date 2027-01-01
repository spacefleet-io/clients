/**
 * @test-id DODO-CORE-EPUB-001
 * @level unit
 * @req DODO-FMT-01[dodo]
 * @req DODO-FMT-04[dodo]
 * @req DODO-FMT-05[dodo]
 * @req DODO-FMT-12[dodo]
 * @req DODO-FMT-14[dodo]
 * @req DODO-SYNC-03[dodo]
 * @req DODO-SYNC-07[dodo]
 * @why Dodo reads a book's title, authors, series and cover from the file itself, refuses a file locked by its shop
 *   naming who locked it (DODO-FMT-03), and an EPUB is untrusted: a damaged or lying file is refused, not trusted.
 *   Chapters that start elsewhere than the reader shows them send a listener to the wrong page.
 * @covers packages/dodo-core/src/epub.ts, packages/dodo-core/src/textLanguage.ts, packages/dodo-core/src/chapters.ts, packages/dodo-core/src/bookInfo.ts, packages/dodo-core/src/zip.ts, packages/dodo-core/src/bookOps.ts
 */
import { describe, expect, test } from "bun:test";
import { importFailureReason } from "@space/shared/importFailure";
import { strToU8, zipSync, type Zippable } from "fflate";
import { newBookOps } from "../src/bookOps";
import { openEpub } from "../src/epub";
import type { BookFileSource } from "../src/zip";
import { passageIn } from "../testing/texts";

const COVER = new Uint8Array([0xff, 0xd8, 1, 2, 3]);
const CONTAINER = `<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`;
const opf = (metadata: string, manifest = "", spine = "") =>
  `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf"><metadata>${metadata}</metadata><manifest>${manifest}</manifest>${spine}</package>`;

const epub = (metadata: string, manifest = "", more: Zippable = {}, spine = "") =>
  zipSync({ mimetype: strToU8("application/epub+zip"), "META-INF/container.xml": strToU8(CONTAINER), "OEBPS/content.opf": strToU8(opf(metadata, manifest, spine)), ...more });

const source = (bytes: Uint8Array): BookFileSource => ({ size: bytes.length, read: async (offset, length) => bytes.slice(offset, offset + length) });
const infoOf = async (metadata: string) => (await openEpub(source(epub(metadata)))).info;
const failure = async (bytes: Uint8Array): Promise<string> =>
  openEpub(source(bytes)).then(
    () => "opened",
    (error: Error) => error.message
  );

describe("what an EPUB says about itself", () => {
  test("EPUB 3: main title, authors only, series, year, ISBN, description, cover", async () => {
    const book = await openEpub(
      source(
        epub(
          `<dc:title id="t2">A Tour</dc:title><dc:title id="t1">Around the Moon &amp; Back</dc:title>
           <meta refines="#t1" property="title-type">main</meta><meta refines="#t2" property="title-type">subtitle</meta>
           <dc:creator id="c0">Edward Roth</dc:creator><meta refines="#c0" property="role">trl</meta>
           <dc:creator id="c1">Jules Verne</dc:creator><meta refines="#c1" property="role">aut</meta><meta refines="#c1" property="file-as">Verne, Jules</meta>
           <dc:creator>Second Hand</dc:creator>
           <meta property="belongs-to-collection" id="s">Voyages</meta><meta refines="#s" property="collection-type">series</meta><meta refines="#s" property="group-position">7.5</meta>
           <dc:language>en</dc:language><dc:publisher>Hetzel</dc:publisher><dc:date>1870-01-01</dc:date>
           <dc:identifier>urn:uuid:1234</dc:identifier><dc:identifier>urn:isbn:978-0-306-40615-7</dc:identifier>
           <dc:description>&lt;p&gt;One &amp;amp; two.&lt;/p&gt;&lt;p&gt;Three.&lt;/p&gt;</dc:description>`,
          `<item id="x" href="images/my%20cover.jpg" media-type="image/jpeg" properties="svg cover-image"/>`,
          { "OEBPS/images/my cover.jpg": COVER }
        )
      )
    );
    expect(book.info).toEqual({
      title: "Around the Moon & Back",
      sortTitle: null,
      authors: ["Jules Verne", "Second Hand"],
      sortAuthor: "Verne, Jules",
      series: { title: "Voyages", position: 7.5 },
      language: "en",
      publisher: "Hetzel",
      publishedYear: 1870,
      isbn: "9780306406157",
      description: "One & two.\nThree.",
    });
    expect(await book.readCover(1000)).toEqual(COVER);
  });

  test("EPUB 2 written by Calibre: attributes, series, title sort, cover by id", async () => {
    const book = await openEpub(
      source(
        epub(
          `<dc:title>The Tempest</dc:title><dc:creator opf:role="aut" opf:file-as="Shakespeare, W.">William Shakespeare</dc:creator>
           <dc:date opf:event="modification">2020-01-01</dc:date><dc:date opf:event="publication">0101-01-01</dc:date>
           <dc:identifier opf:scheme="ISBN">0306406152</dc:identifier>
           <meta name="calibre:series" content="Plays"/><meta name="calibre:series_index" content="3.0"/><meta name="calibre:title_sort" content="Tempest, The"/>
           <meta name="cover" content="pic"/>`,
          `<item id="pic" href="../c.jpg" media-type="image/jpeg"/>`,
          { "c.jpg": COVER }
        )
      )
    );
    expect(book.info).toMatchObject({
      sortTitle: "Tempest, The",
      sortAuthor: "Shakespeare, W.",
      series: { title: "Plays", position: 3 },
      publishedYear: null,
      isbn: "0306406152",
    });
    expect(await book.readCover(1000)).toEqual(COVER);
  });

  test("a file that says nothing is still a book, titled by its file name", async () => {
    const info = await infoOf("");
    expect(info).toMatchObject({ title: null, authors: [], sortAuthor: "", series: null });
    const ops = newBookOps({ info, kind: "book", file: { name: "My.Notes.epub", format: "epub", sizeBytes: 1, sha256: "ab", chapters: null, pageList: null, chunks: [] }, audio: null, cover: null, now: 1, hasSeries: () => false });
    expect(ops.map((op) => op.type)).toEqual(["book.upsert", "book_file.upsert"]);
    expect(ops[0]!.payload).toMatchObject({ title: "My.Notes", sortTitle: "My.Notes" });
  });

  test("an author without a sorting form is sorted by surname", async () => {
    expect((await infoOf("<dc:creator>Ursula K. Le Guin</dc:creator>")).sortAuthor).toBe("Guin, Ursula K. Le");
    expect((await infoOf("<dc:creator>Homer</dc:creator>")).sortAuthor).toBe("Homer");
  });
});

describe("details written the wrong way", () => {
  const infoOf = async (metadata: string) => (await openEpub(source(epub(metadata)))).info;
  const authorsOf = async (...names: string[]) => (await infoOf(names.map((name) => `<dc:creator>${name}</dc:creator>`).join(""))).authors;

  test("several people in one entry are several authors", async () => {
    expect(await authorsOf("Ann Lee, Bob Ray, and Carl Poe")).toEqual(["Ann Lee", "Bob Ray", "Carl Poe"]);
    expect(await authorsOf("Ann Lee , Bob Ray and Carl Poe")).toEqual(["Ann Lee", "Bob Ray", "Carl Poe"]);
    expect(await authorsOf("Ann Lee | Bob Ray", "Ann Lee")).toEqual(["Ann Lee", "Bob Ray"]);
    expect(await authorsOf("Lee, Ann; Ray, Bob;")).toEqual(["Lee, Ann", "Ray, Bob"]);
    expect(await infoOf(`<dc:creator opf:file-as="Lee, Ann &amp; Ray, Bob">Ann Lee &amp; Bob Ray</dc:creator>`)).toMatchObject({ authors: ["Ann Lee", "Bob Ray"], sortAuthor: "Lee, Ann" });
  });

  test("one person or one house stays one author", async () => {
    for (const name of ["Ann Lee, PhD", "W. Ann Lee, M.D.", "Lee, Ann B.", "Ann and Bob Lee", "Lee &amp; Ray", "Institute of Science and Technology", "de la Cruz, Juana Inés"]) {
      expect(await authorsOf(name)).toEqual([name.replace("&amp;", "&")]);
    }
    const whole = "García Márquez, Gabriel José";
    expect(await infoOf(`<dc:creator opf:file-as="${whole}">${whole}</dc:creator>`)).toMatchObject({ authors: [whole], sortAuthor: whole });
  });

  test("a sorting form, a letter or a word for nobody left in a name is no part of it", async () => {
    expect(await authorsOf("Ann Lee [Lee, Ann]")).toEqual(["Ann Lee"]);
    expect(await authorsOf("Ann J&amp;auml;ger")).toEqual(["Ann Jäger"]);
    expect(await infoOf("<dc:creator>Unknown</dc:creator><dc:creator>Inconnu(e)</dc:creator>")).toMatchObject({ authors: [], sortAuthor: "" });
  });

  test("the label some copies begin a description with is no part of it", async () => {
    const description = async (text: string) => (await infoOf(`<dc:description>${text}</dc:description>`)).description;
    expect(await description("&lt;p&gt;SUMMARY:&lt;/p&gt;&lt;p&gt;A king.&lt;/p&gt;")).toBe("A king.");
    expect(await description("SUMMARY: A king.")).toBe("A king.");
    expect(await description("SUMMARY:")).toBe(null);
    expect(await description("Summary of a reign: a king.")).toBe("Summary of a reign: a king.");
  });

  test("a letter or sign written by its HTML name is read as that sign, once", async () => {
    const description = async (html: string) => (await infoOf(`<dc:description>${html.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</dc:description>`)).description;
    expect(await description("<p>&bull; Why&nbsp;C&rsquo;s &ldquo;&Eacute;t&eacute;&rdquo; &hellip;</p><p>&#8226; It&#x2019;s &apos;&Alpha;&alpha;&apos; &euro;5&mdash;&frac12;</p>")).toBe(
      "\u2022 Why C\u2019s \u201cÉté\u201d \u2026\n\u2022 It\u2019s 'Αα' €5\u2014½"
    );
    expect(await description("write &amp;bull; for a dot &amp;lt;b&gt;")).toBe("write &bull; for a dot &lt;b>");
    expect(await description("AT&T; &nothing; &constructor; &#0;")).toBe("AT&T; &nothing; &constructor; &#0;");
    expect((await infoOf("<dc:title>Un &amp;eacute;t&amp;eacute; &amp;ndash; 1</dc:title>")).title).toBe("Un été \u2013 1");
  });

  test("a title loses its HTML, and a shop's number is no title", async () => {
    expect((await infoOf("<dc:title>Modern C&lt;sup&gt;++&lt;/sup&gt; for a &lt;T&gt;</dc:title>")).title).toBe("Modern C++ for a <T>");
    expect((await infoOf("<dc:title>500216177</dc:title>")).title).toBeNull();
    expect((await infoOf("<dc:title>1984</dc:title>")).title).toBe("1984");
  });
});

describe("the language of a book @req DODO-FMT-12[dodo] @req DODO-FMT-14[dodo]", () => {
  const WORDS = "<p>Some words.</p>";
  /** A book that lists `languages`, and whose pages are `[what its <html> tag says, its body]`. */
  const languageOf = async (languages: string[], ...pages: Array<[string, string]>) => {
    const files = Object.fromEntries(pages.map(([said, body], at) => [`OEBPS/p${at}.xhtml`, strToU8(`<?xml version="1.0"?><html ${said}><head><title>Page</title></head><body>${body}</body></html>`)]));
    const manifest = pages.map((_, at) => `<item id="p${at}" href="p${at}.xhtml" media-type="application/xhtml+xml"/>`).join("");
    const spine = `<spine>${pages.map((_, at) => `<itemref idref="p${at}"/>`).join("")}</spine>`;
    return (await openEpub(source(epub(languages.map((code) => `<dc:language>${code}</dc:language>`).join(""), manifest, files, spine)))).info.language;
  };

  test("is the one most of its pages are written in", async () => {
    const english: [string, string] = [`xmlns="http://www.w3.org/1999/xhtml" xml:lang="en-US" lang="en-US"`, WORDS];
    expect(await languageOf(["ar-SA", "en-US"], [`lang="ar"`, WORDS], english, english)).toBe("en-US");
    expect(await languageOf(["ar-SA", "en-GB", "en-US"], [`lang='EN'`, WORDS])).toBe("en-GB");
    expect(await languageOf(["en-US", "fr-CA"], ["", WORDS], [`xml:lang="fr-CA"`, WORDS], ["", WORDS])).toBe("fr-CA");
  });

  test("stays the first when its pages say nothing, something it does not list, or as much for both", async () => {
    expect(await languageOf(["fr", "en"])).toBe("fr");
    expect(await languageOf(["fr", "en"], ["", WORDS], [`lang="de"`, WORDS])).toBe("fr");
    expect(await languageOf(["fr", "en"], [`lang="en"`, WORDS], [`lang="fr"`, WORDS])).toBe("fr");
  });

  test("is not taken from a cover page, which Calibre always calls English", async () => {
    expect(await languageOf(["fr", "en"], [`xml:lang="en"`, `<div><svg><image xlink:href="c.jpg"/></svg></div>`], ["", WORDS])).toBe("fr");
  });

  test("is the one listed when there is only one, whatever a page says", async () => {
    expect(await languageOf(["fr"], [`lang="en"`, WORDS])).toBe("fr");
  });

  test("is the one of its words when it lists another, or none", async () => {
    const english = [1, 2, 3].map((number): [string, string] => ["", `<p>${passageIn("en", number)}</p>`]);
    expect(await languageOf(["fr"], ...english)).toBe("en");
    expect(await languageOf([], ...english)).toBe("en");
    expect(await languageOf(["en-GB"], ...english)).toBe("en-GB");
    // All of it on one page, as many books are made.
    const inOnePage = Array.from({ length: 200 }, (_, number) => `<p class="text">${passageIn("en", number)}</p>`).join("");
    expect(await languageOf(["fr"], ["", inOnePage])).toBe("en");
  });

  test("stays the first when a page is damaged, and the book still opens", async () => {
    const manifest = `<item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="gone.xhtml" media-type="application/xhtml+xml"/>`;
    const page = `<html lang="en"><body>${WORDS}</body></html>`;
    const file = epub("<dc:language>fr</dc:language><dc:language>en</dc:language>", manifest, { "OEBPS/a.xhtml": [strToU8(page), { level: 0 }] }, `<spine><itemref idref="a"/><itemref idref="b"/></spine>`);
    expect((await openEpub(source(file))).info.language).toBe("en");
    // The list of files says the page is packed in a way that does not exist.
    const listed = Buffer.from(file).lastIndexOf("OEBPS/a.xhtml");
    file[listed - 46 + 10] = 99;
    expect((await openEpub(source(file))).info.language).toBe("fr");
  });
});

describe("the cover of a book that does not declare it well", () => {
  const PAGE = `<item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>`;
  const PICTURE = `<item id="pic" href="img/c.png" media-type="image/png"/>`;
  const LOGO = `<item id="logo" href="img/logo.png" media-type="image/png"/>`;
  const FIRST = `<spine><itemref idref="cover"/></spine>`;
  const page = (body: string) => strToU8(`<html><head><title>Cover</title></head><body>${body}</body></html>`);
  const coverOf = async (metadata: string, manifest: string, body: string, rest = "") =>
    (await openEpub(source(epub(metadata, manifest, { "OEBPS/img/c.png": COVER, "OEBPS/img/logo.png": new Uint8Array([9]), "OEBPS/cover.xhtml": page(body) }, rest)))).readCover(1000);

  test("is found by the picture's name, by the guide, or on the cover page", async () => {
    expect(await coverOf(`<meta name="cover" content="img/c.png"/>`, PAGE + PICTURE, "")).toEqual(COVER);
    expect(await coverOf(`<meta name="cover" content="img/c.png"/>`, PAGE, "")).toEqual(COVER);
    expect(await coverOf("", PICTURE, "", `<guide><reference type="cover" href="img/c.png"/></guide>`)).toEqual(COVER);
    expect(await coverOf("", PAGE + PICTURE, `<h1>Title</h1><img alt="" src="img/c.png"/>`)).toEqual(COVER);
    expect(await coverOf("", PAGE.replace(`"cover"`, `"page"`) + PICTURE, `<svg><image width="1" xlink:href='img/c.png'/></svg>`, `<guide><reference type="cover" href="cover.xhtml"/></guide>`)).toEqual(COVER);
  });

  test("is a first page that is one picture and no words, and nothing else", async () => {
    const undeclared = PAGE.replace(`"cover"`, `"one"`) + PICTURE + LOGO;
    const first = FIRST.replace("cover", "one");
    expect(await coverOf("", undeclared, `<img src="img/c.png"/>`, first)).toEqual(COVER);
    expect(await coverOf("", undeclared, `<img src="img/logo.png"/><p>A publisher</p>`, first)).toBeNull();
    expect(await coverOf("", undeclared, `<img src="img/logo.png"/><img src="img/c.png"/>`, first)).toBeNull();
  });
});

describe("a file locked by its shop @req DODO-FMT-04[dodo]", () => {
  const encryption = (algorithm: string) =>
    strToU8(
      `<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData><enc:EncryptionMethod Algorithm="${algorithm}"/></enc:EncryptedData></encryption>`
    );
  const AES = "http://www.w3.org/2001/04/xmlenc#aes256-cbc";
  const adept = strToU8(`<adept:rights xmlns:adept="http://ns.adobe.com/adept"/>`);
  const cases: Array<[string, Zippable, string]> = [
    ["Adobe", { "META-INF/encryption.xml": encryption(AES), "META-INF/rights.xml": adept }, "locked_book: adobe"],
    ["Apple", { "META-INF/encryption.xml": encryption(AES), "META-INF/sinf.xml": strToU8("<x/>") }, "locked_book: apple"],
    ["Kobo", { "META-INF/encryption.xml": encryption(AES), "META-INF/rights.xml": strToU8("<kdrm/>") }, "locked_book: kobo"],
    ["Readium LCP", { "META-INF/encryption.xml": encryption(AES), "META-INF/license.lcpl": strToU8("{}") }, "locked_book: lcp"],
    ["an unnamed shop", { "META-INF/encryption.xml": encryption(AES) }, "locked_book: unknown"],
    ["scrambled fonts are no lock", { "META-INF/encryption.xml": encryption("http://www.idpf.org/2008/embedding"), "META-INF/rights.xml": adept }, "opened"],
  ];
  for (const [name, more, expected] of cases) {
    test(name, async () => {
      expect(await failure(epub("<dc:title>T</dc:title>", "", more))).toBe(expected);
    });
  }

  test("a password-protected archive", async () => {
    const bytes = epub("");
    const view = new DataView(bytes.buffer, bytes.byteOffset);
    for (let at = 0; at + 4 < bytes.length; at += 1) if (view.getUint32(at, true) === 0x02014b50) view.setUint16(at + 8, 1, true);
    expect(await failure(bytes)).toBe("locked_book: unknown");
  });
});

describe("a damaged or lying file @req DODO-FMT-05[dodo]", () => {
  test("a text file, or a ZIP with no book, is not an EPUB", async () => {
    expect(importFailureReason(await failure(strToU8("hello, not a book")))).toBe("unsupported");
    expect(await failure(new Uint8Array())).toBe("not an EPUB file");
    expect(await failure(zipSync({ "a.txt": strToU8("a") }))).toBe("not an EPUB file");
  });

  test("a file cut short is unreadable", async () => {
    const bytes = epub("<dc:title>T</dc:title>");
    expect(importFailureReason(await failure(bytes.slice(0, bytes.length - 60)))).toBe("unreadable");
  });

  test("an entry that unpacks to more than it declares is refused", async () => {
    const bytes = epub(`<dc:title>${"long ".repeat(5000)}</dc:title>`);
    const view = new DataView(bytes.buffer, bytes.byteOffset);
    for (let at = 0; at + 4 < bytes.length; at += 1) if (view.getUint32(at, true) === 0x02014b50) view.setUint32(at + 24, 100, true);
    expect(await failure(bytes)).toContain("does not have the size it declares");
  });

  test("a cover over the limit is refused before it is unpacked", async () => {
    const book = await openEpub(source(epub("", `<item id="cover" href="c.jpg" media-type="image/jpeg"/>`, { "OEBPS/c.jpg": COVER })));
    expect(book.readCover(4)).rejects.toThrow("too big");
  });
});

describe("the chapters an EPUB lists", () => {
  const COVER_PAGE = "<html><body><p>A long page the reader skips</p></body></html>";
  const ONE = `<html><head><title>x</title></head><body><section>\n<h1 id="i"><a name="i-too"/>One</h1><p>${"word ".repeat(40)}</p><h2 id='caf\u00e9'>Tea</h2><p>é</p></section></body></html>`;
  const TWO = `<html><body><img src="t.png"/><h1 id="ii">Two</h1></body></html>`;
  const size = (page: string) => strToU8(page).length;
  const within = (page: string, mark: string) => {
    const body = page.indexOf("<body>") + 6;
    return size(page.slice(body, page.indexOf(mark))) / size(page.slice(body));
  };
  const TOTAL = size(ONE) + size(TWO);
  const chaptersOf = async (contents: Record<string, string>) => {
    const items = [["nav", "nav.xhtml", `application/xhtml+xml" properties="nav`], ["ncx", "toc.ncx", "application/x-dtbncx+xml"], ["c", "text/cover.xhtml", "application/xhtml+xml"], ["one", "text/one.xhtml", "application/xhtml+xml"], ["two", "text/two.xhtml", "application/xhtml+xml"]];
    const pages = { "text/cover.xhtml": COVER_PAGE, "text/one.xhtml": ONE, "text/two.xhtml": TWO, ...contents };
    const manifest = items.filter(([, href]) => href! in pages).map(([id, href, type]) => `<item id="${id}" href="${href}" media-type="${type}"/>`).join("");
    const spine = `<spine toc="ncx"><itemref idref="c" linear="no"/><itemref idref="one"/><itemref idref="two"/></spine>`;
    const file = zipSync({
      "META-INF/container.xml": strToU8(CONTAINER),
      "OEBPS/content.opf": strToU8(opf("<dc:title>Tales</dc:title>", manifest, spine)),
      ...Object.fromEntries(Object.entries(pages).map(([name, page]) => [`OEBPS/${name}`, strToU8(page)])),
    });
    const book = await openEpub(source(file));
    expect(book.info.title).toBe("Tales");
    return (await book.readChapters()).map(({ title, start }) => [title, Number(start.toFixed(6))]);
  };
  const at = (share: number) => Number(share.toFixed(6));
  const nav = (list: string) => `<html xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="landmarks"><ol><li><a href="text/two.xhtml">Start</a></li></ol></nav><div><nav epub:type="toc">${list}</nav></div></body></html>`;
  const ncx = `<ncx><navMap><navPoint><navLabel><text>First</text></navLabel><content src="text/one.xhtml"/><navPoint><navLabel><text>Second</text></navLabel><content src="text/two.xhtml#ii"/></navPoint></navPoint></navMap></ncx>`;

  test("start where the reader shows them, whatever their level, a page out of the reading order left out", async () => {
    const list = `<ol><li><a href="text/cover.xhtml">Cover</a></li><li><span>Part</span><ol>
      <li><a href="text/one.xhtml#i"><b>I.</b> The <i>First</i> &amp; Best</a></li><li><a href="text/one.xhtml#caf%C3%A9">Tea</a></li></ol></li>
      <li><a href="text/two.xhtml#gone">Two</a></li><li><a href="text/none.xhtml">Nowhere</a></li></ol>`;
    expect(await chaptersOf({ "nav.xhtml": nav(list) })).toEqual([
      ["I. The First & Best", 0],
      ["Tea", at((within(ONE, "<h2") * size(ONE)) / TOTAL)],
      ["Two", at(size(ONE) / TOTAL)],
    ]);
  });

  test("have the signs their book escaped twice in place, in either list", async () => {
    const names = [["First\u2026", 0], ["Let's go", at(size(ONE) / TOTAL)]];
    const list = `<ol><li><a href="text/one.xhtml">First&amp;#x2026;</a></li><li><a href="text/two.xhtml">Let&amp;#039;s&amp;#xA0;go</a></li></ol>`;
    expect(await chaptersOf({ "nav.xhtml": nav(list) })).toEqual(names);
    expect(await chaptersOf({ "toc.ncx": ncx.replace("First", "First&amp;#x2026;").replace("Second", "Let&amp;#039;s&amp;#xA0;go").replace("#ii", "") })).toEqual(names);
  });

  test("come from the older list when there is no other, or the other is damaged", async () => {
    const expected = [["First", 0], ["Second", at((size(ONE) + within(TWO, "<h1") * size(TWO)) / TOTAL)]];
    expect(await chaptersOf({ "toc.ncx": ncx })).toEqual(expected);
    expect(await chaptersOf({ "toc.ncx": ncx, "nav.xhtml": "<html><body><nav" })).toEqual(expected);
  });

  test("are none for a book whose list is damaged or missing, and the book still opens", async () => {
    expect(await chaptersOf({ "toc.ncx": "<ncx><navMap" })).toEqual([]);
    expect(await chaptersOf({})).toEqual([]);
  });
});

/**
 * @test-id DODO-CORE-EPUB-001
 * @level unit
 * @req DODO-FMT-01[dodo]
 * @req DODO-FMT-04[dodo]
 * @req DODO-FMT-05[dodo]
 * @why Dodo reads a book's title, authors, series and cover from the file itself, refuses a file locked by its shop
 *   naming who locked it (DODO-FMT-03), and an EPUB is untrusted: a damaged or lying file is refused, not trusted.
 * @covers packages/dodo-core/src/epub.ts, packages/dodo-core/src/bookInfo.ts, packages/dodo-core/src/zip.ts, packages/dodo-core/src/bookOps.ts
 */
import { describe, expect, test } from "bun:test";
import { importFailureReason } from "@space/shared/importFailure";
import { strToU8, zipSync, type Zippable } from "fflate";
import { newBookOps } from "../src/bookOps";
import { openEpub } from "../src/epub";
import type { BookFileSource } from "../src/zip";

const COVER = new Uint8Array([0xff, 0xd8, 1, 2, 3]);
const CONTAINER = `<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`;
const opf = (metadata: string, manifest = "") =>
  `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf"><metadata>${metadata}</metadata><manifest>${manifest}</manifest></package>`;

const epub = (metadata: string, manifest = "", more: Zippable = {}) =>
  zipSync({ mimetype: strToU8("application/epub+zip"), "META-INF/container.xml": strToU8(CONTAINER), "OEBPS/content.opf": strToU8(opf(metadata, manifest)), ...more });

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
    const ops = newBookOps({ info, kind: "book", file: { name: "My.Notes.epub", format: "epub", sizeBytes: 1, sha256: "ab", chunks: [] }, cover: null, now: 1, hasSeries: () => false });
    expect(ops.map((op) => op.type)).toEqual(["book.upsert", "book_file.upsert"]);
    expect(ops[0]!.payload).toMatchObject({ title: "My.Notes", sortTitle: "My.Notes" });
  });

  test("an author without a sorting form is sorted by surname", async () => {
    expect((await infoOf("<dc:creator>Ursula K. Le Guin</dc:creator>")).sortAuthor).toBe("Guin, Ursula K. Le");
    expect((await infoOf("<dc:creator>Homer</dc:creator>")).sortAuthor).toBe("Homer");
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

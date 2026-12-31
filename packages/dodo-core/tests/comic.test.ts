/**
 * @test-id DODO-CORE-COMIC-001
 * @level unit
 * @req DODO-FMT-10[dodo]
 * @req DODO-FMT-05[dodo]
 * @why A comic's pages must come in the order they are drawn, on every device; its volume must land in its series by its
 *   own details or by its name; and an EPUB full of pictures, or any other ZIP, must not be taken for one.
 * @covers packages/dodo-core/src/comic.ts, packages/dodo-core/src/comicName.ts, packages/dodo-core/src/describe.ts, packages/dodo-core/src/zip.ts
 */
import { describe, expect, test } from "bun:test";
import { strToU8, zipSync, type Zippable } from "fflate";
import type { BookInfo } from "../src/bookInfo";
import { openCbz } from "../src/comic";
import { withFileName } from "../src/comicName";
import { describeBook } from "../src/describe";
import type { BookFileSource } from "../src/zip";

/** The smallest header a cover's size is read from: 2 by 3. */
const PNG = (mark: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 2, 0, 0, 0, 3, 8, 2, 0, 0, 0, mark]);
const source = (bytes: Uint8Array): BookFileSource => ({ size: bytes.length, read: async (offset, length) => bytes.slice(offset, offset + length) });
const cbz = (names: string[], details?: string, more: Zippable = {}) =>
  zipSync({ ...Object.fromEntries(names.map((name, index) => [name, PNG(index)])), ...(details === undefined ? {} : { "ComicInfo.xml": strToU8(details) }), ...more });
const open = async (...args: Parameters<typeof cbz>) => (await openCbz(source(cbz(...args))))!;
const details = (inner: string) => `<?xml version="1.0"?><ComicInfo xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">${inner}</ComicInfo>`;

describe("the pages of a comic", () => {
  test("2 goes before 10, folder by folder, and only pictures count", async () => {
    const { pages } = await open([
      "Ch 10/1.png", "Ch 2/10.png", "Ch 2/2.JPG", "Ch 2/002-003.webp", "Ch 2/cover.png", "000.png", "__MACOSX/Ch 2/._2.png", "Ch 2/.hidden.png",
    ], undefined, { "Ch 2/": new Uint8Array(), "Thumbs.db": new Uint8Array(3), "notes.txt": strToU8("hi") });
    expect(pages).toEqual(["000.png", "Ch 2/2.JPG", "Ch 2/002-003.webp", "Ch 2/10.png", "Ch 2/cover.png", "Ch 10/1.png"]);
  });

  test("two names written in an old alphabet stay two pages", async () => {
    const bytes = cbz(["pX1.png", "pY1.png"]);
    // 0x82 and 0x85 are é and à on an old PC, and neither is UTF-8.
    for (let at = 0; at < bytes.length - 2; at += 1) {
      if (bytes[at] !== 0x70 || bytes[at + 2] !== 0x31) continue;
      if (bytes[at + 1] === 0x58) bytes[at + 1] = 0x82;
      if (bytes[at + 1] === 0x59) bytes[at + 1] = 0x85;
    }
    const comic = (await openCbz(source(bytes)))!;
    expect(comic.pages).toHaveLength(2);
    expect(await Promise.all(comic.pages.map((page) => comic.readPage(page, 100)))).toEqual([PNG(0), PNG(1)]);
  });

  test("the cover is the page the details name, else the first", async () => {
    const names = ["1.png", "2.png", "3.png"];
    const pages = (image: string) => details(`<Pages><Page Image="0" Type="Advertisement"/><Page Image="${image}" Type="FrontCover"/></Pages>`);
    expect(await (await open(names)).readCover(100)).toEqual(PNG(0));
    expect(await (await open(names, pages("1"))).readCover(100)).toEqual(PNG(1));
    expect(await (await open(names, pages("99"))).readCover(100)).toEqual(PNG(0));
  });
});

describe("what a comic says about itself", () => {
  test("its details, with who wrote and who drew it", async () => {
    const { info, kind, rightToLeft } = await open(
      ["1.png"],
      details(`<Title>The Tests of the Ninja</Title><Series>Naruto</Series><Number>1</Number><Volume>2003</Volume><Summary>One &amp;amp; two.&lt;br&gt;Three.</Summary>
        <Year>2003</Year><Writer>Masashi Kishimoto, Jo Duffy</Writer><Penciller>Masashi Kishimoto</Penciller><Publisher>VIZ</Publisher>
        <LanguageISO>en-US</LanguageISO><GTIN>978-0-306-40615-7</GTIN><Manga>YesAndRightToLeft</Manga>`)
    );
    expect(info).toEqual({
      title: "The Tests of the Ninja", sortTitle: null, authors: ["Masashi Kishimoto", "Jo Duffy"], sortAuthor: "Kishimoto, Masashi",
      series: { title: "Naruto", position: 1 }, language: "en", publisher: "VIZ", publishedYear: 2003, isbn: "9780306406157", description: "One & two.\nThree.",
    });
    expect([kind, rightToLeft]).toEqual(["manga", true]);
  });

  test("a volume counts as the number unless it is a year; damaged details cost nothing else", async () => {
    const positionOf = async (inner: string) => (await open(["1.png"], details(`<Series>X</Series>${inner}`))).info.series?.position;
    expect(await positionOf("<Volume>4</Volume>")).toBe(4);
    expect(await positionOf("<Volume>1987</Volume>")).toBeNull();
    const broken = await open(["1.png"], "<ComicInfo><Title>");
    expect([broken.pages, broken.kind, broken.rightToLeft]).toEqual([["1.png"], "comic", false]);
  });
});

describe("what its file's name says", () => {
  const NOTHING: BookInfo = { title: null, sortTitle: null, authors: [], sortAuthor: "", series: null, language: null, publisher: null, publishedYear: null, isbn: null, description: null };
  const read = (name: string) => {
    const { title, series, publishedYear } = withFileName(NOTHING, name);
    return [title, series?.title ?? null, series?.position ?? null, publishedYear];
  };

  test.each([
    ["Naruto v01 (2003) (Digital) (scan).cbz", ["Naruto 1", "Naruto", 1, 2003]],
    ["One_Piece_Vol._12_[c100-108].cbz", ["One Piece 12", "One Piece", 12, null]],
    ["Berserk v03 c001-007.cbz", ["Berserk 3", "Berserk", 3, null]],
    ["Saga 001 (2012).cbz", ["Saga 1", "Saga", 1, 2012]],
    ["Blake et Mortimer - T02 - Le mystère de la Grande Pyramide.cbz", ["Le mystère de la Grande Pyramide", "Blake et Mortimer", 2, null]],
    ["Astérix 01 - Astérix le Gaulois.cbz", ["Astérix le Gaulois", "Astérix", 1, null]],
    ["The Amazing Spider-Man Vol. 2 #12.cbz", ["The Amazing Spider-Man Vol. 2 12", "The Amazing Spider-Man Vol. 2", 12, null]],
    ["Suske en Wiske Deel 5.cbz", ["Suske en Wiske 5", "Suske en Wiske", 5, null]],
    ["Naruto.v07.cbz", ["Naruto 7", "Naruto", 7, null]],
    ["Berserk (v01) [Dark Horse scans].cbz", ["Berserk 1", "Berserk", 1, null]],
    ["Berserk\\ \\(v42\\)\\ \\[Dark\\ Horse\\ scans\\].cbz", ["Berserk 42", "Berserk", 42, null]],
    ["Lastman [Tome 3] (2014).cbz", ["Lastman 3", "Lastman", 3, 2014]],
    ["Moon (v2 fixed) (c2c).cbz", ["Moon", null, null, null]],
    ["Bleach ch. 10.5.cbz", ["Bleach 10.5", "Bleach", 10.5, null]],
    ["Batman - Year One.cbz", ["Batman - Year One", null, null, null]],
    ["Spider-Man 2099.cbz", ["Spider-Man 2099", null, null, null]],
    ["300.cbz", ["300", null, null, null]],
    ["(scan).cbz", ["(scan)", null, null, null]],
  ])("%s", (name, expected) => {
    expect(read(name)).toEqual(expected as ReturnType<typeof read>);
  });

  test("it fills only what the details leave out", () => {
    const info = withFileName({ ...NOTHING, series: { title: "NARUTO", position: null }, publishedYear: 1999 }, "Naruto v01 (2003).cbz");
    expect([info.title, info.series, info.publishedYear]).toEqual(["NARUTO 1", { title: "NARUTO", position: 1 }, 1999]);
    expect(withFileName({ ...NOTHING, series: { title: "Moon", position: 2 } }, "scan.cbz").title).toBe("Moon 2");
  });
});

describe("telling a comic from other files", () => {
  const describeBytes = (bytes: Uint8Array) => describeBook(source(bytes));

  test("a ZIP of pictures is a CBZ, whose cover is checked like any other", async () => {
    const comic = await describeBytes(cbz(["1.png", "2.png"]));
    expect([comic.format, comic.kind, comic.chapters]).toEqual(["cbz", "comic", []]);
    expect(await comic.readCover()).toEqual(PNG(0));
  });

  test("an EPUB of pictures stays an EPUB, and another ZIP is refused", async () => {
    const container = `<container><rootfiles><rootfile full-path="a.opf"/></rootfiles></container>`;
    const epub = cbz(["1.png", "2.png", "3.png", "4.png"], undefined, { "META-INF/container.xml": strToU8(container), "a.opf": strToU8("<package><metadata/></package>") });
    expect((await describeBytes(epub)).format).toBe("epub");
    expect(describeBytes(zipSync({ "a.png": PNG(0), "b.txt": strToU8("b"), "c.txt": strToU8("c") }))).rejects.toThrow("not an EPUB file");
    expect(describeBytes(strToU8("hello"))).rejects.toThrow("not an EPUB file");
  });

  test("one that asks for a password is refused as locked", async () => {
    const bytes = cbz(["1.png"]);
    const directory = Buffer.from(bytes).indexOf(Buffer.from([0x50, 0x4b, 1, 2]));
    bytes[directory + 8]! |= 1;
    expect(describeBytes(bytes)).rejects.toThrow("locked_book: password");
  });
});

/**
 * @test-id DODO-INGEST-IMPORTER-001
 * @level unit
 * @req DODO-ADD-01[dodo]
 * @req DODO-ADD-02[dodo]
 * @req DODO-FMT-06[dodo]
 * @req DODO-READ-12[dodo]
 * @why Books picked on a computer go into the account's encrypted library: each file as sealed pieces on the book's own
 *   placement, its cover, one published library; the same file adds nothing twice (INGS-RESUME-01), a locked or broken
 *   file does not stop the others (DODO-FMT-03), and another device's save meanwhile is kept. A PDF goes in with the title, the author and the first page
 *   the app read out of it, whatever its name says. A Kindle file goes in when the reader can open it, never when it
 *   would only fail there. Runs against an in-memory server.
 * @covers packages/dodo-core/src/describe.ts, packages/dodo-ingest/src/importer.ts, packages/dodo-ingest/src/importJobs.ts, packages/dodo-ingest/src/publish.ts, packages/dodo-ingest/src/library.ts
 */
import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { LockedBookError } from "@space/dodo-core/bookInfo";
import { dodoBookIds } from "@space/dodo-core/bookOps";
import { pdfBookInfo } from "@space/dodo-core/pdf";
import { openCover } from "@space/library-import/covers";
import { kindle, kindleFile, kindleRecords } from "@space/dodo-core/testing/mobi";
import { decryptMediaObject } from "@space/media-crypto";
import { contentPlacementId } from "@space/shared/contentId";
import { importFailureReason } from "@space/shared/importFailure";
import { strToU8 } from "fflate";
import jpeg from "jpeg-js";
import type { ReadPdf } from "../src/importer";
import { importDodoFiles } from "../src/importJobs";
import { applyDodoOps, openDodoLibrary, serializeDodoLibrary } from "../src/library";
import { createFakeServer, epub, LOCKED_EPUB, picture } from "../testing/fakeImport";

const MIB = 1024 * 1024;
const libraryKeyBase64 = randomBytes(32).toString("base64");
const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

describe("importing books on a computer @req DODO-ADD-02[dodo]", () => {
  let dir: string;
  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "dodo-ingest-test-"));
  });
  afterAll(() => fs.rm(dir, { recursive: true, force: true }));

  const put = async (name: string, bytes: Uint8Array) => {
    const file = path.join(dir, name);
    await fs.writeFile(file, bytes);
    return file;
  };
  const run = (server: ReturnType<typeof createFakeServer>, files: string[], more: { log?: (message: string) => void; readPdf?: ReadPdf } = {}) =>
    importDodoFiles(files, {
      token: "t",
      userId: "u1",
      libraryKeyBase64,
      clientType: "dodo-desktop",
      transport: server.transport,
      readPdf: () => Promise.reject(new Error("no PDF expected")),
      ...more,
    });

  test("the file and its cover are stored sealed, and read back whole", async () => {
    const server = createFakeServer();
    // Incompressible, so the file takes three pieces.
    const bytes = epub("Around the Moon", { "c.jpg": picture(), "pad.bin": [new Uint8Array(randomBytes(2 * MIB + 77)), { level: 0 }] });
    const file = await put("moon.epub", bytes);
    expect(await run(server, [file])).toMatchObject({ imported: [file], skipped: [], failed: [], snapshotVersion: 1 });

    const { books, files, chunks } = server.library();
    expect(books).toMatchObject([{ title: "Around the Moon", authors: `["Jules Verne"]`, kind: "book" }]);
    expect(files).toMatchObject([{ name: "moon.epub", format: "epub", size_bytes: bytes.length, sha256: sha256(bytes) }]);
    expect(chunks).toHaveLength(3);
    const placement = `media/${contentPlacementId("dodo", "u1", sha256(bytes))}/`;
    expect(chunks.every(({ object_key }) => String(object_key).startsWith(placement))).toBe(true);
    const stored = Buffer.concat(chunks.map(({ object_key }) => decryptMediaObject(server.objects.get(String(object_key))!, libraryKeyBase64)));
    expect(sha256(stored)).toBe(sha256(bytes));
    const cover = jpeg.decode(await openCover(server.objects.get(String(books[0]!.cover_object_key))!, libraryKeyBase64));
    expect([cover.width, cover.height]).toEqual([60, 90]);
  });

  test("the same file twice in one import, then again later, is one book stored once", async () => {
    const server = createFakeServer();
    const bytes = epub("Twice");
    const files = [await put("one.epub", bytes), await put("two.epub", bytes)];
    const first = await run(server, files);
    expect([first.imported.length, first.skipped.length, first.failed.length]).toEqual([1, 1, 0]);
    const objects = server.objects.size;
    expect(await run(server, files)).toMatchObject({ imported: [], failed: [] });
    expect(server.library().books).toHaveLength(1);
    expect([server.objects.size, server.state.publishes]).toEqual([objects, 1]);
  });

  test("a locked file and a file that is no EPUB fail alone; a bad cover does not fail its book", async () => {
    const server = createFakeServer();
    const good = await put("good.epub", epub("Good", { "c.jpg": strToU8("not a picture") }));
    const locked = await put("locked.epub", LOCKED_EPUB);
    const text = await put("text.epub", strToU8("hello"));
    const result = await run(server, [locked, good, text]);
    expect(result.imported).toEqual([good]);
    expect(result.failed.map(({ file }) => file)).toEqual([locked, text]);
    expect(result.failed[0]!.error).toContain("locked_book: ");
    expect(result.failed[1]!.error).toContain("not an EPUB file");
    expect(server.library().books).toMatchObject([{ title: "Good", cover_object_key: null }]);
  });

  test("a PDF is known by its content and goes in with its own title and its first page", async () => {
    const server = createFakeServer();
    const bytes = strToU8("%PDF-1.7 a book");
    const file = await put("scan-0012.epub", bytes);
    const readPdf: ReadPdf = async (read) => {
      expect(sha256(read)).toBe(sha256(bytes));
      return { info: pdfBookInfo({ titles: ["Calculus Made Easy"], authors: ["Silvanus Thompson"], language: "en" }), chapters: [{ title: "I", start: 0 }], cover: picture() };
    };
    expect(await run(server, [file], { readPdf })).toMatchObject({ imported: [file], failed: [] });
    const { books, files } = server.library();
    expect(books).toMatchObject([{ title: "Calculus Made Easy", authors: `["Silvanus Thompson"]`, language: "en", kind: "book" }]);
    expect(files).toMatchObject([{ format: "pdf", size_bytes: bytes.length, chapters: `[{"title":"I","start":0}]` }]);
    const cover = jpeg.decode(await openCover(server.objects.get(String(books[0]!.cover_object_key))!, libraryKeyBase64));
    expect([cover.width, cover.height]).toEqual([60, 90]);
  });

  test("a PDF that names no title takes its file's; a locked and a broken one fail alone", async () => {
    const server = createFakeServer();
    const plain = await put("My notes.pdf", strToU8("%PDF-1.4 plain"));
    const password = await put("password.pdf", strToU8("%PDF-1.4 locked"));
    const adobe = await put("adobe.pdf", strToU8("%PDF-1.4 locked /Filter/EBX_HANDLER"));
    const broken = await put("broken.pdf", strToU8("%PDF-1.4 broken"));
    const readPdf: ReadPdf = async (bytes) => {
      const text = new TextDecoder().decode(bytes);
      if (text.includes("locked")) throw new LockedBookError(text.includes("EBX_HANDLER") ? "adobe" : "password");
      if (text.includes("broken")) throw new Error("Invalid PDF structure.");
      return { info: pdfBookInfo({ titles: ["untitled"], authors: [], language: null }), chapters: [], cover: null };
    };
    const result = await run(server, [password, plain, adobe, broken], { readPdf });
    expect(result.imported).toEqual([plain]);
    expect(Object.fromEntries(result.failed.map(({ file, error }) => [path.basename(file), error]))).toEqual({
      "password.pdf": "locked_book: password",
      "adobe.pdf": "locked_book: adobe",
      "broken.pdf": "unreadable PDF: Invalid PDF structure.",
    });
    expect(server.library().books).toMatchObject([{ title: "My notes", cover_object_key: null }]);
  });

  test("a Kindle file goes in as the older or the newer kind, with its own title and cover", async () => {
    const server = createFakeServer();
    const book = {
      text: "<html><body><p>Down the hole.</p></body></html>",
      sections: [{ head: "<html><body>", fragments: ["<p>Down the hole.</p>"], tail: "</body></html>" }],
      about: [[100, "Lewis Carroll"], [201, 0], [524, "en"]] as [number, string | number][],
      resources: [picture()],
    };
    const files = [
      await put("1.epub", kindle({ ...book, title: "Older" })),
      await put("2.mobi", kindle({ ...book, title: "Newer", version: 8 })),
      await put("3.azw", kindle({ ...book, title: "Both", newer: { sections: book.sections } })),
    ];
    expect(await run(server, files)).toMatchObject({ imported: files, failed: [] });
    const { books, files: stored } = server.library();
    const formats = Object.fromEntries(stored.map(({ book_id, format }) => [books.find(({ id }) => id === book_id)!.title, format]));
    expect(formats).toEqual({ Older: "mobi", Newer: "azw3", Both: "mobi" });
    for (const row of books) {
      expect(row).toMatchObject({ authors: `["Lewis Carroll"]`, language: "en", kind: "book" });
      const cover = jpeg.decode(await openCover(server.objects.get(String(row.cover_object_key))!, libraryKeyBase64));
      expect([cover.width, cover.height]).toEqual([60, 90]);
    }
  });

  test("a Kindle file Amazon locked, and those the reader could not open, fail alone", async () => {
    const server = createFakeServer();
    const text = "<html><body><p>Text</p></body></html>";
    const good = await put("good.mobi", kindle({ text, title: "Good" }));
    const locked = await put("locked.azw", kindle({ text, encryption: 2 }));
    const whole = kindle({ text });
    const cut = await put("cut.mobi", whole.slice(0, whole.length / 2));
    // Its header and text read, its tables ("INDX") are blank.
    const newer = kindleRecords({ version: 8, sections: [{ head: "<html>", fragments: ["<p>a</p>"], tail: "" }] });
    const noChapters = await put("chapters.azw3", kindleFile(newer.map((record) => (record[0] === 0x49 ? new Uint8Array(record.length) : record))));
    const result = await run(server, [locked, good, cut, noChapters]);
    expect(result.imported).toEqual([good]);
    expect(result.failed.map(({ file }) => path.basename(file))).toEqual(["locked.azw", "cut.mobi", "chapters.azw3"]);
    expect(result.failed.map(({ error }) => importFailureReason(error))).toEqual(["other", "unreadable", "unreadable"]);
    expect(result.failed[0]!.error).toBe("locked_book: amazon");
  });

  test("a cut while the cover is stored fails the file instead of adding a book without its cover", async () => {
    const server = createFakeServer();
    server.state.failUploadOnce = (_size, placed) => !placed;
    const file = await put("cut.epub", epub("Cut", { "c.jpg": picture() }));
    expect(await run(server, [file])).toMatchObject({ imported: [], failed: [{ file, error: "fetch failed" }] });
    expect(server.library().books).toEqual([]);
    expect((await run(server, [file])).imported).toEqual([file]);
    expect(server.library().books[0]!.cover_object_key).not.toBeNull();
  });

  test("a publish that fails goes out again with its book", async () => {
    const server = createFakeServer();
    server.state.failPublishes = 1;
    const file = await put("again.epub", epub("Again"));
    expect((await run(server, [file])).imported).toEqual([file]);
    expect(server.library().books).toMatchObject([{ title: "Again" }]);
  });

  test("another device's save meanwhile is kept, with its own words for the same book and series", async () => {
    const server = createFakeServer();
    const series = `<meta property="belongs-to-collection" id="s">Voyages</meta>`;
    const shared = epub("Shared", {}, series);
    const mine = await put("shared.epub", shared);
    const other = await put("other.epub", epub("Other", {}, series));

    // The other device imported the same file and renamed the book and its series there.
    const device = createFakeServer();
    await run(device, [mine]);
    const db = openDodoLibrary(device.state.dbBytes);
    db.exec("UPDATE books SET title = 'Renamed there'; UPDATE series SET title = 'My Voyages'");
    const theirs = serializeDodoLibrary(db);
    db.close();
    server.state.beforePublish = () => Object.assign(server.state, { version: 1, dbBytes: theirs });

    const result = await run(server, [mine, other]);
    expect(result.failed).toEqual([]);
    const { books, series: kept, files } = server.library();
    expect(books.map(({ title }) => title)).toEqual(["Other", "Renamed there"]);
    expect(kept).toMatchObject([{ title: "My Voyages" }]);
    expect(files).toHaveLength(2);
    expect(books.map(({ id }) => id)).toContain(dodoBookIds(sha256(shared)).bookId);
  });

  test("a library a newer Dodo wrote is refused, never written over", async () => {
    const server = createFakeServer();
    const db = openDodoLibrary(null);
    db.exec("PRAGMA user_version = 99");
    Object.assign(server.state, { version: 4, dbBytes: serializeDodoLibrary(db) });
    db.close();
    await expect(run(server, [await put("new.epub", epub("New"))])).rejects.toThrow();
    expect(server.state.publishes).toBe(0);
  });

  test("ops that fail half way leave the library as it was", () => {
    const db = openDodoLibrary(null);
    const row = { id: "se-1", title: "Voyages" };
    expect(() => applyDodoOps(db, [{ type: "series.upsert", payload: row } as never, { type: "nonsense" } as never])).toThrow();
    expect(db.prepare("SELECT count(*) AS n FROM series").get()).toEqual({ n: 0 });
    db.close();
  });
});

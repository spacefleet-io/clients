/**
 * @test-id DODO-INGEST-IMPORTER-001
 * @level unit
 * @req DODO-ADD-01[dodo]
 * @req DODO-ADD-02[dodo]
 * @req DODO-FMT-01[dodo]
 * @req DODO-FMT-05[dodo]
 * @req DODO-FMT-12[dodo]
 * @req DODO-FMT-14[dodo]
 * @req DODO-FMT-06[dodo]
 * @req DODO-FMT-10[dodo]
 * @req DODO-READ-12[dodo]
 * @req INGS-RESUME-01[dodo]
 * @why Books picked on a computer go into the account's encrypted library: each file as sealed pieces on the book's own
 *   placement, its cover, one published library; the same file adds nothing twice (INGS-RESUME-01), a locked or broken
 *   file does not stop the others (DODO-FMT-03), and another device's save meanwhile is kept. A PDF goes in with the title, the author and the first page
 *   the app read out of it, whatever its name says. A Kindle file goes in when the reader can open it, never when it
 *   would only fail there. A comic goes in by its pages, with its series, and is never held whole. Runs against an in-memory server.
 * @covers packages/dodo-core/src/describe.ts, packages/dodo-ingest/src/importer.ts, packages/dodo-ingest/src/importJobs.ts, packages/dodo-ingest/src/publish.ts, packages/dodo-ingest/src/library.ts
 */
import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { LockedBookError } from "@space/dodo-core/bookInfo";
import { dodoBookIds } from "@space/dodo-core/bookOps";
import { pdfBookInfo } from "@space/dodo-core/pdf";
import { openCover } from "@space/library-import/covers";
import { kindle, kindleFile, kindleRecords } from "@space/dodo-core/testing/mobi";
import { passageIn } from "@space/dodo-core/testing/texts";
import { decryptMediaObject } from "@space/media-crypto";
import { importFailureReason } from "@space/shared/importFailure";
import { storedFileNames } from "@space/shared/storedNames";
import { strToU8, zipSync } from "fflate";
import jpeg from "jpeg-js";
import type { DodoImportOptions, DrawCover, DescribeInPage } from "../src/importer";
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
  const run = (server: ReturnType<typeof createFakeServer>, files: string[], more: { log?: (message: string) => void; describeInPage?: DescribeInPage; drawCover?: DrawCover; signal?: AbortSignal; onProgress?: DodoImportOptions["onProgress"]; retryWait?: DodoImportOptions["retryWait"] } = {}) =>
    importDodoFiles(files, {
      token: "t",
      userId: "u1",
      libraryKeyBase64,
      clientType: "dodo-desktop",
      transport: server.transport,
      describeInPage: () => Promise.reject(new Error("no PDF expected")),
      drawCover: () => Promise.reject(new Error("no drawing expected")),
      retryWait: async () => {},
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
    const names = storedFileNames({ libraryKey: Buffer.from(libraryKeyBase64, "base64"), appId: "dodo", fileHash: sha256(bytes) });
    expect(chunks.map(({ object_key }) => object_key)).toEqual([0, 1, 2].map((idx) => `media/${names.placementId}/${names.piece("whole", idx)}`));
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

  test("a book added with a wrong language gets the right one when its file is added again, and nothing else of it changes", async () => {
    const server = createFakeServer();
    const words = Array.from({ length: 60 }, (_, number) => `<p>${passageIn("en", number)}</p>`).join("");
    const file = await put("declared-french.mobi", kindle({ text: `<html><body>${words}</body></html>`, title: "A tale", about: [[503, "A tale"], [524, "fr"]] }));
    await run(server, [file]);
    expect(server.library().books[0]!.language).toBe("en");

    // As an app that believed the file had added it, and as the user renamed it since.
    const db = openDodoLibrary(server.state.dbBytes);
    db.exec("UPDATE books SET language = 'fr', title = 'My tale'");
    server.state.dbBytes = serializeDodoLibrary(db);
    db.close();
    const { files, chunks, books } = server.library();
    const objects = server.objects.size;
    expect(await run(server, [file])).toMatchObject({ imported: [], skipped: [file], failed: [] });
    expect(server.library()).toMatchObject({ files, chunks, books: [{ ...books[0], language: "en" }] });
    expect([server.objects.size, server.state.publishes]).toEqual([objects, 2]);

    expect(await run(server, [file])).toMatchObject({ imported: [], skipped: [file], failed: [] });
    expect(server.state.publishes).toBe(2);
  });

  test("a lost connection pauses the import, says so, and the book goes in by itself @req INGS-RESUME-01[dodo]", async () => {
    const server = createFakeServer();
    const file = await put("cut-off.epub", epub("Cut off", { "c.jpg": picture(), "pad.bin": [new Uint8Array(randomBytes(2 * MIB + 77)), { level: 0 }] }));
    let tries = 0;
    let offline = true;
    server.state.beforeUpload = async () => {
      tries += 1;
      if (offline) throw new Error("fetch failed");
    };
    const waiting: boolean[] = [];
    const result = await run(server, [file], {
      onProgress: (progress) => {
        if (waiting.at(-1) !== progress.waiting) waiting.push(progress.waiting);
      },
      // The connection is back after ten rounds.
      retryWait: async () => {
        if (tries >= 30) offline = false;
      },
    });
    expect(result).toMatchObject({ imported: [file], failed: [] });
    expect(waiting).toEqual([false, true, false]);
    expect(server.library().books[0]!.cover_object_key).not.toBeNull();
  });

  test("a stop while the connection is lost ends the import at once @req INGS-RESUME-01[dodo]", async () => {
    const server = createFakeServer();
    const stop = new AbortController();
    server.state.beforeUpload = () => Promise.reject(new Error("fetch failed"));
    const file = await put("stopped.epub", epub("Stopped"));
    await expect(run(server, [file], { signal: stop.signal, retryWait: async () => stop.abort(new Error("stopped by the user")) })).rejects.toThrow("stopped by the user");
    expect(server.state.publishes).toBe(0);
  });

  test("an upload the storage refuses is carried on under the same names by the next import, so nothing is stored twice", async () => {
    const server = createFakeServer();
    server.state.uploadError = new Error("storage said no");
    const file = await put("cut.epub", epub("Cut", { "pad.bin": [new Uint8Array(randomBytes(2 * MIB + 77)), { level: 0 }] }));
    let placed = 0;
    server.state.failUploadOnce = (_payload, isPlaced) => isPlaced && ++placed === 3;
    expect(await run(server, [file])).toMatchObject({ imported: [], failed: [{ file }] });
    expect(server.objects.size).toBeGreaterThan(0);
    expect(await run(server, [file])).toMatchObject({ imported: [file], failed: [] });
    expect([...server.objects.keys()].sort()).toEqual(server.library().chunks.map(({ object_key }) => String(object_key)).sort());
  });

  test("a library whose pieces have the names of an earlier version keeps them, and the same file adds nothing", async () => {
    const server = createFakeServer();
    const bytes = epub("Older");
    const file = await put("older.epub", bytes);
    await run(server, [file]);
    const [stored] = server.library().chunks;
    const oldKey = "media/22222222-2222-4222-8222-222222222222/bf-0123/chunk-00000";
    server.objects.set(oldKey, server.objects.get(String(stored!.object_key))!);
    server.objects.delete(String(stored!.object_key));
    const db = openDodoLibrary(server.state.dbBytes);
    db.prepare("UPDATE book_file_chunks SET object_key = ?").run(oldKey);
    server.state.dbBytes = serializeDodoLibrary(db);
    db.close();
    const objects = [...server.objects.keys()];

    expect(await run(server, [file])).toMatchObject({ imported: [], skipped: [file], failed: [] });
    expect([...server.objects.keys()]).toEqual(objects);
    expect(await run(server, [await put("newer.epub", epub("Newer"))])).toMatchObject({ failed: [], snapshotVersion: 2 });
    expect(server.library().chunks.map(({ object_key }) => object_key)).toContain(oldKey);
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
    const describeInPage: DescribeInPage = async (source, page) => {
      expect([page, sha256(await source.read(0, source.size))]).toEqual(["pdf", sha256(bytes)]);
      return { format: "pdf", kind: "book", info: pdfBookInfo({ titles: ["Calculus Made Easy"], authors: ["Silvanus Thompson"], language: "en" }), chapters: [{ title: "I", start: 0 }], pageList: null, cover: picture() };
    };
    expect(await run(server, [file], { describeInPage })).toMatchObject({ imported: [file], failed: [] });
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
    const describeInPage: DescribeInPage = async (source) => {
      const text = new TextDecoder().decode(await source.read(0, source.size));
      if (text.includes("locked")) throw new LockedBookError(text.includes("EBX_HANDLER") ? "adobe" : "password");
      if (text.includes("broken")) throw new Error("Invalid PDF structure.");
      return { format: "pdf", kind: "book", info: pdfBookInfo({ titles: ["untitled"], authors: [], language: null }), chapters: [], pageList: null, cover: null };
    };
    const result = await run(server, [password, plain, adobe, broken], { describeInPage });
    expect(result.imported).toEqual([plain]);
    expect(Object.fromEntries(result.failed.map(({ file, error }) => [path.basename(file), error]))).toEqual({
      "password.pdf": "locked_book: password",
      "adobe.pdf": "locked_book: adobe",
      "broken.pdf": "unreadable PDF: Invalid PDF structure.",
    });
    expect(server.library().books).toMatchObject([{ title: "My notes", cover_object_key: null }]);
  });

  test("what a file does not say comes from Calibre's description beside it, and nothing else does", async () => {
    const server = createFakeServer();
    const folder = path.join(dir, "Verne", "Moon (1)");
    await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(
      path.join(folder, "metadata.opf"),
      `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf"><dc:title>Around the Moon: a sequel</dc:title><dc:creator opf:role="aut" opf:file-as="Verne, Jules">Jules Verne</dc:creator><meta name="calibre:series" content="Moon"/><meta name="calibre:series_index" content="2"/></metadata></package>`
    );
    const files = [await put("Verne/Moon (1)/Around the Moon - a seq - Jules Verne.pdf", strToU8("%PDF-1.7 0")), await put("Verne/Moon (1)/other.pdf", strToU8("%PDF-1.7 1")), await put("Around_the_Moon.pdf", strToU8("%PDF-1.7 2"))];
    const says = [pdfBookInfo({ titles: [], authors: [], language: "fr" }), pdfBookInfo({ titles: ["Its own title"], authors: [], language: null }), pdfBookInfo({ titles: [], authors: [], language: null })];
    const describeInPage: DescribeInPage = async (source) => ({ format: "pdf", kind: "book", info: says[Number(new TextDecoder().decode(await source.read(9, 1)))]!, chapters: [], pageList: null, cover: null });
    expect((await run(server, files, { describeInPage })).failed).toEqual([]);
    const books = server.library().books as Array<{ title: string; authors: string; language: string | null; series_position: number | null }>;
    expect(books.map(({ title, authors, language, series_position }) => [title, authors, language, series_position]).sort()).toEqual([
      ["Around the Moon", "[]", null, null],
      ["Around the Moon: a sequel", `["Jules Verne"]`, "fr", 2],
      ["Its own title", `["Jules Verne"]`, null, 2],
    ]);
  });

  test("a file without a cover takes the one Calibre keeps in its folder; a picture beside other files is left alone", async () => {
    const server = createFakeServer();
    const kept = path.join(dir, "Lee", "Tides (4)");
    const loose = path.join(dir, "loose");
    for (const folder of [kept, loose]) {
      await fs.mkdir(folder, { recursive: true });
      await fs.writeFile(path.join(folder, "cover.jpg"), picture());
    }
    await fs.writeFile(path.join(kept, "metadata.opf"), "<package/>");
    const files = [await put("Lee/Tides (4)/tides.epub", epub("Tides", {})), await put("loose/winds.epub", epub("Winds", {}))];
    expect((await run(server, files)).failed).toEqual([]);
    const covers = new Map(server.library().books.map(({ title, cover_object_key }) => [title, cover_object_key]));
    expect(covers.get("Winds")).toBeNull();
    const cover = await openCover(server.objects.get(String(covers.get("Tides")))!, libraryKeyBase64);
    expect(jpeg.decode(cover).width).toBeGreaterThan(0);
  });

  test("a comic goes in with its series, its volume and its first page, never held whole; a manga as one", async () => {
    const server = createFakeServer();
    const comic = zipSync({ "10.jpg": strToU8("later"), "2.jpg": picture(), "pad.png": [new Uint8Array(randomBytes(2 * MIB)), { level: 0 }] });
    const files = [
      await put("Strand Tales v03 (1894).cbz", comic),
      await put("whatever.zip.cbz", zipSync({ "1.jpg": picture(), "ComicInfo.xml": strToU8("<ComicInfo><Series>Moon</Series><Number>2</Number><Writer>Ann Lee</Writer><Manga>YesAndRightToLeft</Manga></ComicInfo>") })),
    ];
    const whole = spyOn(fs, "readFile");
    const result = await run(server, files);
    const readWhole = whole.mock.calls.map(([file]) => file).filter((file) => files.includes(String(file)));
    whole.mockRestore();
    expect(result).toMatchObject({ imported: files, failed: [] });
    expect(readWhole).toEqual([]);

    const { books, files: rows, series, chunks } = server.library();
    books.sort((a, b) => String(a.title).localeCompare(String(b.title)));
    const titles = new Map(series.map(({ id, title }) => [id, title]));
    expect(books.map(({ kind, title, series_id, series_position, authors }) => [kind, title, titles.get(series_id as string), series_position, authors])).toEqual([
      ["manga", "Moon 2", "Moon", 2, `["Ann Lee"]`],
      ["comic", "Strand Tales 3", "Strand Tales", 3, "[]"],
    ]);
    expect(rows.map(({ format }) => format)).toEqual(["cbz", "cbz"]);
    const { fileId } = dodoBookIds(sha256(comic));
    const stored = chunks.filter(({ book_file_id }) => book_file_id === fileId).map(({ object_key }) => decryptMediaObject(server.objects.get(String(object_key))!, libraryKeyBase64));
    expect([stored.length, sha256(Buffer.concat(stored))]).toEqual([3, sha256(comic)]);
    for (const { cover_object_key } of books) {
      const cover = jpeg.decode(await openCover(server.objects.get(String(cover_object_key))!, libraryKeyBase64));
      expect([cover.width, cover.height]).toEqual([60, 90]);
    }
  });

  test("a CBR is known by its content, read by parts away from this process, and named by its file; a damaged and a locked one fail alone @req DODO-FMT-11[dodo]", async () => {
    const server = createFakeServer();
    const PAGES = { rightToLeft: true, files: [[61, 9], [40, 12]] as const, pages: [1, 0] };
    const rar = (text: string) => Buffer.concat([strToU8("Rar!\x1a\x07\x01\x00" + text), new Uint8Array(randomBytes(MIB))]);
    const [good, broken, locked] = [await put("Strand Tales v03 (1894).cbz", rar("manga")), await put("broken.cbr", rar("broken")), await put("locked.cbr", rar("locked"))];
    const describeInPage: DescribeInPage = async (source, page) => {
      expect(page).toBe("book");
      const text = new TextDecoder("latin1").decode(await source.read(0, 40));
      if (text.includes("locked")) throw new LockedBookError("password");
      if (text.includes("broken")) throw new Error("the RAR archive cannot be read (12)");
      return { format: "cbr", kind: "manga", info: pdfBookInfo({ titles: [], authors: [], language: null }), chapters: [], pageList: PAGES, cover: picture() };
    };
    const whole = spyOn(fs, "readFile");
    const result = await run(server, [good, broken, locked], { describeInPage });
    const readWhole = whole.mock.calls.map(([file]) => String(file)).filter((file) => file === good);
    whole.mockRestore();
    expect(readWhole).toEqual([]);
    expect(result.imported).toEqual([good]);
    expect(Object.fromEntries(result.failed.map(({ file, error }) => [path.basename(file), error]))).toEqual({
      "broken.cbr": "unreadable CBR: the RAR archive cannot be read (12)",
      "locked.cbr": "locked_book: password",
    });
    const { books, files, comicPages } = server.library();
    expect(books).toMatchObject([{ kind: "manga", title: "Strand Tales 3", series_position: 3, published_year: 1894 }]);
    expect(books[0]!.cover_object_key).not.toBeNull();
    expect(files).toMatchObject([{ format: "cbr" }]);
    // @req DODO-FMT-13[dodo]
    expect(comicPages.map(({ pages }) => JSON.parse(String(pages)))).toEqual([PAGES]);
  });

  test("a cover this process cannot decode is drawn by the app, unless its size is one no app should decode", async () => {
    const server = createFakeServer();
    const webp = (width: number, height: number) => {
      const bytes = new Uint8Array(32);
      bytes.set(strToU8("RIFF"), 0);
      bytes.set(strToU8("WEBPVP8L"), 8);
      new DataView(bytes.buffer).setUint32(21, (width - 1) | ((height - 1) << 14), true);
      return bytes;
    };
    const page = webp(60, 90);
    const files = [await put("a.cbz", zipSync({ "1.webp": page })), await put("b.cbz", zipSync({ "1.webp": webp(16_000, 16_000) })), await put("c.cbz", zipSync({ "1.webp": webp(61, 90) }))];
    const drawn: Uint8Array[] = [];
    const drawCover: DrawCover = async (bytes) => {
      drawn.push(bytes);
      if (sha256(bytes) !== sha256(page)) throw new Error("its page stopped");
      return picture();
    };
    expect(await run(server, files, { drawCover })).toMatchObject({ imported: files, failed: [] });
    expect(drawn).toHaveLength(2);
    const covers = Object.fromEntries(server.library().books.map(({ title, cover_object_key }) => [title, cover_object_key]));
    expect(covers).toMatchObject({ b: null, c: null });
    expect(jpeg.decode(await openCover(server.objects.get(String(covers.a))!, libraryKeyBase64)).height).toBe(90);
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

  test("a cover the storage refuses fails the file instead of adding a book without its cover", async () => {
    const server = createFakeServer();
    server.state.uploadError = new Error("storage said no");
    server.state.failUploadOnce = (_size, placed) => !placed;
    const file = await put("cut.epub", epub("Cut", { "c.jpg": picture() }));
    expect(await run(server, [file])).toMatchObject({ imported: [], failed: [{ file, error: "storage said no" }] });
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

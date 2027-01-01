/**
 * @test-id DODO-CORE-READING-001
 * @level unit
 * @req DODO-LISTEN-01[dodo]
 * @req DODO-LIB-02[dodo]
 * @req DODO-LIB-13[dodo]
 * @req DODO-OFFL-01[dodo]
 * @req DODO-OFFL-04[dodo]
 * @req DODO-SYNC-01[dodo]
 * @req DODO-SYNC-02[dodo]
 * @req DODO-SYNC-03[dodo]
 * @why A book with a text and a recording opens as either, at the profile's one place; a recording that is played is
 *   fetched part by part and leaves nothing on the device. Saved by hand, it is here whole, through the device's own
 *   downloader where there is one, which must hold up no text and lose nothing at a restart.
 * @covers packages/dodo-core/src/reading.ts, packages/dodo-core/src/chapterMatch.ts
 */
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { type ComicPageList, dodoLibraryMigrationStatements, dodoOpStatements } from "@space/dodo-library-db-definition";
import { pageListOps, type PageListRow, pageListRowsSql } from "../src/pageList";
import { type BookChunkRow, bookChunksSql, bookFilesOf, type BookReadingOptions, createBookReading, finishedBooks } from "../src/reading";

const SIZE = 30;
const library = () => {
  const db = new Database(":memory:");
  for (const statement of dodoLibraryMigrationStatements(0)) db.run(statement);
  const file = (book: string, id: string, format: string, createdAt: number) => {
    db.run("INSERT INTO book_files (id, book_id, format, name, size_bytes, sha256, created_at) VALUES (?, ?, ?, 'f', ?, ?, ?)", [id, book, format, SIZE, id, createdAt]);
    for (let idx = 0; idx < 3; idx++) {
      db.run("INSERT INTO book_file_chunks (book_file_id, idx, object_key, plain_offset, plain_size) VALUES (?, ?, ?, ?, 10)", [id, idx, `${id}/${idx}`, idx * 10]);
    }
    if (format !== "epub" && format !== "cbr") db.run("INSERT INTO audiobooks (book_file_id, narrators, duration_ms, parts, chapters) VALUES (?, '[]', 1000, '[]', '[]')", [id]);
  };
  for (const id of ["both", "sound", "comic"]) {
    db.run("INSERT INTO books (id, kind, title, sort_title, authors, sort_author, created_at) VALUES (?, 'book', ?, ?, '[]', '', 1)", [id, id, id]);
  }
  db.run("INSERT INTO books (id, kind, title, sort_title, authors, sort_author, created_at, joined_to) VALUES ('spoken', 'book', 'both', 'both', '[]', '', 1, 'both')");
  file("spoken", "late", "mp3", 3);
  file("both", "text", "epub", 2);
  file("spoken", "first", "m4b", 1);
  file("sound", "alone", "m4b", 1);
  file("comic", "pages", "cbr", 1);
  db.run("INSERT INTO comic_pages (book_file_id, pages) VALUES ('pages', '[1]')");
  return db;
};

test("a book's text, a comic's pages and the first recording are told apart", () => {
  const db = library();
  const files = bookFilesOf(db.prepare(bookChunksSql(false)).all() as BookChunkRow[]);
  const ids = [...files].map(([book, { text, recording }]) => [book, text?.fileId, recording?.fileId]);
  expect(ids.sort()).toEqual([["both", "text", "first"], ["comic", "pages", undefined], ["sound", undefined, "alone"], ["spoken", "text", "first"]]);
  expect(files.get("both")!.recording!.chunks.map(({ plainOffset }) => plainOffset)).toEqual([0, 10, 20]);
  const one = (id: string) => bookFilesOf(db.prepare(bookChunksSql(true)).all(id) as BookChunkRow[]);
  expect(one("sound").size).toBe(1);
  expect(one("spoken").get("spoken")).toMatchObject({ text: { bookId: "both", fileId: "text" }, recording: { bookId: "spoken", fileId: "first" } });
  expect(one("both")).toEqual(one("spoken"));
});

/** One device: the pieces it holds, what it downloads, and its library with one place of Ann's. */
const device = (options: Partial<BookReadingOptions> = {}, db = library(), reached = { fileId: "text", fraction: 0.5 }) => {
  const kept = new Map<string, Uint8Array>();
  const downloads: string[] = [];
  const account = { userId: "u", token: "t", libraryKeyBase64: "k" };
  let text: string | null = null;
  const reading = createBookReading({
    storage: { read: async () => null, write: async () => {} },
    newId: () => "id",
    account: () => account,
    profileId: () => "ann",
    kept: {
      list: { read: async () => text, write: async (next) => void (text = next) },
      pieces: {
        read: async (key) => kept.get(key) ?? null,
        write: async (key, sealed) => void kept.set(key, sealed),
        remove: async (keys) => keys.forEach((key) => kept.delete(key)),
        sweep: async () => {},
      },
    },
    library: {
      open: async () => {},
      refresh: async () => {},
      files: (bookId) => bookFilesOf(db.prepare(bookChunksSql(true)).all(bookId) as BookChunkRow[]).get(bookId) ?? null,
      records: () => ({
        positions: [{ profileId: "ann", bookId: "both", ...reached, cfi: "epubcfi(/6/4)", seq: 1, device: "other", savedAt: 1 }],
        looks: [],
        marks: [],
        views: [],
        shelves: new Map(),
        books: new Map([["both", "both"], ["spoken", "both"], ["sound", "sound"]]),
      }),
      editRecords: async () => {},
      keepPageList: async (fileId, pageList) => {
        const { sql, params } = pageListRowsSql(fileId);
        const ops = pageListOps(db.prepare(sql).all(...params) as PageListRow[], pageList);
        for (const op of ops) for (const { sql, params } of dodoOpStatements(op)) db.prepare(sql).run(...params);
      },
    },
    download: async (_token, key) => {
      downloads.push(key);
      return new Uint8Array(10).fill(Number(key.at(-1)));
    },
    unseal: (sealed) => sealed,
    log: () => {},
    fail: (line) => {
      throw new Error(line);
    },
    ...options,
  });
  return { reading, kept, downloads };
};

test("a recording opens at the place the profile left in the text, and only what plays is downloaded, never kept", async () => {
  const { reading, kept, downloads } = device();
  await reading.load();
  const opened = await reading.openRecording("both");
  expect(opened).toMatchObject({ ok: true, file: { fileId: "first", sizeBytes: SIZE }, place: { cfi: "", fraction: 0.5 }, kept: false });
  expect(downloads).toEqual([]);
  expect([...(await reading.read(18, 4))]).toEqual([1, 1, 2, 2]);
  expect(downloads.sort()).toEqual(["first/1", "first/2"]);
  await reading.close();
  expect(kept.size).toBe(0);
  expect(reading.kept.view()).toEqual({ books: [], waiting: [] });
});

test("switching keeps the chapter when the two list the same ones, and else the share of the whole book", async () => {
  // The recording has a long preface the text lacks: its chapters are those of the text, later.
  const names = ["The Sea", "The Moon", "A Storm", "Home"];
  const texts = [0, 0.1, 0.4, 0.6].map((start, index) => ({ title: names[index], start }));
  const recorded = [200, 280, 520, 680].map((startMs, index) => ({ title: names[index], startMs }));
  const switched = async (kind: "text" | "recording", reached: { fileId: string; fraction: number }, chapters: string) => {
    const db = library();
    db.run("UPDATE book_files SET chapters = ? WHERE id = 'text'", [chapters]);
    db.run("UPDATE audiobooks SET chapters = ? WHERE book_file_id = 'first'", [JSON.stringify([{ title: "Preface", startMs: 0 }, ...recorded])]);
    const { reading } = device({}, db, reached);
    await reading.load();
    const opened = kind === "text" ? await reading.open("both") : await reading.openRecording("both");
    if (!opened.ok) throw new Error("not opened");
    await reading.close();
    return opened.place && { ...opened.place, fraction: Number(opened.place.fraction.toFixed(6)) };
  };
  const listed = JSON.stringify(texts);
  expect(await switched("recording", { fileId: "text", fraction: 0.5 }, listed)).toEqual({ cfi: "", fraction: 0.6 });
  expect(await switched("text", { fileId: "first", fraction: 0.6 }, listed)).toEqual({ cfi: "", fraction: 0.5 });
  expect(await switched("recording", { fileId: "text", fraction: 0.5 }, "[]")).toEqual({ cfi: "", fraction: 0.5 });
  expect(await switched("text", { fileId: "text", fraction: 0.5 }, listed)).toEqual({ cfi: "epubcfi(/6/4)", fraction: 0.5 });
});

test("a book opened where its other version was left can read that version, as it was left, without keeping any of it", async () => {
  const { reading, kept, downloads } = device();
  await reading.load();
  const text = { bookId: "both", fileId: "text", sizeBytes: SIZE };
  expect(await reading.openRecording("both")).toMatchObject({ ok: true, other: { file: text, durationMs: 1000, place: { cfi: "epubcfi(/6/4)", fraction: 0.5 }, kept: false } });
  expect([...(await reading.readOther(8, 4))]).toEqual([0, 0, 1, 1]);
  expect(downloads.sort()).toEqual(["text/0", "text/1"]);
  expect(kept.size).toBe(0);
  await reading.close();
  await expect(reading.readOther(0, 1)).rejects.toThrow();

  await reading.save(["both"]);
  await reading.fetchSaved();
  downloads.length = 0;
  expect(await reading.openRecording("both")).toMatchObject({ other: { kept: true } });
  expect([...(await reading.readOther(0, 2))]).toEqual([0, 0]);
  expect(downloads).toEqual([]);
});

test("a book opened at its own place, or alone, has no other version to match", async () => {
  const { reading } = device();
  await reading.load();
  expect(await reading.open("both")).toMatchObject({ ok: true, other: null });
  await expect(reading.readOther(0, 1)).rejects.toThrow();
  expect(await reading.openRecording("sound")).toMatchObject({ ok: true, other: null });
});

// @req DODO-FMT-13[dodo]
test("a book is read once its end is reached, for the profile that reads, and no longer when it is started again", async () => {
  const { reading } = device({}, library(), { fileId: "text", fraction: 0.985 });
  await reading.load();
  const read = async () => [...finishedBooks(await reading.places())];
  expect(await reading.places()).toMatchObject([{ bookId: "both", fraction: 0.985 }]);
  expect(await read()).toEqual([]);
  await reading.open("both");
  reading.move({ cfi: "end", fraction: 0.99 });
  expect(await read()).toEqual(["both"]);
  reading.move({ cfi: "start", fraction: 0 });
  expect(await read()).toEqual([]);
  await reading.close();
  const nobody = device({ profileId: () => null }).reading;
  await nobody.load();
  expect(await nobody.places()).toEqual([]);
});

test("a comic opens with the list of its pages, and any other book without one", async () => {
  const { reading } = device();
  await reading.load();
  expect(await reading.open("comic")).toMatchObject({ ok: true, pageList: "[1]" });
  expect(await reading.open("both")).toMatchObject({ ok: true, pageList: null });
});

const FOUND: ComicPageList = { rightToLeft: true, files: [[4, 10], [4, 10]], pages: [1, 0] };
const unlisted = () => {
  const db = library();
  db.run("DELETE FROM comic_pages");
  return db;
};
const contentsOf = (db: Database) => ["books", "book_files", "book_file_chunks", "audiobooks"].map((table) => db.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`).all());

// @req DODO-FMT-13[dodo]
test("the pages found while a comic without a list is read are kept, the comic and its pieces as they were", async () => {
  const db = unlisted();
  const before = contentsOf(db);
  const { reading } = device({}, db);
  await reading.load();
  expect(await reading.open("comic")).toMatchObject({ ok: true, pageList: null });
  await reading.keepPageList(FOUND);
  await reading.close();
  expect(contentsOf(db)).toEqual(before);
  const again = await reading.open("comic");
  expect(again.ok && JSON.parse(again.pageList!)).toEqual(FOUND);
});

// @req DODO-FMT-13[dodo]
test("no list is kept that cannot be the comic's, replaces one, or comes for a comic that was closed or deleted", async () => {
  const kept = (db: Database) => db.prepare("SELECT book_file_id, pages FROM comic_pages").all();
  const db = unlisted();
  const { reading } = device({}, db);
  await reading.load();
  await reading.open("comic");
  for (const wrong of [null, "[1]", { ...FOUND, files: [[4, 10], [4, SIZE]] }, { ...FOUND, files: [[-4, 10], [4, 10]] }, { ...FOUND, pages: [] }, { ...FOUND, pages: [0, 0] }, { ...FOUND, pages: [2] }]) {
    await reading.keepPageList(wrong);
  }
  expect(kept(db)).toEqual([]);
  await reading.close();
  await reading.keepPageList(FOUND);
  expect(kept(db)).toEqual([]);

  await reading.open("comic");
  db.run("DELETE FROM book_file_chunks WHERE book_file_id = 'pages'");
  db.run("DELETE FROM book_files WHERE id = 'pages'");
  await reading.keepPageList(FOUND);
  expect(kept(db)).toEqual([]);
  expect(db.prepare("SELECT id FROM book_files WHERE id = 'pages'").all()).toEqual([]);

  const listed = library();
  const other = device({}, listed);
  await other.reading.load();
  await other.reading.open("comic");
  await other.reading.keepPageList(FOUND);
  expect(kept(listed)).toEqual([{ book_file_id: "pages", pages: "[1]" }]);
});

test("a book's two versions are saved, and given up, each on its own", async () => {
  const { reading, kept, downloads } = device();
  await reading.load();
  await reading.save(["both", "spoken"]);
  await reading.fetchSaved();
  expect(reading.kept.view().books.map(({ bookId }) => bookId).sort()).toEqual(["both", "spoken"]);
  downloads.length = 0;
  for (const id of ["both", "spoken"]) expect(await reading.openRecording(id)).toMatchObject({ ok: true, file: { fileId: "first" }, place: { fraction: 0.5 }, kept: true });
  await reading.close();
  expect(downloads).toEqual([]);
  await reading.removeKept(["spoken"]);
  expect([...kept.keys()].sort()).toEqual(["text/0", "text/1", "text/2"]);
});

test("a recording saved by hand plays from this device", async () => {
  const { reading, downloads } = device();
  await reading.load();
  await reading.save(["sound"]);
  await reading.fetchSaved();
  expect(reading.kept.view()).toEqual({ books: [{ bookId: "sound", bytes: SIZE, saved: true }], waiting: [] });
  downloads.length = 0;
  expect(await reading.openRecording("sound")).toMatchObject({ ok: true, kept: true });
  expect([...(await reading.read(8, 4))]).toEqual([0, 0, 1, 1]);
  expect(downloads).toEqual([]);
});

test("a device with its own downloader hands it the recordings, without holding up the texts", async () => {
  const removed: string[] = [];
  let swept: string[] = [];
  let arrive: (bytes: number) => void = () => {};
  const asked: string[] = [];
  const { reading, kept } = device({
    downloads: {
      fetch: (bookId, { fileId }) => {
        asked.push(`${bookId} ${fileId}`);
        return new Promise((resolve) => (arrive = resolve));
      },
      remove: async (ids) => void removed.push(...ids),
      sweep: async (ids) => void (swept = [...ids]),
    },
  });
  await reading.load();
  await reading.save(["sound", "both"]);
  await reading.fetchSaved();
  expect(asked[0]).toBe("sound alone");
  expect([...kept.keys()].sort()).toEqual(["text/0", "text/1", "text/2"]);
  expect(reading.kept.view().waiting).toEqual(["sound"]);
  arrive(33);
  await Bun.sleep(0);
  expect(reading.kept.view()).toEqual({ books: [expect.objectContaining({ bookId: "both" }), { bookId: "sound", bytes: 33, saved: true }], waiting: [] });
  expect(await reading.openRecording("sound")).toMatchObject({ ok: true, kept: true });
  // A restart keeps what the downloader brought.
  await reading.load();
  expect(swept).toEqual(["sound"]);
  expect(removed).toEqual([]);
  await reading.removeKept(["sound"]);
  expect(removed).toEqual(["sound"]);
});

test("the downloader waits for Wi-Fi by itself; a recording given up meanwhile is not kept when it arrives", async () => {
  const removed: string[] = [];
  let arrive: (bytes: number) => void = () => {};
  const { reading, downloads } = device({
    maySave: () => false,
    downloads: { fetch: () => new Promise((resolve) => (arrive = resolve)), remove: async (ids) => void removed.push(...ids), sweep: async () => {} },
  });
  await reading.load();
  await reading.save(["both", "sound"]);
  await reading.fetchSaved();
  expect(downloads).toEqual([]);
  await reading.removeKept(["sound"]);
  expect(removed).toEqual(["sound"]);
  arrive(33);
  await Bun.sleep(0);
  expect(reading.kept.view()).toEqual({ books: [], waiting: ["both"] });
});

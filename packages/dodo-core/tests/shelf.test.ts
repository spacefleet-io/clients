/**
 * @test-id DODO-CORE-SHELF-001
 * @level unit
 * @req DODO-LIB-02[dodo]
 * @req DODO-LIB-13[dodo]
 * @req DODO-LIB-03[dodo]
 * @req DODO-LIB-11[dodo]
 * @why The volumes of a series stand together, in their order, behind one cover; books on their own stay on their own;
 *   sorting and filtering never split a series or lose a book.
 * @covers packages/dodo-core/src/shelf.ts
 */
import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { dodoLibraryMigrationStatements, dodoOpStatements, type DodoLibraryOp } from "@space/dodo-library-db-definition";
import { newBookOps } from "../src/bookOps";
import { languageNameOf } from "../src/languageName";
import { VERSION_CANDIDATES_SQL, versionChoices, versionQuestions } from "../src/versions";
import { canMove, countBooks, DEFAULT_SHELF_SORT, filterShelf, findSeries, kindOfAuthor, kindsOf, markTwins, moveOps, nextVolume, NO_SHELF_FILTERS, parseShelfSort, SHELF_BOOKS_SQL, shelfBooksOf, shelfFilterChoices, shelfOf, shownKind, sortShelf, type BookWay, type ShelfBook, type ShelfBookRow, type ShelfItem } from "../src/shelf";

const EMMA = { id: "se-emma", title: "Emma", sortTitle: "Emma" };

const book = (title: string, more: Partial<ShelfBook> = {}): ShelfBook => ({
  id: title,
  kind: "book",
  title,
  sortTitle: title,
  authors: ["Jules Verne"],
  sortAuthor: "Verne, Jules",
  series: null,
  seriesPosition: null,
  language: "en",
  publisher: null,
  publishedYear: null,
  coverKey: null,
  thumbKey: null,
  format: "epub",
  recordingId: null,
  apartFrom: [],
  twinFormat: null,
  createdAt: 1,
  ...more,
});

const names = (items: readonly ShelfItem[]) => items.map((item) => (item.kind === "series" ? `[${item.books.map(({ title }) => title).join(" ")}]` : item.book.title));

describe("DODO-CORE-SHELF-001 the shelf", () => {
  // @req DODO-LIB-07[dodo]
  test("puts the novels, the manga and the comics of one series behind covers of their own, the novels' under the id they always had", () => {
    const items = shelfOf([book("Novel", { series: EMMA }), book("Manga 2", { series: EMMA, kind: "manga", seriesPosition: 2 }), book("Comic", { series: EMMA, kind: "comic" }), book("Manga 1", { series: EMMA, kind: "manga", seriesPosition: 1 })]);
    expect(names(items)).toEqual(["[Novel]", "[Manga 1 Manga 2]", "[Comic]"]);
    expect(items[0]!.id).toBe(EMMA.id);
    expect(new Set(items.map(({ id }) => id)).size).toBe(3);
  });

  test("offers the types the library holds, and shows the picked one while it is there", () => {
    const books = [book("Comic", { kind: "comic" }), book("Novel"), book("Comic 2", { kind: "comic" })];
    expect(kindsOf(books)).toEqual(["book", "comic"]);
    expect([shownKind(["book", "comic"], "comic"), shownKind(["comic"], "book"), shownKind(["book", "comic"], "manga"), shownKind([], "manga")]).toEqual(["comic", "comic", "book", "book"]);
  });

  test("an author opened from the search is shown among the type on screen, else among the first one that has their books", () => {
    const books = [book("Novel"), book("Manga", { kind: "manga", authors: ["Emile Zola"] }), book("Comic", { kind: "comic", authors: ["Émile Zola"] })];
    expect([kindOfAuthor(books, "Émile Zola", "comic"), kindOfAuthor(books, "Émile Zola", "book"), kindOfAuthor(books, "Nobody", "comic")]).toEqual(["comic", "manga", "comic"]);
  });

  // @req DODO-FMT-09[dodo]
  test("moves every volume of a series, whose page then finds them under their new type", () => {
    const volumes = [book("Vol 1", { series: EMMA, seriesPosition: 1, kind: "comic", format: "cbz" }), book("Vol 2", { series: EMMA, seriesPosition: 2, kind: "comic", format: "cbz" })];
    const before = shelfOf(volumes)[0]!;
    expect(moveOps(volumes, "manga")).toEqual(["Vol 1", "Vol 2"].map((id) => ({ type: "book.move", payload: { id, kind: "manga" } })));
    const other = shelfOf([book("Else", { series: { ...EMMA, id: "se-emma-2" } })]);
    const after = [...other, ...shelfOf(volumes.map((volume) => ({ ...volume, kind: "manga" as const })))];
    expect(findSeries(after, before.id)?.books.map(({ title }) => title)).toEqual(["Vol 1", "Vol 2"]);
    expect(findSeries(other, before.id)).toBeUndefined();
    const split = shelfOf([book("Vol 1", { series: EMMA, kind: "manga" }), book("Vol 2", { series: EMMA, kind: "comic" })]);
    expect(findSeries(split, before.id)?.books.map(({ title }) => title)).toEqual(["Vol 2"]);
  });

  // @req DODO-LIB-07[dodo]
  test("does not offer to move an audiobook, nor a series that holds one", () => {
    const heard = book("Heard", { recordingId: "r1" });
    expect([canMove([book("Text")]), canMove([heard]), canMove([book("Text"), heard]), canMove([])]).toEqual([true, false, false, false]);
  });

  test("puts a series behind one cover, in volume order, volumes without a number last", () => {
    const items = shelfOf([
      book("Vol 10", { series: EMMA, seriesPosition: 10 }),
      book("Extra", { series: EMMA }),
      book("Vol 2", { series: EMMA, seriesPosition: 2 }),
      book("Vol 1.5", { series: EMMA, seriesPosition: 1.5 }),
      book("Alone"),
    ]);
    expect(names(items)).toEqual(["[Vol 1.5 Vol 2 Vol 10 Extra]", "Alone"]);
    expect(countBooks(items)).toBe(5);
  });

  test("shows a series with one volume as a series", () => {
    expect(names(shelfOf([book("Vol 1", { series: EMMA, seriesPosition: 1 })]))).toEqual(["[Vol 1]"]);
  });

  describe("the volume offered after another", () => {
    const here = () => true;
    const volume = (n: number | null, more: Partial<ShelfBook> = {}) => book(more.id ?? `v${n}`, { series: EMMA, seriesPosition: n, ...more });
    const after = (books: ShelfBook[], id: string, way: BookWay = "text", isHere: (id: string) => boolean = here) => {
      const next = nextVolume(books, id, way, isHere);
      return next && `${next.book.id} ${next.way}`;
    };

    test("is the next one the user has, of the same type and in shelf order, and none after the last or for a book on its own", () => {
      const books = [volume(4), volume(1), volume(2.5), volume(2, { id: "manga 2", kind: "manga" }), volume(null, { id: "extra" }), book("alone"), book("alone too")];
      expect(["v1", "v2.5", "v4", "extra", "alone", "manga 2", "gone"].map((id) => after(books, id))).toEqual(["v2.5 text", "v4 text", "extra text", null, null, null, null]);
    });

    test("is never the same volume in another format, and keeps the format when the next one has both", () => {
      const books = [volume(1, { id: "1 epub" }), volume(1, { id: "1 pdf", format: "pdf" }), volume(2, { id: "2 epub" }), volume(2, { id: "2 pdf", format: "pdf" })];
      expect(["1 epub", "1 pdf"].map((id) => after(books, id))).toEqual(["2 epub text", "2 pdf text"]);
      expect(after(books, "1 epub", "text", (id) => id !== "2 epub")).toBe("2 pdf text");
    });

    test("opens the way the last one was read, or the way it can", () => {
      const both = volume(2, { recordingId: "rec2" });
      const books = [volume(1, { recordingId: "rec1" }), both];
      expect((["text", "aloud", "recording"] as const).map((way) => after(books, "v1", way))).toEqual(["v2 text", "v2 aloud", "v2 recording"]);
      expect(after(books, "rec1", "recording")).toBe("v2 recording");
      const only = (more: Partial<ShelfBook>, way: BookWay) => after([books[0]!, volume(2, more)], "v1", way);
      expect(only({}, "recording")).toBe("v2 text");
      expect(only({ format: null, recordingId: "v2" }, "text")).toBe("v2 recording");
      expect(only({ format: null, recordingId: "v2" }, "aloud")).toBe("v2 recording");
      expect(only({ format: "cbz" }, "aloud")).toBe("v2 text");
      expect(only({ format: null }, "text")).toBeNull();
    });

    test("is not offered when it does not open here, rather than one further on", () => {
      const books = [volume(1), volume(2, { recordingId: "rec2" }), volume(3)];
      expect(after(books, "v1", "text", (id) => id === "rec2")).toBe("v2 recording");
      expect(after(books, "v1", "recording", (id) => id === "v2")).toBe("v2 text");
      expect(after(books, "v1", "text", (id) => id === "v3")).toBeNull();
    });
  });

  test("sorts by title, author and newest, in both directions, a series by its own title and its newest volume", () => {
    const items = shelfOf([
      book("Zoo", { sortAuthor: "Austen, Jane", createdAt: 2 }),
      book("The Ark", { sortTitle: "Ark, The", sortAuthor: "Verne, Jules", createdAt: 3 }),
      book("Vol 1", { series: EMMA, seriesPosition: 1, sortAuthor: "Mori, Kaoru", createdAt: 1 }),
      book("Vol 2", { series: EMMA, seriesPosition: 2, sortAuthor: "Mori, Kaoru", createdAt: 9 }),
    ]);
    const by = (field: "added" | "title" | "author", direction: "asc" | "desc") => names(sortShelf(items, { field, direction }, "en"));
    expect(by("title", "asc")).toEqual(["The Ark", "[Vol 1 Vol 2]", "Zoo"]);
    expect(by("title", "desc")).toEqual(["Zoo", "[Vol 1 Vol 2]", "The Ark"]);
    expect(by("author", "asc")).toEqual(["Zoo", "[Vol 1 Vol 2]", "The Ark"]);
    expect(by("added", "desc")).toEqual(["[Vol 1 Vol 2]", "The Ark", "Zoo"]);
  });

  test("sorts titles as a reader does: numbers by size, accents and case ignored", () => {
    const items = shelfOf([book("Tome 10"), book("tome 2"), book("Élan"), book("Fable")]);
    expect(names(sortShelf(items, { field: "title", direction: "asc" }, "fr"))).toEqual(["Élan", "Fable", "tome 2", "Tome 10"]);
  });

  test("by author, one author's books follow each other by title in either direction", () => {
    const items = shelfOf([book("B"), book("A"), book("C", { sortAuthor: "Austen, Jane" })]);
    expect(names(sortShelf(items, { field: "author", direction: "desc" }, "en"))).toEqual(["A", "B", "C"]);
  });

  test("any pick matches within a list, every list must match, and a matching series stays whole", () => {
    const items = shelfOf([
      book("French Verne", { language: "fr" }),
      book("English Verne"),
      book("Austen", { authors: ["Jane Austen"] }),
      book("Vol 1", { series: EMMA, seriesPosition: 1, language: "fr" }),
      book("Vol 2", { series: EMMA, seriesPosition: 2 }),
    ]);
    const filtered = (authors: string[], languages: string[]) => names(filterShelf(items, { ...NO_SHELF_FILTERS, authors, languages }));
    expect(filtered([], [])).toHaveLength(4);
    expect(filtered(["Jules Verne", "Jane Austen"], ["en"])).toEqual(["English Verne", "Austen", "[Vol 1 Vol 2]"]);
    expect(filtered(["Jane Austen"], ["fr"])).toEqual([]);
    expect(filtered(["Jules Verne"], ["fr"])).toEqual(["French Verne", "[Vol 1 Vol 2]"]);
  });

  test("offers no language for a book whose file names none", () => {
    const books = ["UND", "sF", "yg", "ze", "mul", "xx", " ", "Inglês?"].map((language) => book(language, { language }));
    expect(shelfFilterChoices([...books, book("Latin", { language: "lat" }), book("Ancient Greek", { language: "grc" })], "en").languages.sort()).toEqual(["grc", "la"]);
  });

  test("offers each author and language once, most books first, a region folded into its language", () => {
    const books = [book("A", { authors: ["Jane Austen", "Jules Verne"], language: "en-GB" }), book("B", { language: "en" }), book("C", { language: null, authors: [] })];
    expect(shelfFilterChoices(books, "en")).toEqual({ authors: ["Jules Verne", "Jane Austen"], languages: ["en"], audiobook: false });
    expect(names(filterShelf(shelfOf(books), { ...NO_SHELF_FILTERS, languages: ["en"] }))).toEqual(["A", "B"]);
  });

  test("offers an author once however their books write the name, and finds every one of those books", () => {
    const books = [book("A", { authors: ["Cass R Sunstein"] }), book("B", { authors: ["Cass R. Sunstein"] }), book("C", { authors: ["Cass R. Sunstein"] }), book("D", { authors: ["Émile Zola"] }), book("E", { authors: ["Emile Zola"] }), book("F", { authors: ["村上春樹"] }), book("G", { authors: ["村上龍"] })];
    expect(shelfFilterChoices(books, "en").authors.sort()).toEqual(["Cass R. Sunstein", "Emile Zola", "村上春樹", "村上龍"].sort());
    expect(names(filterShelf(shelfOf(books), { ...NO_SHELF_FILTERS, authors: ["Cass R. Sunstein"] }))).toEqual(["A", "B", "C"]);
    expect(names(filterShelf(shelfOf(books), { ...NO_SHELF_FILTERS, authors: ["Émile Zola"] }))).toEqual(["D", "E"]);
  });

  test("shows the books that have an audiobook, once only some of them do", () => {
    const spoken = book("Spoken", { recordingId: "Spoken" });
    const volumes = [book("Vol 1", { series: EMMA, seriesPosition: 1 }), book("Vol 2", { series: EMMA, seriesPosition: 2, recordingId: "read" })];
    const books = [spoken, book("Text"), ...volumes];
    expect(shelfFilterChoices(books, "en").audiobook).toBe(true);
    expect(shelfFilterChoices([spoken], "en").audiobook).toBe(false);
    expect(names(filterShelf(shelfOf(books), { ...NO_SHELF_FILTERS, audiobook: true }))).toEqual(["Spoken", "[Vol 1 Vol 2]"]);
  });

  test("reads back a kept sort, and starts with the default when it cannot", () => {
    expect(parseShelfSort('{"field":"title","direction":"asc"}')).toEqual({ field: "title", direction: "asc" });
    for (const unread of [null, "{", "null", "3", '{"field":"pages","direction":"asc"}', '{"field":"title"}']) expect(parseShelfSort(unread)).toEqual(DEFAULT_SHELF_SORT);
  });
});

// @req DODO-FMT-09[dodo]
test("a book the user moved to Comics stands there after another import of it, and is no longer matched with audiobooks", () => {
  const db = new Database(":memory:");
  for (const sql of dodoLibraryMigrationStatements(0)) db.run(sql);
  const info = { title: "Emma", sortTitle: null, authors: ["Jane Austen"], sortAuthor: "Austen, Jane", series: { title: "Emma", position: 1 }, language: "en", publisher: null, publishedYear: null, isbn: null, description: null };
  const file = { name: "emma.epub", format: "epub" as const, sizeBytes: 1, sha256: "ab", chapters: null, pageList: null, chunks: [] };
  const imported = newBookOps({ info, kind: "book", file, audio: null, cover: null, now: 1, hasSeries: () => false });
  const apply = (ops: typeof imported) => ops.flatMap(dodoOpStatements).forEach(({ sql, params }) => db.query(sql).run(...params));
  const shelf = () => shelfBooksOf(db.query<ShelfBookRow, []>(SHELF_BOOKS_SQL).all());
  apply(imported);
  expect([shelf()[0]!.kind, db.query(VERSION_CANDIDATES_SQL).all().length]).toEqual(["book", 1]);
  apply([{ type: "book.move", payload: { id: shelf()[0]!.id, kind: "comic" } }, ...imported]);
  expect([shelf()[0]!.kind, db.query(VERSION_CANDIDATES_SQL).all().length]).toEqual(["comic", 0]);
});

// @req DODO-LIB-11[dodo]
test("only books with the same title and an author in common say their format, and stop when they are alone again", () => {
  const formats = (books: ShelfBook[]) => markTwins(books).map(({ twinFormat }) => twinFormat);
  const epub = book("Emile", { id: "a", authors: ["Émile Zola"] });
  const pdf = book("ÉMILE ", { id: "b", authors: ["Someone Else", "Emile Zola"], format: "pdf" });
  expect(formats([epub, pdf, book("Emile", { id: "c", authors: ["J. Rousseau"] }), book("Emile 2", { id: "d", authors: ["Émile Zola"] })])).toEqual(["EPUB", "PDF", null, null]);
  expect(formats([epub])).toEqual([null]);
  // Titles that differ by their signs alone are different books.
  expect(formats([book("Learn C", { id: "a" }), book("Learn C++", { id: "b" }), book("Learn C#", { id: "c" })])).toEqual([null, null, null]);
  // Comics often name nobody, and a file in the format of the other one still says so.
  const comic = { authors: [], format: "cbz" } as const;
  expect(formats([book("Vol 1", { ...comic, id: "a", authors: [] }), book("Vol 1", { ...comic, id: "b", authors: [] }), book("Vol 1", { id: "c" })])).toEqual(["CBZ", "CBZ", null]);
  expect(formats([book("Emma", { id: "a", format: "mobi" }), book("Emma", { id: "b", format: "azw3" }), book("Emma", { id: "c", format: null, recordingId: "c" })])).toEqual(["Kindle", "Kindle", null]);
});

test("a language is shown by its name however the file writes it, and a damaged code not at all", () => {
  expect(["en-US", "EN", "eng", "fr_FR", "sF", "UND", "YG", null].map((code) => languageNameOf(code, "en"))).toEqual(["English", "English", "English", "French", null, null, null, null]);
});

// @req DODO-SYNC-01[dodo]
test("a comic archive the user moved to Books is not taken for the text of an audiobook", () => {
  const db = new Database(":memory:");
  for (const sql of dodoLibraryMigrationStatements(0)) db.run(sql);
  const info = { title: "Emma", sortTitle: null, authors: ["Jane Austen"], sortAuthor: "Austen, Jane", series: null, language: "en", publisher: null, publishedYear: null, isbn: null, description: null };
  const file = { name: "emma.cbz", format: "cbz" as const, sizeBytes: 1, sha256: "ab", chapters: null, pageList: null, chunks: [] };
  const apply = (ops: DodoLibraryOp[]) => ops.flatMap(dodoOpStatements).forEach(({ sql, params }) => db.query(sql).run(...params));
  const shelf = () => shelfBooksOf(db.query<ShelfBookRow, []>(SHELF_BOOKS_SQL).all());
  apply(newBookOps({ info, kind: "comic", file, audio: null, cover: null, now: 1, hasSeries: () => false }));
  apply(moveOps(shelf(), "book"));
  const heard = book("Emma", { id: "heard", authors: ["Jane Austen"], format: null, recordingId: "heard" });
  expect(shelf()[0]!.kind).toBe("book");
  expect(db.query(VERSION_CANDIDATES_SQL).all()).toEqual([]);
  expect([versionQuestions([...shelf(), heard]), versionChoices(heard, [...shelf(), heard], "en")]).toEqual([[], []]);
});

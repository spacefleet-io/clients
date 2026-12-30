/**
 * @test-id DODO-CORE-SHELF-001
 * @level unit
 * @req DODO-LIB-02[dodo]
 * @req DODO-LIB-03[dodo]
 * @why The volumes of a series stand together, in their order, behind one cover; books on their own stay on their own;
 *   sorting and filtering never split a series or lose a book.
 * @covers packages/dodo-core/src/shelf.ts
 */
import { describe, expect, test } from "bun:test";
import { countBooks, DEFAULT_SHELF_SORT, filterShelf, NO_SHELF_FILTERS, parseShelfSort, shelfFilterChoices, shelfOf, sortShelf, type ShelfBook, type ShelfItem } from "../src/shelf";

const EMMA = { id: "se-emma", title: "Emma", sortTitle: "Emma" };

const book = (title: string, more: Partial<ShelfBook> = {}): ShelfBook => ({
  id: title,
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
  coverIsSquare: false,
  createdAt: 1,
  ...more,
});

const names = (items: readonly ShelfItem[]) => items.map((item) => (item.kind === "series" ? `[${item.books.map(({ title }) => title).join(" ")}]` : item.book.title));

describe("DODO-CORE-SHELF-001 the shelf", () => {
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

  test("offers each author and language once, most books first, a region folded into its language", () => {
    const books = [book("A", { authors: ["Jane Austen", "Jules Verne"], language: "en-GB" }), book("B", { language: "en" }), book("C", { language: null, authors: [] })];
    expect(shelfFilterChoices(books, "en")).toEqual({ authors: ["Jules Verne", "Jane Austen"], languages: ["en"], audiobook: false });
    expect(names(filterShelf(shelfOf(books), { ...NO_SHELF_FILTERS, languages: ["en"] }))).toEqual(["A", "B"]);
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

/**
 * @test-id DODO-CORE-LIBRARY-SEARCH-001
 * @level unit
 * @req DODO-LIB-09[dodo]
 * @why Any book of a long library is found from part of its title, its author or its series, typos forgiven, and a
 *   result opens what the library itself would.
 * @covers packages/dodo-core/src/librarySearch.ts
 */
import { describe, expect, test } from "bun:test";
import { searchFuzzyGroups } from "@space/shared/fuzzySearch";
import { dodoSearchGroups, searchKindOf, type DodoSearchItem } from "../src/librarySearch";
import type { ShelfBook } from "../src/shelf";

const book = (title: string, author: string, more: Partial<ShelfBook> = {}): ShelfBook => ({
  id: title,
  kind: "book",
  title,
  sortTitle: title,
  authors: [author],
  sortAuthor: author,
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

const VOYAGES = { id: "voyages", title: "Extraordinary Voyages", sortTitle: "Extraordinary Voyages" };
const TALES = { id: "tales", title: "Fox Tales", sortTitle: "Fox Tales" };
const tale = (n: number, kind: ShelfBook["kind"]) => book(`Fox Tales ${n}`, "Beatrix Potter", { id: `${kind}-${n}`, kind, series: TALES, seriesPosition: n });
const LIBRARY = [
  book("From the Earth to the Moon", "Jules Verne", { series: VOYAGES, seriesPosition: 4 }),
  book("Émile", "Jean-Jacques Rousseau"),
  book("The Raven", "Edgar Allan Poe", { format: null, recordingId: "The Raven" }),
  tale(10, "manga"),
  tale(2, "manga"),
  tale(1, "comic"),
];

const named = (item: DodoSearchItem) => (item.kind === "author" ? item.name : item.id);
const found = (query: string) => Object.fromEntries(searchFuzzyGroups(dodoSearchGroups(LIBRARY), query, Infinity).map(({ id, hits }) => [id, hits.map(({ item }) => named(item))]));

describe("the library search", () => {
  test("finds a book by its title, its author and its series, accents and typos forgiven", () => {
    expect(found("moon")).toEqual({ books: ["From the Earth to the Moon"] });
    expect(found("emile")).toEqual({ books: ["Émile"] });
    expect(found("rouseau")).toEqual({ books: ["Émile"], authors: ["Jean-Jacques Rousseau"] });
    expect(found("extraordinary")).toEqual({ books: ["From the Earth to the Moon"], series: ["voyages"] });
    expect(found("zebra")).toEqual({});
  });

  test("finds a volume by its number written with a zero in front", () => {
    expect(found("fox tales 02").books?.[0]).toBe("manga-2");
  });

  test("gives an author once however their books write the name, with all their books counted", () => {
    const books = [book("One", "Cass R Sunstein"), book("Two", "Cass R. Sunstein"), book("Three", "Cass R. Sunstein")];
    const hits = searchFuzzyGroups(dodoSearchGroups(books), "sunstein", Infinity).find(({ id }) => id === "authors")!.hits;
    expect(hits.map(({ item }) => item)).toEqual([{ kind: "author", name: "Cass R. Sunstein", books: 3 }]);
  });

  test("gives one series per cover of the library, its volumes in reading order", () => {
    expect(found("fox tales")).toEqual({ books: ["manga-2", "manga-10", "comic-1"], series: ["tales:manga", "tales:comic"] });
  });

  test("counts an author's books and says what each result is", () => {
    const results = searchFuzzyGroups(dodoSearchGroups(LIBRARY), "potter", Infinity).flatMap(({ hits }) => hits.map(({ item }) => item));
    expect(results.at(-1)).toEqual({ kind: "author", name: "Beatrix Potter", books: 3 });
    expect(results.map(searchKindOf)).toEqual(["manga", "manga", "comic", "author"]);
    expect(searchFuzzyGroups(dodoSearchGroups(LIBRARY), "raven", 1).map(({ hits }) => searchKindOf(hits[0]!.item))).toEqual(["audiobook"]);
  });
});

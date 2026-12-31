/**
 * What Dodo's search looks through (DODO-LIB-09), on the computer (UX-SEARCH-01) and on the phone (UX-PHONE-12): the
 * whole library on the device, in three groups. A book matches by its title, its authors and its series, an author and
 * a series by their own name.
 */
import { createFuzzyIndex, type FuzzyIndex } from "@space/shared/fuzzySearch";
import { shelfAuthors, shelfOf, type ShelfBook, type ShelfItem } from "./shelf";

/** `name` is what `ShelfFilters.authors` takes. A series is the one the library shows: its `id` opens its page. */
export type DodoSearchItem = ShelfItem | { kind: "author"; name: string; books: number };
export type DodoSearchGroupId = "books" | "authors" | "series";
export type DodoSearchGroup = { id: DodoSearchGroupId; index: FuzzyIndex<DodoSearchItem> };

/** What a result is called, a key of the search's `kinds` words: a book the user has only as a recording is an audiobook. */
export type DodoSearchKind = "book" | "audiobook" | "manga" | "comic" | "author" | "series";
export const searchKindOf = (item: DodoSearchItem): DodoSearchKind => {
  if (item.kind !== "book") return item.kind;
  const { kind, format, recordingId } = item.book;
  return kind === "book" && format === null && recordingId !== null ? "audiobook" : kind;
};

const bookFields = ({ title, authors, series }: ShelfBook) => [title, ...authors, ...(series ? [series.title] : [])];

/** The indexes, in the order the search shows them. Built once per library change, never per keystroke. */
export const dodoSearchGroups = (books: readonly ShelfBook[]): DodoSearchGroup[] => {
  const items = shelfOf(books);
  // Equal matches keep this order, so the volumes of a series come as its page lists them: 2 before 10.
  const inOrder = items.flatMap((item) => (item.kind === "series" ? item.books : [item.book]));
  const series = items.filter((item) => item.kind === "series");
  return [
    { id: "books", index: createFuzzyIndex(inOrder, bookFields, (book): DodoSearchItem => ({ kind: "book", id: book.id, book })) },
    { id: "authors", index: createFuzzyIndex(shelfAuthors(books), ({ name }) => [name], (author): DodoSearchItem => ({ kind: "author", ...author })) },
    { id: "series", index: createFuzzyIndex<ShelfItem, DodoSearchItem>(series, (item) => (item.kind === "series" ? [item.series.title] : [])) },
  ];
};

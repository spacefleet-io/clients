/**
 * Settings › "Manage offline content" (DODO-OFFL-05): the books kept on this device with the space each takes, those of
 * a series under it. Shown by the same screens as Badger's and Parrot's lists (`@space/shared/offlineManage`).
 */
import type { OfflineManageList, OfflineManageRow } from "@space/shared/offlineManage";
import type { KeptBooksView } from "./keptBooks";
import { shelfOf, sortShelf, type ShelfBook, versionsOf } from "./shelf";

const rowOf = (id: string, book: ShelfBook | null, subtitle: string | null, bytes: number): OfflineManageRow => ({
  key: `book:${id}`,
  kind: "book",
  id,
  title: book?.title ?? null,
  subtitle,
  imagePath: book ? (book.thumbKey ?? book.coverKey) : null,
  bytes,
  children: [],
});

/**
 * Sorted by title for a reader of `language`; an ebook and its audiobook are one row, with what both take. A kept book the library does not hold comes
 * last, without a name.
 */
export const groupKeptBooks = (books: readonly ShelfBook[], kept: KeptBooksView["books"], language: string): OfflineManageList => {
  const bytesOf = new Map(kept.map(({ bookId, bytes }) => [bookId, bytes]));
  const known = books.filter((book) => versionsOf(book).some((id) => bytesOf.has(id)));
  const bytesOfBook = (book: ShelfBook) => versionsOf(book).reduce((sum, id) => sum + (bytesOf.get(id) ?? 0), 0);
  const rows = sortShelf(shelfOf(known), { field: "title", direction: "asc" }, language).map((item): OfflineManageRow => {
    if (item.kind === "book") return rowOf(item.id, item.book, item.book.authors.join(", ") || null, bytesOfBook(item.book));
    const children = item.books.map((book) => rowOf(book.id, book, null, bytesOfBook(book)));
    return {
      key: `series:${item.id}`,
      kind: "series",
      id: item.id,
      title: item.series.title,
      subtitle: null,
      imagePath: children.find(({ imagePath }) => imagePath)?.imagePath ?? null,
      bytes: children.reduce((sum, { bytes }) => sum + bytes, 0),
      children,
    };
  });
  const named = new Set(known.flatMap(versionsOf));
  for (const [id, bytes] of bytesOf) if (!named.has(id)) rows.push(rowOf(id, null, null, bytes));
  return { rows, totalBytes: rows.reduce((sum, { bytes }) => sum + bytes, 0) };
};

/** The covers to show whole, as the shelf does: a recording's is square (DODO-LIB-05). */
export const wholeCovers = (books: readonly ShelfBook[]): ReadonlySet<string | null> =>
  new Set(books.filter(({ coverIsSquare }) => coverIsSquare).map((book) => book.thumbKey ?? book.coverKey));

/** What a row stands for, by the ids a device keeps it under: both versions of a book, or those of a series' kept books. */
export const booksOfRow = (row: OfflineManageRow, books: readonly ShelfBook[]): string[] =>
  (row.kind === "series" ? row.children : [row]).flatMap(({ id }) => {
    const book = books.find((one) => one.id === id);
    return book ? versionsOf(book) : [id];
  });

/**
 * Settings › "Manage offline content" (DODO-OFFL-05): the books kept on this device with the space each takes, those of
 * a series under it. Shown by the same screens as Badger's and Parrot's lists (`@space/shared/offlineManage`).
 */
import type { OfflineManageList, OfflineManageRow } from "@space/shared/offlineManage";
import type { KeptBooksView } from "./keptBooks";
import { shelfOf, sortShelf, type ShelfBook } from "./shelf";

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

/** Sorted by title for a reader of `language`. A kept book the library does not hold comes last, without a name. */
export const groupKeptBooks = (books: readonly ShelfBook[], kept: KeptBooksView["books"], language: string): OfflineManageList => {
  const bytesOf = new Map(kept.map(({ bookId, bytes }) => [bookId, bytes]));
  const known = books.filter(({ id }) => bytesOf.has(id));
  const rows = sortShelf(shelfOf(known), { field: "title", direction: "asc" }, language).map((item): OfflineManageRow => {
    if (item.kind === "book") return rowOf(item.id, item.book, item.book.authors.join(", ") || null, bytesOf.get(item.id)!);
    const children = item.books.map((book) => rowOf(book.id, book, null, bytesOf.get(book.id)!));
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
  const named = new Set(known.map(({ id }) => id));
  for (const [id, bytes] of bytesOf) if (!named.has(id)) rows.push(rowOf(id, null, null, bytes));
  return { rows, totalBytes: rows.reduce((sum, { bytes }) => sum + bytes, 0) };
};

/** The books a row stands for: a book itself, or the kept books of a series. */
export const booksOfRow = (row: OfflineManageRow): string[] => (row.kind === "series" ? row.children.map(({ id }) => id) : [row.id]);

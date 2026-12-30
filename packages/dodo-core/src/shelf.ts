/**
 * What the Books library shows (DODO-LIB-01, DODO-LIB-02): books on their own, and series behind one cover; how they
 * are sorted and filtered. Plain data in and out, so the computer and the phone show the same shelf.
 */
import { READER_FILE_SQL, type ReaderFormat } from "./reading";

export type ShelfSeries = { id: string; title: string; sortTitle: string };

/** One book as the library shows it. Its description is not here: a long list does not need it. */
export type ShelfBook = {
  id: string;
  title: string;
  sortTitle: string;
  authors: string[];
  sortAuthor: string;
  series: ShelfSeries | null;
  seriesPosition: number | null;
  language: string | null;
  publisher: string | null;
  publishedYear: number | null;
  /** The stored cover; `thumbKey` is its small copy, null when the cover itself is small. */
  coverKey: string | null;
  thumbKey: string | null;
  /** What the reader opens; "epub" for a book without a file it can open. */
  format: ReaderFormat;
  createdAt: number;
};

export type ShelfItem = { kind: "book"; id: string; book: ShelfBook } | { kind: "series"; id: string; series: ShelfSeries; books: ShelfBook[] };

export const SHELF_SORT_FIELDS = ["added", "title", "author"] as const;
export type ShelfSortField = (typeof SHELF_SORT_FIELDS)[number];
export type ShelfSort = { field: ShelfSortField; direction: "asc" | "desc" };
export const DEFAULT_SHELF_SORT: ShelfSort = { field: "added", direction: "desc" };
/** Where a device keeps the picked sort, as the JSON `parseShelfSort` reads. */
export const SHELF_SORT_STORAGE_KEY = "dodo:books-sort";

/** The sort a device kept; the default when it kept none, or one this version does not know. */
export const parseShelfSort = (stored: string | null): ShelfSort => {
  let kept: Partial<ShelfSort> | null = null;
  try {
    kept = JSON.parse(stored ?? "null") as Partial<ShelfSort> | null;
  } catch {
    return DEFAULT_SHELF_SORT;
  }
  const field = SHELF_SORT_FIELDS.find((known) => known === kept?.field);
  const direction = kept?.direction;
  return field && (direction === "asc" || direction === "desc") ? { field, direction } : DEFAULT_SHELF_SORT;
};

/** The picked choices of each filter list; an empty list lets everything through. */
export type ShelfFilters = { authors: string[]; languages: string[] };
export const NO_SHELF_FILTERS: ShelfFilters = { authors: [], languages: [] };

/** Every book with its series, one row each, for `shelfBookOf`. */
export const SHELF_BOOKS_SQL = `SELECT b.id, b.title, b.sort_title, b.authors, b.sort_author, b.series_id, b.series_position, b.language,
  b.publisher, b.published_year, b.cover_object_key, b.cover_thumb_object_key, b.created_at,
  (SELECT f.format FROM book_files f WHERE f.book_id = b.id AND ${READER_FILE_SQL} ORDER BY f.created_at, f.id LIMIT 1) AS format,
  s.title AS series_title, s.sort_title AS series_sort_title
  FROM books b LEFT JOIN series s ON s.id = b.series_id
  ORDER BY b.sort_title COLLATE NOCASE, b.id`;

export type ShelfBookRow = {
  id: string;
  title: string;
  sort_title: string;
  authors: string;
  sort_author: string;
  series_id: string | null;
  series_position: number | null;
  language: string | null;
  publisher: string | null;
  published_year: number | null;
  cover_object_key: string | null;
  cover_thumb_object_key: string | null;
  created_at: number;
  format: ReaderFormat | null;
  series_title: string | null;
  series_sort_title: string | null;
};

export const shelfBookOf = (row: ShelfBookRow): ShelfBook => ({
  id: row.id,
  title: row.title,
  sortTitle: row.sort_title,
  authors: JSON.parse(row.authors) as string[],
  sortAuthor: row.sort_author,
  series: row.series_id && row.series_title !== null ? { id: row.series_id, title: row.series_title, sortTitle: row.series_sort_title ?? row.series_title } : null,
  seriesPosition: row.series_position,
  language: row.language,
  publisher: row.publisher,
  publishedYear: row.published_year,
  coverKey: row.cover_object_key,
  thumbKey: row.cover_thumb_object_key,
  format: row.format ?? "epub",
  createdAt: row.created_at,
});

/** "en-GB" and "en" are one choice. */
const languageOf = (book: ShelfBook): string | null => book.language?.split(/[-_]/)[0]?.toLowerCase() || null;

const readerOrder = (language: string) => new Intl.Collator(language, { sensitivity: "base", numeric: true });

/** Groups the books of a series, volumes in order; those without a number come last, by title. */
export const shelfOf = (books: readonly ShelfBook[]): ShelfItem[] => {
  const items: ShelfItem[] = [];
  const bySeries = new Map<string, ShelfBook[]>();
  for (const book of books) {
    const { series } = book;
    if (!series) {
      items.push({ kind: "book", id: book.id, book });
      continue;
    }
    const volumes = bySeries.get(series.id);
    if (volumes) {
      volumes.push(book);
      continue;
    }
    const first = [book];
    bySeries.set(series.id, first);
    items.push({ kind: "series", id: series.id, series, books: first });
  }
  const titles = readerOrder("en");
  for (const volumes of bySeries.values()) {
    volumes.sort((a, b) => {
      if (a.seriesPosition === b.seriesPosition) return titles.compare(a.sortTitle, b.sortTitle);
      if (a.seriesPosition === null) return 1;
      if (b.seriesPosition === null) return -1;
      return a.seriesPosition - b.seriesPosition;
    });
  }
  return items;
};

export const countBooks = (items: readonly ShelfItem[]): number => items.reduce((count, item) => count + (item.kind === "series" ? item.books.length : 1), 0);

/** Sorted for a reader of `language`. A series counts as added when its newest volume was. */
export const sortShelf = (items: readonly ShelfItem[], { field, direction }: ShelfSort, language: string): ShelfItem[] => {
  const order = readerOrder(language);
  const sign = direction === "asc" ? 1 : -1;
  const keyed = items.map((item) =>
    item.kind === "series"
      ? { item, title: item.series.sortTitle, author: item.books[0]!.sortAuthor, added: item.books.reduce((newest, { createdAt }) => Math.max(newest, createdAt), 0) }
      : { item, title: item.book.sortTitle, author: item.book.sortAuthor, added: item.book.createdAt },
  );
  keyed.sort((a, b) => {
    const byTitle = order.compare(a.title, b.title);
    if (field === "title") return sign * byTitle;
    return sign * (field === "added" ? a.added - b.added : order.compare(a.author, b.author)) || byTitle;
  });
  return keyed.map(({ item }) => item);
};

/** A book passes when each list has none picked or holds one of its own (UX-LIB-03); a series when one of its books does, and stays whole. */
export const filterShelf = (items: readonly ShelfItem[], { authors, languages }: ShelfFilters): ShelfItem[] => {
  if (authors.length === 0 && languages.length === 0) return [...items];
  const pickedAuthors = new Set(authors);
  const pickedLanguages = new Set(languages);
  const passes = (book: ShelfBook) =>
    (pickedAuthors.size === 0 || book.authors.some((author) => pickedAuthors.has(author))) && (pickedLanguages.size === 0 || pickedLanguages.has(languageOf(book) ?? ""));
  return items.filter((item) => (item.kind === "series" ? item.books.some(passes) : passes(item.book)));
};

/** The choices of each filter list: those with the most books first, then by name. */
export const shelfFilterChoices = (books: readonly ShelfBook[], language: string): ShelfFilters => {
  const authors = new Map<string, number>();
  const languages = new Map<string, number>();
  for (const book of books) {
    for (const author of new Set(book.authors)) authors.set(author, (authors.get(author) ?? 0) + 1);
    const spoken = languageOf(book);
    if (spoken) languages.set(spoken, (languages.get(spoken) ?? 0) + 1);
  }
  const order = readerOrder(language);
  const mostFirst = (counts: Map<string, number>) => [...counts].sort(([a, m], [b, n]) => n - m || order.compare(a, b)).map(([name]) => name);
  return { authors: mostFirst(authors), languages: mostFirst(languages) };
};

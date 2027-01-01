/**
 * What the Books library shows (DODO-LIB-01, DODO-LIB-02): books on their own, and series behind one cover; how they
 * are sorted and filtered. Plain data in and out, so the computer and the phone show the same shelf.
 */
import { SHOWN_KIND_SQL, type BookKind, type DodoLibraryOp } from "@space/dodo-library-db-definition";
import { foldSearchText } from "@space/shared/fuzzySearch";
import { languageCode } from "./bookInfo";
import { hasText, READER_FILE_SQL, type ReaderFormat } from "./reading";

export type ShelfSeries = { id: string; title: string; sortTitle: string };

/**
 * One book as the library shows it. An ebook and its audiobook are one book (DODO-SYNC-01), known by the ebook's row. Its
 * description is not here: a long list does not need it.
 */
export type ShelfBook = {
  id: string;
  /** The user's choice, else what the import found (DODO-FMT-02). */
  kind: BookKind;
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
  /** What the reader opens; null for a book without a file it can open. */
  format: ReaderFormat | null;
  /** The name of its format where books are listed, when another book has its title and author; else null (DODO-LIB-11). */
  twinFormat: string | null;
  /** The library row of its audiobook: another row than its own when it has a text too. Null without an audiobook. */
  recordingId: string | null;
  /** On an audiobook that stands alone: the ebooks the user said are other books. */
  apartFrom: string[];
  createdAt: number;
};

/** A book with a file the reader opens. */
export type ReadableBook = ShelfBook & { format: ReaderFormat };
export const isReadable = (book: ShelfBook): book is ReadableBook => book.format !== null;
/** A book the device can hold for later, as text or as a recording (DODO-OFFL-04). */
export const canKeep = (book: ShelfBook): boolean => isReadable(book) || book.recordingId !== null;
/** A book to hear: its recording, or its text by a voice. */
export const canListen = ({ format, recordingId }: ShelfBook): boolean => recordingId !== null || (format !== null && hasText(format));
/** The rows of its versions: what a device keeps, and what is kept of it, goes by version. */
export const versionsOf = ({ id, recordingId }: Pick<ShelfBook, "id" | "recordingId">): string[] => (recordingId === null || recordingId === id ? [id] : [id, recordingId]);
/** The book one of whose versions has this id: a page may still be open on an audiobook that was joined to its ebook meanwhile. */
export const findBook = (books: readonly ShelfBook[], id: string): ShelfBook | undefined => books.find((book) => book.id === id || book.recordingId === id);

const FORMAT_NAMES: Record<ReaderFormat, string> = { epub: "EPUB", pdf: "PDF", mobi: "Kindle", azw3: "Kindle", cbz: "CBZ", cbr: "CBR" };
/** What a reader calls the book's format; null without a file the reader opens. */
export const formatNameOf = ({ format }: ShelfBook): string | null => format && FORMAT_NAMES[format];

/** `id` of a series of manga or comics says so too: one series can hold several types, each behind its own cover. */
export type ShelfItem = { kind: "book"; id: string; book: ShelfBook } | { kind: "series"; id: string; series: ShelfSeries; books: ShelfBook[] };

export const SHELF_SORT_FIELDS = ["added", "title", "author"] as const;
export type ShelfSortField = (typeof SHELF_SORT_FIELDS)[number];
export type ShelfSort = { field: ShelfSortField; direction: "asc" | "desc" };
export const DEFAULT_SHELF_SORT: ShelfSort = { field: "added", direction: "desc" };
/** Where a device keeps the picked sort of each type, as the JSON `parseShelfSort` reads. */
export const SHELF_SORT_STORAGE_KEYS: Record<BookKind, string> = { book: "dodo:books-sort", manga: "dodo:manga-sort", comic: "dodo:comic-sort" };
/** Where a device keeps the type shown last. */
export const SHELF_KIND_STORAGE_KEY = "dodo:library-kind";

/** The types, in the order of the library's switch. */
export const BOOK_KINDS = ["book", "manga", "comic"] as const satisfies readonly BookKind[];
/** One value for each type. */
export const perKind = <T>(valueOf: (kind: BookKind) => T): Record<BookKind, T> => ({ book: valueOf("book"), manga: valueOf("manga"), comic: valueOf("comic") });
/** The type a device kept; books when it kept none, or one this version does not know. */
export const parseShelfKind = (stored: string | null): BookKind => BOOK_KINDS.find((kind) => kind === stored) ?? "book";
/** The types the library holds: the switch shows once there are two (DODO-LIB-12). */
export const kindsOf = (books: readonly ShelfBook[]): BookKind[] => BOOK_KINDS.filter((kind) => books.some((book) => book.kind === kind));
/** The type on screen: the picked one while the library holds it. */
export const shownKind = (kinds: readonly BookKind[], picked: BookKind): BookKind => (kinds.includes(picked) ? picked : (kinds[0] ?? "book"));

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

/** The picked choices of each filter list; an empty list lets everything through. `audiobook`: only the books that have one. */
export type ShelfFilters = { authors: string[]; languages: string[]; audiobook: boolean };
export const NO_SHELF_FILTERS: ShelfFilters = { authors: [], languages: [], audiobook: false };
export const countShelfFilters = ({ authors, languages, audiobook }: ShelfFilters): number => authors.length + languages.length + Number(audiobook);

/** Every book with its series, one row each, for `shelfBooksOf`. What an ebook does not say is taken from the audiobook joined to it. */
export const SHELF_BOOKS_SQL = `SELECT b.id, ${SHOWN_KIND_SQL} AS kind, b.title, b.sort_title, b.authors, b.sort_author, s.id AS series_id,
  CASE WHEN b.series_id IS NULL OR b.series_id = j.series_id THEN COALESCE(b.series_position, j.series_position) ELSE b.series_position END AS series_position,
  COALESCE(b.language, j.language) AS language, COALESCE(b.publisher, j.publisher) AS publisher, COALESCE(b.published_year, j.published_year) AS published_year,
  COALESCE(b.cover_object_key, j.cover_object_key) AS cover_object_key,
  CASE WHEN b.cover_object_key IS NULL THEN j.cover_thumb_object_key ELSE b.cover_thumb_object_key END AS cover_thumb_object_key,
  MAX(b.created_at, COALESCE(j.created_at, 0)) AS created_at,
  (SELECT f.format FROM book_files f WHERE f.book_id = b.id AND ${READER_FILE_SQL} ORDER BY f.created_at, f.id LIMIT 1) AS format,
  (SELECT f.book_id FROM book_files f JOIN audiobooks a ON a.book_file_id = f.id WHERE f.book_id IN (b.id, j.id) ORDER BY f.created_at, f.id LIMIT 1) AS recording_id,
  (SELECT group_concat(apart.ebook_id, ' ') FROM books_apart apart WHERE apart.recording_id = b.id) AS apart_from,
  s.title AS series_title, s.sort_title AS series_sort_title
  FROM books b LEFT JOIN books j ON j.joined_to = b.id LEFT JOIN series s ON s.id = COALESCE(b.series_id, j.series_id)
  WHERE b.joined_to IS NULL
  ORDER BY b.sort_title COLLATE NOCASE, b.id`;

export type ShelfBookRow = {
  id: string;
  kind: BookKind;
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
  recording_id: string | null;
  apart_from: string | null;
  series_title: string | null;
  series_sort_title: string | null;
};

const shelfBookOf = (row: ShelfBookRow): ShelfBook => ({
  id: row.id,
  kind: row.kind,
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
  format: row.format,
  twinFormat: null,
  recordingId: row.recording_id,
  apartFrom: row.apart_from?.split(" ") ?? [],
  createdAt: row.created_at,
});

/** "en-GB" and "en" are one choice. */
const languageOf = (book: ShelfBook): string | null => book.language && languageCode(book.language);

const readerOrder = (language: string) => new Intl.Collator(language, { sensitivity: "base", numeric: true });

/** Groups the books of a series and of one type, volumes in order; those without a number come last, by title. */
export const shelfOf = (books: readonly ShelfBook[]): ShelfItem[] => {
  const items: ShelfItem[] = [];
  const bySeries = new Map<string, ShelfBook[]>();
  for (const book of books) {
    const { series } = book;
    if (!series) {
      items.push({ kind: "book", id: book.id, book });
      continue;
    }
    const id = book.kind === "book" ? series.id : `${series.id}:${book.kind}`;
    const volumes = bySeries.get(id);
    if (volumes) {
      volumes.push(book);
      continue;
    }
    const first = [book];
    bySeries.set(id, first);
    items.push({ kind: "series", id, series, books: first });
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

/** One author however their books write the name: "Cass R Sunstein" is "Cass R. Sunstein", "Emile Zola" is "Émile Zola". */
const authorKey = (name: string): string => foldSearchText(name).replace(/[^\p{L}\p{N}]+/gu, "") || name;

/** The type to show the books of `name` under: the one on screen when it has some, else the first that does. */
export const kindOfAuthor = (books: readonly ShelfBook[], name: string, shown: BookKind): BookKind => {
  const key = authorKey(name);
  const kinds = kindsOf(books.filter(({ authors }) => authors.some((author) => authorKey(author) === key)));
  return shownKind(kinds.length > 0 ? kinds : [shown], shown);
};

/** The series a page was opened on, also once its books moved to another type: its `id` names the type it had. */
export const findSeries = (items: readonly ShelfItem[], id: string): Extract<ShelfItem, { kind: "series" }> | undefined => {
  const series = items.filter((item) => item.kind === "series");
  return series.find((item) => item.id === id) ?? series.find((item) => id === item.series.id || id.startsWith(`${item.series.id}:`));
};

/** How a book is opened: its text, its text read aloud, or its recording. */
export type BookWay = "text" | "aloud" | "recording";

/** How `book` opens in the way the last one did, else in the one it has; null when `isHere` has neither version. */
const wayToOpen = (book: ShelfBook, way: BookWay, isHere: (versionId: string) => boolean): BookWay | null => {
  const canRead = isReadable(book) && isHere(book.id);
  const canPlay = book.recordingId !== null && isHere(book.recordingId);
  if (canPlay && (way === "recording" || !canRead)) return "recording";
  if (!canRead) return null;
  return way === "aloud" && hasText(book.format) ? "aloud" : "text";
};

/**
 * What to offer at the end of `bookId` (DODO-LIB-02): the next volume the user has of the same type, never one further
 * on when that one does not open here. A volume kept in two formats counts once.
 */
export const nextVolume = (books: readonly ShelfBook[], bookId: string, way: BookWay, isHere: (versionId: string) => boolean): { book: ShelfBook; way: BookWay } | null => {
  const last = findBook(books, bookId);
  if (!last?.series) return null;
  const volumes = shelfOf(books.filter(({ series, kind }) => series?.id === last.series!.id && kind === last.kind)).flatMap((item) => (item.kind === "series" ? item.books : []));
  const isSame = (a: ShelfBook, b: ShelfBook) => a.seriesPosition !== null && a.seriesPosition === b.seriesPosition;
  const following = volumes.slice(volumes.indexOf(last) + 1).filter((volume) => !isSame(volume, last));
  const formats = following.filter((volume, index) => index === 0 || isSame(volume, following[0]!));
  for (const book of [...formats.filter(({ format }) => format === last.format), ...formats.filter(({ format }) => format !== last.format)]) {
    const opens = wayToOpen(book, way, isHere);
    if (opens) return { book, way: opens };
  }
  return null;
};

/** Whether these books can change type together: a book one can hear stays among the books (DODO-LIB-07). */
export const canMove = (books: readonly ShelfBook[]): boolean => books.length > 0 && books.every(({ recordingId }) => recordingId === null);
/** The user's choice of type for these books, one op each (DODO-FMT-09). */
export const moveOps = (books: readonly ShelfBook[], kind: BookKind): Extract<DodoLibraryOp, { type: "book.move" }>[] => books.map(({ id }) => ({ type: "book.move", payload: { id, kind } }));

/** Tells apart the books a list would show alike: the same title, and an author in common or none on both. */
export const markTwins = (books: readonly ShelfBook[]): ShelfBook[] => {
  const owners = new Map<string, string>();
  const twins = new Set<string>();
  for (const { id, title, authors } of books) {
    const titleKey = foldSearchText(title).trim().replace(/\s+/g, " ");
    for (const author of authors.length > 0 ? authors.map(authorKey) : [""]) {
      const key = `${titleKey}\n${author}`;
      const owner = owners.get(key);
      if (owner === undefined) owners.set(key, id);
      else if (owner !== id) twins.add(owner).add(id);
    }
  }
  return books.map((book) => (twins.has(book.id) ? { ...book, twinFormat: formatNameOf(book) } : book));
};

/** The library's books, from the rows of `SHELF_BOOKS_SQL`. */
export const shelfBooksOf = (rows: readonly ShelfBookRow[]): ShelfBook[] => markTwins(rows.map(shelfBookOf));

/** Each author of these books once, under the writing most of the books use, with the number of their books. */
export const shelfAuthors = (books: readonly ShelfBook[]): { name: string; books: number }[] => {
  const writings = new Map<string, Map<string, number>>();
  const counts = new Map<string, number>();
  for (const { authors } of books) {
    const keys = new Set<string>();
    for (const name of new Set(authors)) {
      const key = authorKey(name);
      keys.add(key);
      const names = writings.get(key) ?? new Map<string, number>();
      writings.set(key, names.set(name, (names.get(name) ?? 0) + 1));
    }
    for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  // As often one way as the other: always the same one, whatever order the books come in.
  return [...writings].map(([key, names]) => ({ name: [...names].sort(([a, m], [b, n]) => n - m || (a < b ? -1 : 1))[0]![0], books: counts.get(key)! }));
};

/** A book passes when each list has none picked or holds one of its own (UX-LIB-03); a series when one of its books does, and stays whole. */
export const filterShelf = (items: readonly ShelfItem[], filters: ShelfFilters): ShelfItem[] => {
  if (countShelfFilters(filters) === 0) return [...items];
  const { authors, languages, audiobook } = filters;
  const pickedAuthors = new Set(authors.map(authorKey));
  const pickedLanguages = new Set(languages);
  const passes = (book: ShelfBook) =>
    (!audiobook || book.recordingId !== null) &&
    (pickedAuthors.size === 0 || book.authors.some((author) => pickedAuthors.has(authorKey(author)))) && (pickedLanguages.size === 0 || pickedLanguages.has(languageOf(book) ?? ""));
  return items.filter((item) => (item.kind === "series" ? item.books.some(passes) : passes(item.book)));
};

/** The choices of each filter list: those with the most books first, then by name; the audiobooks once only some books have one. */
export const shelfFilterChoices = (books: readonly ShelfBook[], language: string): ShelfFilters => {
  const authors = new Map(shelfAuthors(books).map(({ name, books: count }) => [name, count]));
  const languages = new Map<string, number>();
  for (const book of books) {
    const spoken = languageOf(book);
    if (spoken) languages.set(spoken, (languages.get(spoken) ?? 0) + 1);
  }
  const order = readerOrder(language);
  const mostFirst = (counts: Map<string, number>) => [...counts].sort(([a, m], [b, n]) => n - m || order.compare(a, b)).map(([name]) => name);
  const withAudiobook = books.filter(({ recordingId }) => recordingId !== null).length;
  return { authors: mostFirst(authors), languages: mostFirst(languages), audiobook: withAudiobook > 0 && withAudiobook < books.length };
};

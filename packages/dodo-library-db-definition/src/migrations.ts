/**
 * The tables of Dodo's library file, as steps from one `PRAGMA user_version` to the next. Plain SQL, so any SQLite
 * driver runs them; the phone's SQLite (Android 8 and up) predates `RENAME COLUMN`.
 */

/** Books, the series they belong to, their files and the sealed pieces of each file. */
const VERSION_1: readonly string[] = [
  `CREATE TABLE series (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  sort_title TEXT NOT NULL
)`,
  `CREATE TABLE books (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  sort_title TEXT NOT NULL,
  authors TEXT NOT NULL,
  sort_author TEXT NOT NULL,
  series_id TEXT,
  series_position REAL,
  language TEXT,
  publisher TEXT,
  published_year INTEGER,
  isbn TEXT,
  description TEXT,
  cover_object_key TEXT,
  cover_thumb_object_key TEXT,
  created_at INTEGER NOT NULL
)`,
  `CREATE INDEX books_series_id_idx ON books (series_id)`,
  `CREATE TABLE book_files (
  id TEXT PRIMARY KEY NOT NULL,
  book_id TEXT NOT NULL,
  format TEXT NOT NULL,
  name TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  created_at INTEGER NOT NULL
)`,
  `CREATE INDEX book_files_book_id_idx ON book_files (book_id)`,
  `CREATE INDEX book_files_sha256_idx ON book_files (sha256)`,
  `CREATE TABLE book_file_chunks (
  book_file_id TEXT NOT NULL,
  idx INTEGER NOT NULL,
  object_key TEXT NOT NULL,
  plain_offset INTEGER NOT NULL,
  plain_size INTEGER NOT NULL,
  PRIMARY KEY (book_file_id, idx)
)`,
];

const VERSION_2 = [
  // One place per profile and book (DODO-READ-05). `seq` counts its changes and orders them; `saved_at` never does.
  `CREATE TABLE reading_positions (
  profile_id TEXT NOT NULL,
  book_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  cfi TEXT NOT NULL,
  fraction REAL NOT NULL,
  seq INTEGER NOT NULL,
  device TEXT NOT NULL,
  saved_at INTEGER NOT NULL,
  PRIMARY KEY (profile_id, book_id)
)`,
];

const VERSION_3 = [
  // One look per profile for all its books (DODO-READ-06). No line spacing: the book's own.
  `CREATE TABLE reading_looks (
  profile_id TEXT PRIMARY KEY NOT NULL,
  font TEXT NOT NULL,
  text_size INTEGER NOT NULL,
  line_spacing REAL,
  margins TEXT NOT NULL,
  page TEXT NOT NULL
)`,
];

const VERSION_4 = [
  // The bookmarks and highlights of each profile (DODO-READ-07). Only a highlight has a colour.
  `CREATE TABLE reading_marks (
  id TEXT PRIMARY KEY NOT NULL,
  profile_id TEXT NOT NULL,
  book_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  cfi TEXT NOT NULL,
  fraction REAL NOT NULL,
  text TEXT NOT NULL,
  chapter TEXT,
  colour TEXT,
  created_at INTEGER NOT NULL
)`,
  `CREATE INDEX reading_marks_book_id_idx ON reading_marks (book_id)`,
];

const VERSION_5 = [
  // What a recording adds to its book's file (DODO-META-02): JSON lists, always read and written whole.
  `CREATE TABLE audiobooks (
  book_file_id TEXT PRIMARY KEY NOT NULL,
  narrators TEXT NOT NULL,
  duration_ms INTEGER NOT NULL,
  parts TEXT NOT NULL,
  chapters TEXT NOT NULL
)`,
];

const VERSION_6 = [
  // The ebook a recording belongs to (DODO-SYNC-01); null on every book that stands on its own.
  `ALTER TABLE books ADD COLUMN joined_to TEXT`,
  `CREATE INDEX books_joined_to_idx ON books (joined_to)`,
];

const VERSION_7 = [
  // The user said these two are not one book (DODO-SYNC-01): Dodo does not ask again.
  `CREATE TABLE books_apart (
  recording_id TEXT NOT NULL,
  ebook_id TEXT NOT NULL,
  PRIMARY KEY (recording_id, ebook_id)
)`,
];

const VERSION_8 = [
  // Where the chapters of a book to read start (DODO-SYNC-03): a JSON list, always read and written whole.
  `ALTER TABLE book_files ADD COLUMN chapters TEXT`,
];

const VERSION_9 = [
  // The type the user chose for a book (DODO-FMT-02); null while Dodo's own stands.
  `ALTER TABLE books ADD COLUMN picked_kind TEXT`,
  // How each profile reads a series, or a comic without one (DODO-READ-03). Null: not chosen.
  `CREATE TABLE comic_views (
  profile_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  direction TEXT,
  layout TEXT,
  PRIMARY KEY (profile_id, owner_id, kind)
)`,
];

/** `DODO_LIBRARY_MIGRATIONS[n - 1]` takes a file from version n-1 to n. */
const DODO_LIBRARY_MIGRATIONS: readonly (readonly string[])[] = [VERSION_1, VERSION_2, VERSION_3, VERSION_4, VERSION_5, VERSION_6, VERSION_7, VERSION_8, VERSION_9];

export const DODO_LIBRARY_SCHEMA_VERSION = DODO_LIBRARY_MIGRATIONS.length;

/**
 * Tables an older app can do without. They come with no new version, which would keep that app out of the library, so they
 * are made whatever the file's version is.
 */
const IGNORABLE_TABLES: readonly string[] = [
  // Where the pages of a RAR comic are in its file (DODO-READ-14): a JSON `ComicPageList`.
  `CREATE TABLE IF NOT EXISTS comic_pages (
  book_file_id TEXT PRIMARY KEY NOT NULL,
  pages TEXT NOT NULL
)`,
];

export class DodoLibraryTooNewError extends Error {
  constructor(readonly fileVersion: number) {
    super(`dodo library schema ${fileVersion} is newer than this build (${DODO_LIBRARY_SCHEMA_VERSION})`);
    this.name = "DodoLibraryTooNewError";
  }
}

/** A newer Dodo wrote this library, in a schema or a stored form this build does not know: only an update opens it. */
export const isDodoLibraryTooNew = (error: unknown): boolean =>
  error instanceof Error && (error.name === "DodoLibraryTooNewError" || error.name === "LibraryFormatTooNewError");

/**
 * The statements that bring a file at `fileVersion` (its `PRAGMA user_version`) to this build's schema, with the
 * `user_version` bump. Run them in one transaction. For a file that is up to date they change nothing.
 */
export const dodoLibraryMigrationStatements = (fileVersion: number): string[] => {
  if (fileVersion > DODO_LIBRARY_SCHEMA_VERSION) throw new DodoLibraryTooNewError(fileVersion);
  if (fileVersion === DODO_LIBRARY_SCHEMA_VERSION) return [...IGNORABLE_TABLES];
  return [...DODO_LIBRARY_MIGRATIONS.slice(fileVersion).flat(), `PRAGMA user_version = ${DODO_LIBRARY_SCHEMA_VERSION}`, ...IGNORABLE_TABLES];
};

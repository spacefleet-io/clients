/**
 * Dodo's library ops: the changes a device publishes, and the one SQL generator every device applies them with
 * (`dodoOpStatements`). Replaying an op is harmless: an upsert writes the whole row, and a delete takes everything
 * that depends on the row with it.
 */

/** Version of this op vocabulary; a stream declaring a higher one is refused before it is applied. */
export const DODO_OP_STREAM_VERSION = 1;

/** A book file is cut into pieces of this size, each its own sealed object. */
export const BOOK_FILE_CHUNK_SIZE_BYTES = 1024 * 1024;

/** What a book is in the library (DODO-LIB-01). */
export const BOOK_KINDS = ["book", "manga", "comic"] as const;
export type BookKind = (typeof BOOK_KINDS)[number];

/** The file formats Dodo reads (DODO-FMT-01). */
export const BOOK_FORMATS = ["epub", "pdf", "mobi", "azw3"] as const;
export type BookFormat = (typeof BOOK_FORMATS)[number];

export type SeriesRow = { id: string; title: string; sortTitle: string };

export type BookRow = {
  id: string;
  kind: BookKind;
  title: string;
  sortTitle: string;
  /** In the order the book names them; empty when it names none. */
  authors: readonly string[];
  /** The first author as lists sort it ("Verne, Jules"); empty without an author. */
  sortAuthor: string;
  seriesId: string | null;
  /** The volume's place in its series; a fraction for a book between two volumes. */
  seriesPosition: number | null;
  language: string | null;
  publisher: string | null;
  publishedYear: number | null;
  isbn: string | null;
  /** Plain text. */
  description: string | null;
  coverObjectKey: string | null;
  coverThumbObjectKey: string | null;
  createdAt: number;
};

export type BookFileRow = {
  id: string;
  bookId: string;
  format: BookFormat;
  /** The file's own name, for "Save a copy" and for telling two files of one book apart. */
  name: string;
  sizeBytes: number;
  /** Of the whole file, so the same file is not added twice. */
  sha256: string;
  createdAt: number;
};

export type BookFileChunk = { idx: number; objectKey: string; plainOffset: number; plainSize: number };

/** How far a profile is in a book (DODO-READ-05). */
export type ReadingPositionRow = {
  profileId: string;
  bookId: string;
  /** The file `cfi` belongs to. */
  fileId: string;
  /** The exact spot, an EPUB CFI. */
  cfi: string;
  /** The share of the book read, from 0 to 1. */
  fraction: number;
  /** One more at each change: it tells which of two saves came last. */
  seq: number;
  /** The installed app that saved it. */
  device: string;
  /** That device's clock, in milliseconds: to list books read lately, never to choose between two saves. */
  savedAt: number;
};

export const READING_FONTS = ["book", "serif", "sans"] as const;
export const READING_MARGINS = ["narrow", "normal", "wide"] as const;
export const READING_PAGES = ["light", "sepia", "dark"] as const;

/** How a profile wants the text of its books to look (DODO-READ-06). */
export type ReadingLook = {
  font: (typeof READING_FONTS)[number];
  /** Percent of the size the book asks for. */
  textSize: number;
  /** Null: the book's own. */
  lineSpacing: number | null;
  margins: (typeof READING_MARGINS)[number];
  page: (typeof READING_PAGES)[number];
};

export type ReadingLookRow = ReadingLook & { profileId: string };

export const MARK_KINDS = ["bookmark", "highlight"] as const;
export const MARK_COLOURS = ["yellow", "green", "blue", "pink"] as const;
export type MarkColour = (typeof MARK_COLOURS)[number];

/** A page a profile bookmarked, or a passage it highlighted (DODO-READ-07). */
export type ReadingMarkRow = {
  id: string;
  profileId: string;
  bookId: string;
  /** The file `cfi` belongs to. */
  fileId: string;
  kind: (typeof MARK_KINDS)[number];
  /** The page's first spot, or the whole passage: an EPUB CFI. */
  cfi: string;
  /** Its place in the book, from 0 to 1. */
  fraction: number;
  /** The highlighted words, or the first ones of the page; empty on a page without any. */
  text: string;
  chapter: string | null;
  /** Null on a bookmark. */
  colour: MarkColour | null;
  createdAt: number;
};

export type DodoLibraryOp =
  | { type: "series.upsert"; payload: SeriesRow }
  | { type: "book.upsert"; payload: BookRow }
  | { type: "book.delete"; payload: { id: string } }
  | { type: "book_file.upsert"; payload: { file: BookFileRow; chunks: readonly BookFileChunk[] } }
  | { type: "reading_position.set"; payload: ReadingPositionRow }
  | { type: "reading_look.set"; payload: ReadingLookRow }
  | { type: "reading_mark.set"; payload: ReadingMarkRow }
  | { type: "reading_mark.delete"; payload: { id: string } }
  /** The profile was deleted: its places, its look and its marks go. */
  | { type: "profile_reading.clear"; payload: { profileId: string } };

export type DodoSqlStatement = { sql: string; params: Array<string | number | null> };

export class UnknownDodoOpTypeError extends Error {
  constructor(readonly opType: string) {
    super(`unknown dodo library op: ${opType}`);
    this.name = "UnknownDodoOpTypeError";
  }
}

type Columns = Readonly<Record<string, string | number | null>>;

/** Writes the whole row, whether or not one with its key is already there. */
const upsert = (table: string, row: Columns, key: readonly string[] = ["id"]): DodoSqlStatement => {
  const names = Object.keys(row);
  const updates = names.filter((name) => !key.includes(name)).map((name) => `${name} = excluded.${name}`);
  return {
    sql: `INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")}) ON CONFLICT(${key.join(", ")}) DO UPDATE SET ${updates.join(", ")}`,
    params: Object.values(row),
  };
};

/** The SQL that applies `op`; run it in one transaction, in order. */
export const dodoOpStatements = (op: DodoLibraryOp): DodoSqlStatement[] => {
  switch (op.type) {
    case "series.upsert": {
      const s = op.payload;
      return [upsert("series", { id: s.id, title: s.title, sort_title: s.sortTitle })];
    }
    case "book.upsert": {
      const b = op.payload;
      return [
        upsert("books", {
          id: b.id,
          kind: b.kind,
          title: b.title,
          sort_title: b.sortTitle,
          authors: JSON.stringify(b.authors),
          sort_author: b.sortAuthor,
          series_id: b.seriesId,
          series_position: b.seriesPosition,
          language: b.language,
          publisher: b.publisher,
          published_year: b.publishedYear,
          isbn: b.isbn,
          description: b.description,
          cover_object_key: b.coverObjectKey,
          cover_thumb_object_key: b.coverThumbObjectKey,
          created_at: b.createdAt,
        }),
      ];
    }
    case "book.delete": {
      const { id } = op.payload;
      return [
        { sql: "DELETE FROM book_file_chunks WHERE book_file_id IN (SELECT id FROM book_files WHERE book_id = ?)", params: [id] },
        { sql: "DELETE FROM book_files WHERE book_id = ?", params: [id] },
        {
          sql: "DELETE FROM series WHERE id = (SELECT series_id FROM books WHERE id = ?) AND NOT EXISTS (SELECT 1 FROM books WHERE series_id = series.id AND id <> ?)",
          params: [id, id],
        },
        { sql: "DELETE FROM reading_positions WHERE book_id = ?", params: [id] },
        { sql: "DELETE FROM reading_marks WHERE book_id = ?", params: [id] },
        { sql: "DELETE FROM books WHERE id = ?", params: [id] },
      ];
    }
    case "book_file.upsert": {
      const { file: f, chunks } = op.payload;
      return [
        upsert("book_files", {
          id: f.id,
          book_id: f.bookId,
          format: f.format,
          name: f.name,
          size_bytes: f.sizeBytes,
          sha256: f.sha256,
          created_at: f.createdAt,
        }),
        { sql: "DELETE FROM book_file_chunks WHERE book_file_id = ?", params: [f.id] },
        ...chunks.map((c) => ({
          sql: "INSERT INTO book_file_chunks (book_file_id, idx, object_key, plain_offset, plain_size) VALUES (?, ?, ?, ?, ?)",
          params: [f.id, c.idx, c.objectKey, c.plainOffset, c.plainSize],
        })),
      ];
    }
    case "reading_position.set": {
      const p = op.payload;
      return [
        upsert(
          "reading_positions",
          {
            profile_id: p.profileId,
            book_id: p.bookId,
            file_id: p.fileId,
            cfi: p.cfi,
            fraction: p.fraction,
            seq: p.seq,
            device: p.device,
            saved_at: p.savedAt,
          },
          ["profile_id", "book_id"]
        ),
      ];
    }
    case "reading_look.set": {
      const l = op.payload;
      return [
        upsert(
          "reading_looks",
          { profile_id: l.profileId, font: l.font, text_size: l.textSize, line_spacing: l.lineSpacing, margins: l.margins, page: l.page },
          ["profile_id"]
        ),
      ];
    }
    case "reading_mark.set": {
      const m = op.payload;
      return [
        upsert("reading_marks", {
          id: m.id,
          profile_id: m.profileId,
          book_id: m.bookId,
          file_id: m.fileId,
          kind: m.kind,
          cfi: m.cfi,
          fraction: m.fraction,
          text: m.text,
          chapter: m.chapter,
          colour: m.colour,
          created_at: m.createdAt,
        }),
      ];
    }
    case "reading_mark.delete":
      return [{ sql: "DELETE FROM reading_marks WHERE id = ?", params: [op.payload.id] }];
    case "profile_reading.clear":
      return ["reading_positions", "reading_looks", "reading_marks"].map((table) => ({
        sql: `DELETE FROM ${table} WHERE profile_id = ?`,
        params: [op.payload.profileId],
      }));
    default: {
      // `op` is `never` here; at runtime it is whatever arrived. Fail rather than move on without the change.
      const unknownOp: { type: string } = op;
      throw new UnknownDodoOpTypeError(unknownOp.type);
    }
  }
};

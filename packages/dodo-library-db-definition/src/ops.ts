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
export const BOOK_FORMATS = ["epub", "pdf", "mobi", "azw3", "m4b", "mp3", "cbz", "cbr"] as const;
export type BookFormat = (typeof BOOK_FORMATS)[number];

export type SeriesRow = { id: string; title: string; sortTitle: string };

export type BookRow = {
  id: string;
  /** The type the import found; the user's own choice (`book.move`) wins over it. */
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
  /** The file's own name, for "Save a copy" and for telling two files of one book apart. For an audiobook made of several files, their folder's. */
  name: string;
  sizeBytes: number;
  /** Of the whole file, so the same file is not added twice. */
  sha256: string;
  createdAt: number;
  /** What a book to read lists; null for a recording, whose own are in `BookAudio`. */
  chapters: readonly BookChapter[] | null;
};

/** `start` is the share of the whole book read when it begins, as the reader counts it (DODO-SYNC-03). */
export type BookChapter = { title: string; start: number };

export type BookFileChunk = { idx: number; objectKey: string; plainOffset: number; plainSize: number };

/** What a recording adds to its book's file (DODO-META-02). */
export type BookAudio = {
  narrators: readonly string[];
  durationMs: number;
  /** Its files in the order they play. They are stored end to end, each one starting a new piece. */
  parts: ReadonlyArray<{ name: string; sizeBytes: number; durationMs: number }>;
  /** `title` is empty where the recording gives none. */
  chapters: ReadonlyArray<{ title: string; startMs: number }>;
};

/**
 * Where the pages of a RAR comic are in its file (DODO-READ-14): most such archives say it nowhere but in front of each
 * file. The names are left out, which nothing needs and which would take seven times the room.
 */
export type ComicPageList = {
  /** The file says it is read from right to left. */
  rightToLeft: boolean;
  /** Every file of the archive, in its order: the bytes before its packed ones, back to the end of the file before, then the packed ones. */
  files: ReadonlyArray<readonly [headBytes: number, packedBytes: number]>;
  /** The place in `files` of each page, in the order they are read. */
  pages: readonly number[];
};

/** How far a profile is in a book (DODO-READ-05). */
export type ReadingPositionRow = {
  profileId: string;
  bookId: string;
  /** The file `cfi` belongs to. */
  fileId: string;
  /** The exact spot, an EPUB CFI. In a comic, the page counted as one section of a book. */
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

export const COMIC_DIRECTIONS = ["ltr", "rtl"] as const;
export const COMIC_LAYOUTS = ["page", "spread", "scroll"] as const;

/** How a profile reads the pages of a series, or of a comic without one (DODO-FMT-02, DODO-READ-03). */
export type ComicView = {
  direction: (typeof COMIC_DIRECTIONS)[number];
  layout: (typeof COMIC_LAYOUTS)[number];
};

export type DodoLibraryOp =
  | { type: "series.upsert"; payload: SeriesRow }
  | { type: "book.upsert"; payload: BookRow }
  /** Its recording goes with it; a joined recording deleted by its own id leaves its ebook alone. */
  | { type: "book.delete"; payload: { id: string } }
  /** The user's choice of type, kept through every later `book.upsert`. How each profile reads the series goes with it, unless it chose for the new type already. */
  | { type: "book.move"; payload: { id: string; kind: BookKind } }
  /**
   * The recording `id` and the ebook `to` become one book (DODO-SYNC-01); nothing changes when either is gone or already
   * joined. The place each profile saved last, in either, is the book's.
   */
  | { type: "book.join"; payload: { id: string; to: string } }
  /** The recording `id` is a book of its own again, at the place the profiles have in the book it leaves, and is kept apart from it. */
  | { type: "book.separate"; payload: { id: string } }
  /** The recording `id` and the ebook `to` are two books: Dodo does not ask again. `book.join` takes it back. */
  | { type: "book.keep_apart"; payload: { id: string; to: string } }
  /** What the book's file is written in, read again from it (DODO-FMT-14); no choice of the user's. */
  | { type: "book.language"; payload: { id: string; language: string } }
  | {
      type: "book_file.upsert";
      payload: {
        file: BookFileRow;
        chunks: readonly BookFileChunk[];
        /** Null for a file to read. */
        audio: BookAudio | null;
        /** Without one, as an older app sends it, a list already here stays: it belongs to the file's content. */
        pageList?: ComicPageList | null;
      };
    }
  | { type: "reading_position.set"; payload: ReadingPositionRow }
  | { type: "reading_look.set"; payload: ReadingLookRow }
  /** `ownerId` is the series, or the book without one. Only what is given changes. */
  | { type: "comic_view.set"; payload: { profileId: string; ownerId: string; kind: BookKind } & Partial<ComicView> }
  | { type: "reading_mark.set"; payload: ReadingMarkRow }
  | { type: "reading_mark.delete"; payload: { id: string } }
  /** The profile was deleted: its places, its look, its views and its marks go. */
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

/** The type of the `books` row `b`: the user's choice, else what the import found. */
export const SHOWN_KIND_SQL = "COALESCE(b.picked_kind, b.kind)";

/** Two books that both stand alone, neither a comic (DODO-LIB-07): a pair is one ebook and one recording. */
const CAN_JOIN = `r.id <> t.id AND r.joined_to IS NULL AND t.joined_to IS NULL AND NOT EXISTS (SELECT 1 FROM books WHERE joined_to IN (r.id, t.id))
  AND COALESCE(r.picked_kind, r.kind) = 'book' AND COALESCE(t.picked_kind, t.kind) = 'book'`;
/** The row `b` may take the type given: one of a joined pair stays a book. */
const CAN_MOVE = "(? = 'book' OR (b.joined_to IS NULL AND NOT EXISTS (SELECT 1 FROM books j WHERE j.joined_to = b.id)))";

/** Gives the book `target` each profile's place in the book `source`, as one saved after its own. */
const copyPlaces = (target: string, source: string, from: string): string =>
  `INSERT INTO reading_positions (profile_id, book_id, file_id, cfi, fraction, seq, device, saved_at)
  SELECT p.profile_id, ${target}, p.file_id, p.cfi, p.fraction, MAX(p.seq, COALESCE(q.seq, 0)) + 1, p.device, p.saved_at
  FROM ${from} JOIN reading_positions p ON p.book_id = ${source}
  LEFT JOIN reading_positions q ON q.profile_id = p.profile_id AND q.book_id = ${target}`;
const PLACE_TAKEN = `ON CONFLICT(profile_id, book_id) DO UPDATE SET file_id = excluded.file_id, cfi = excluded.cfi, fraction = excluded.fraction,
  seq = excluded.seq, device = excluded.device, saved_at = excluded.saved_at`;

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
        // A new volume (no file yet) goes where the user moved the rest of its series (DODO-LIB-12).
        ...(b.kind === "book" || b.seriesId === null
          ? []
          : [
              {
                sql: `UPDATE books AS b SET picked_kind = (
                    SELECT CASE WHEN COUNT(o.picked_kind) = COUNT(*) AND MIN(o.picked_kind) = MAX(o.picked_kind) THEN MIN(o.picked_kind) END
                    FROM books o WHERE o.series_id = b.series_id AND o.kind = b.kind AND o.id <> b.id)
                  WHERE b.id = ? AND b.picked_kind IS NULL AND NOT EXISTS (SELECT 1 FROM book_files f WHERE f.book_id = b.id)`,
                params: [b.id],
              },
            ]),
      ];
    }
    case "book.delete": {
      const { id } = op.payload;
      return [
        ...["book_file_chunks", "audiobooks", "comic_pages"].map((table) => ({
          sql: `DELETE FROM ${table} WHERE book_file_id IN (SELECT f.id FROM book_files f JOIN books b ON b.id = f.book_id WHERE b.id = ? OR b.joined_to = ?)`,
          params: [id, id],
        })),
        ...["book_files", "reading_positions", "reading_marks"].map((table) => ({
          sql: `DELETE FROM ${table} WHERE book_id IN (SELECT id FROM books WHERE id = ? OR joined_to = ?)`,
          params: [id, id],
        })),
        {
          sql: `DELETE FROM series WHERE id IN (SELECT series_id FROM books WHERE id = ? OR joined_to = ?)
            AND NOT EXISTS (SELECT 1 FROM books WHERE series_id = series.id AND id <> ? AND joined_to IS NOT ?)`,
          params: [id, id, id, id],
        },
        {
          sql: "DELETE FROM books_apart WHERE ebook_id = ? OR recording_id IN (SELECT id FROM books WHERE id = ? OR joined_to = ?)",
          params: [id, id, id],
        },
        { sql: "DELETE FROM books WHERE id = ? OR joined_to = ?", params: [id, id] },
        { sql: "DELETE FROM comic_views WHERE owner_id NOT IN (SELECT COALESCE(series_id, id) FROM books)", params: [] },
      ];
    }
    case "book.move": {
      const { id, kind } = op.payload;
      return [
        {
          sql: `INSERT OR IGNORE INTO comic_views (profile_id, owner_id, kind, direction, layout) SELECT v.profile_id, v.owner_id, ?, v.direction, v.layout
            FROM books b JOIN comic_views v ON v.owner_id = COALESCE(b.series_id, b.id) AND v.kind = ${SHOWN_KIND_SQL} WHERE b.id = ? AND ${CAN_MOVE}`,
          params: [kind, id, kind],
        },
        { sql: `UPDATE books AS b SET picked_kind = ? WHERE b.id = ? AND ${CAN_MOVE}`, params: [kind, id, kind] },
      ];
    }
    case "book.join": {
      const { id, to } = op.payload;
      return [
        {
          sql: `${copyPlaces("t.id", "r.id", "books r JOIN books t")} WHERE r.id = ? AND t.id = ? AND ${CAN_JOIN} AND (q.saved_at IS NULL OR q.saved_at < p.saved_at) ${PLACE_TAKEN}`,
          params: [id, to],
        },
        {
          sql: `UPDATE books SET joined_to = ? WHERE id = ? AND EXISTS (SELECT 1 FROM books r JOIN books t WHERE r.id = ? AND t.id = ? AND ${CAN_JOIN})`,
          params: [to, id, id, to],
        },
        { sql: "DELETE FROM books_apart WHERE recording_id = ? AND ebook_id = ?", params: [id, to] },
      ];
    }
    case "book.separate": {
      const { id } = op.payload;
      return [
        { sql: `${copyPlaces("r.id", "r.joined_to", "books r")} WHERE r.id = ? ${PLACE_TAKEN}`, params: [id] },
        { sql: "INSERT OR IGNORE INTO books_apart (recording_id, ebook_id) SELECT id, joined_to FROM books WHERE id = ? AND joined_to IS NOT NULL", params: [id] },
        { sql: "UPDATE books SET joined_to = NULL WHERE id = ?", params: [id] },
      ];
    }
    case "book.keep_apart": {
      const { id, to } = op.payload;
      return [
        {
          sql: "INSERT OR IGNORE INTO books_apart (recording_id, ebook_id) SELECT r.id, t.id FROM books r JOIN books t WHERE r.id = ? AND t.id = ? AND r.joined_to IS NULL",
          params: [id, to],
        },
      ];
    }
    case "book.language":
      return [{ sql: "UPDATE books SET language = ? WHERE id = ?", params: [op.payload.language, op.payload.id] }];
    case "book_file.upsert": {
      const { file: f, chunks, audio, pageList } = op.payload;
      return [
        upsert("book_files", {
          id: f.id,
          book_id: f.bookId,
          format: f.format,
          name: f.name,
          size_bytes: f.sizeBytes,
          sha256: f.sha256,
          created_at: f.createdAt,
          chapters: f.chapters && JSON.stringify(f.chapters),
        }),
        { sql: "DELETE FROM book_file_chunks WHERE book_file_id = ?", params: [f.id] },
        ...chunks.map((c) => ({
          sql: "INSERT INTO book_file_chunks (book_file_id, idx, object_key, plain_offset, plain_size) VALUES (?, ?, ?, ?, ?)",
          params: [f.id, c.idx, c.objectKey, c.plainOffset, c.plainSize],
        })),
        ...(audio
          ? [
              upsert(
                "audiobooks",
                {
                  book_file_id: f.id,
                  narrators: JSON.stringify(audio.narrators),
                  duration_ms: audio.durationMs,
                  parts: JSON.stringify(audio.parts),
                  chapters: JSON.stringify(audio.chapters),
                },
                ["book_file_id"]
              ),
            ]
          : []),
        ...(pageList ? [upsert("comic_pages", { book_file_id: f.id, pages: JSON.stringify(pageList) }, ["book_file_id"])] : []),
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
    case "comic_view.set": {
      const v = op.payload;
      return [
        {
          sql: `INSERT INTO comic_views (profile_id, owner_id, kind, direction, layout) VALUES (?, ?, ?, ?, ?) ON CONFLICT(profile_id, owner_id, kind)
            DO UPDATE SET direction = COALESCE(excluded.direction, direction), layout = COALESCE(excluded.layout, layout)`,
          params: [v.profileId, v.ownerId, v.kind, v.direction ?? null, v.layout ?? null],
        },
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
      return ["reading_positions", "reading_looks", "comic_views", "reading_marks"].map((table) => ({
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

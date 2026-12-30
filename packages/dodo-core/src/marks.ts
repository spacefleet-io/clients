/** The bookmarks and highlights a profile makes in a book (DODO-READ-07). */
import { MARK_COLOURS, MARK_KINDS, type MarkColour, type ReadingMarkRow } from "@space/dodo-library-db-definition";

export { MARK_COLOURS, type MarkColour };

/** Longer passages are cut in the list; the highlight itself covers all of it. */
export const MARK_TEXT_LENGTH = 500;

/** A mark of the open book. One made in another file of the same book has an empty `cfi`. */
export type ReaderMark = Omit<ReadingMarkRow, "profileId" | "bookId" | "fileId">;
export type NewReaderMark = Omit<ReaderMark, "id" | "createdAt">;
/** Adding a highlight where one already is gives it the new colour. */
export type ReaderMarkChange = { type: "add"; mark: NewReaderMark } | { type: "remove"; id: string };

/** What `value` marks in a book, whatever wrote it, or null when it marks nothing. */
export const newReaderMarkOf = (value: unknown): NewReaderMark | null => {
  const { kind, cfi, fraction, text, chapter, colour } = (value ?? {}) as Partial<Record<keyof NewReaderMark, unknown>>;
  const known = MARK_KINDS.find((candidate) => candidate === kind);
  if (!known || typeof cfi !== "string" || typeof fraction !== "number" || !Number.isFinite(fraction)) return null;
  return {
    kind: known,
    cfi,
    fraction,
    text: typeof text === "string" ? text : "",
    chapter: typeof chapter === "string" ? chapter : null,
    colour: known === "bookmark" ? null : (MARK_COLOURS.find((candidate) => candidate === colour) ?? "yellow"),
  };
};

/** Every mark, one row each, for `readingMarkRowOf`. */
export const READING_MARKS_SQL =
  "SELECT id, profile_id AS profileId, book_id AS bookId, file_id AS fileId, kind, cfi, fraction, text, chapter, colour, created_at AS createdAt FROM reading_marks";
export type ReadingMarkSqlRow = Record<keyof ReadingMarkRow, unknown>;

/** Null for a row this build cannot use, like a kind of mark a later one added. */
export const readingMarkRowOf = (value: unknown): ReadingMarkRow | null => {
  const { id, profileId, bookId, fileId, createdAt } = (value ?? {}) as Partial<ReadingMarkSqlRow>;
  const mark = newReaderMarkOf(value);
  if (!mark || typeof id !== "string" || typeof profileId !== "string" || typeof bookId !== "string" || typeof fileId !== "string") return null;
  return { ...mark, id, profileId, bookId, fileId, createdAt: typeof createdAt === "number" ? createdAt : 0 };
};

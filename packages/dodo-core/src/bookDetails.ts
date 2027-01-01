/** What a book's own page adds to the shelf: its description, and what its audiobook says of itself (DODO-LIB-03, DODO-META-02). */
import type { BookAudio } from "@space/dodo-library-db-definition";
import { withoutGarbledLetters, withoutMarkdown } from "./descriptionText";

export type AudiobookDetails = Pick<BookAudio, "narrators" | "durationMs" | "parts" | "chapters">;
export type BookDetails = { description: string | null; audiobook: AudiobookDetails | null };

/**
 * The details of one book, or of every book without `oneBook`; the first audiobook added speaks for the book. An ebook and its
 * audiobook answer as one, under the ebook's id, to the id of either (DODO-SYNC-01).
 */
export const bookDetailsSql = (oneBook: boolean) => `
  SELECT b.id, COALESCE(b.description, j.description) AS description, a.narrators, a.duration_ms, a.parts, a.chapters
  FROM books b LEFT JOIN books j ON j.joined_to = b.id LEFT JOIN audiobooks a ON a.book_file_id = (
    SELECT f.id FROM book_files f JOIN audiobooks x ON x.book_file_id = f.id WHERE f.book_id IN (b.id, j.id) ORDER BY f.created_at, f.id LIMIT 1)
  WHERE b.joined_to IS NULL${oneBook ? " AND b.id = (SELECT COALESCE(joined_to, id) FROM books WHERE id = ?)" : ""}`;
export type BookDetailsRow = { id: string; description: string | null } & (
  | { narrators: string; duration_ms: number; parts: string; chapters: string }
  | { narrators: null; duration_ms: null; parts: null; chapters: null }
);

export const NO_BOOK_DETAILS: BookDetails = { description: null, audiobook: null };
export const bookDetailsOf = (row: BookDetailsRow | undefined): BookDetails =>
  row
    ? {
        // Books added by an app that kept the signs are shown without them too.
        description: row.description && (withoutMarkdown(withoutGarbledLetters(row.description)) || null),
        audiobook:
          row.narrators === null
            ? null
            : {
                narrators: JSON.parse(row.narrators) as string[],
                durationMs: row.duration_ms,
                parts: JSON.parse(row.parts) as AudiobookDetails["parts"],
                chapters: JSON.parse(row.chapters) as AudiobookDetails["chapters"],
              },
      }
    : NO_BOOK_DETAILS;

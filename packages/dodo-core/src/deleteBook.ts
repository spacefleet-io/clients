/**
 * DODO-LIB-10: deleting books, on the computer and on the phone. A target is the ids of the versions that go (an ebook,
 * its audiobook, or both). The device deletes `deletedBookKeys` from storage first, then publishes `deleteBookOps`.
 */
import type { DodoLibraryOp } from "@space/dodo-library-db-definition";

type Query = <T>(sql: string, params?: unknown[]) => Promise<T[]>;

const marks = (ids: readonly string[]) => ids.map(() => "?").join(", ");

/** The stored pieces only these versions use: their files and covers. */
export const deletedBookKeys = async (query: Query, ids: readonly string[]): Promise<string[]> => {
  const rows = await query<{ key: string }>(
    `WITH pieces AS (
      SELECT f.book_id AS book_id, c.object_key AS key FROM book_file_chunks c JOIN book_files f ON f.id = c.book_file_id
      UNION ALL SELECT id, cover_object_key FROM books
      UNION ALL SELECT id, cover_thumb_object_key FROM books
    )
    SELECT DISTINCT key FROM pieces WHERE key IS NOT NULL AND book_id IN (${marks(ids)})
      AND key NOT IN (SELECT key FROM pieces WHERE key IS NOT NULL AND book_id NOT IN (${marks(ids)}))`,
    [...ids, ...ids]
  );
  return rows.map((row) => row.key);
};

/** The rows `deleteBookOps` decides from: the versions that go, and every recording joined to one of them. */
export const deleteBookRowsSql = (ids: readonly string[]): { sql: string; params: string[] } => ({
  sql: `SELECT id, joined_to FROM books WHERE id IN (${marks(ids)}) OR joined_to IN (${marks(ids)})`,
  params: [...ids, ...ids],
});

/**
 * The library changes that delete these versions. Deleting an ebook takes the recordings joined to it along, so one that
 * is not asked for (it stays, or another device joined it meanwhile) is separated first and keeps its place.
 */
export const deleteBookOps = (rows: ReadonlyArray<{ id: string; joined_to: string | null }>, ids: readonly string[]): DodoLibraryOp[] => {
  const going = new Set(ids);
  return [
    ...rows.filter((row) => !going.has(row.id)).map((row): DodoLibraryOp => ({ type: "book.separate", payload: { id: row.id } })),
    ...rows
      .filter((row) => going.has(row.id) && !(row.joined_to && going.has(row.joined_to)))
      .map((row): DodoLibraryOp => ({ type: "book.delete", payload: { id: row.id } })),
  ];
};

import { startStorageByTitle, type StorageByTitle } from "@space/shared/storageByTitle";

/**
 * What each book takes of the account's storage (STOR-USE-01): its files and its covers, an ebook and
 * its audiobook counted as one (DODO-SYNC-01). `stored` is the server's list
 * of pieces with their counted sizes; `query` reads the library opened on the device.
 */
export const dodoStorageByBook = async (
  query: <T>(sql: string, params?: unknown[]) => Promise<T[]>,
  stored: ReadonlyArray<{ key: string; countedBytes?: number }>
): Promise<StorageByTitle> => {
  const counter = startStorageByTitle(stored);
  const keysOf = new Map<string, string[]>();
  const pieces = await query<{ book_id: string; object_key: string }>(
    "SELECT COALESCE(b.joined_to, b.id) AS book_id, c.object_key FROM book_file_chunks c JOIN book_files f ON f.id = c.book_file_id JOIN books b ON b.id = f.book_id"
  );
  for (const { book_id, object_key } of pieces) {
    const keys = keysOf.get(book_id);
    if (keys) keys.push(object_key);
    else keysOf.set(book_id, [object_key]);
  }
  const books = await query<{ id: string; title: string; authors: string; covers: string }>(
    `SELECT b.id, b.title, b.authors, json_array(b.cover_object_key, b.cover_thumb_object_key, j.cover_object_key, j.cover_thumb_object_key) AS covers
    FROM books b LEFT JOIN books j ON j.joined_to = b.id WHERE b.joined_to IS NULL`
  );
  for (const { id, title, authors, covers } of books) {
    const keys = keysOf.get(id) ?? [];
    for (const key of JSON.parse(covers) as (string | null)[]) if (key) keys.push(key);
    counter.addTitle({ id, title, detail: (JSON.parse(authors) as string[]).join(", ") }, keys);
  }
  return counter.result();
};

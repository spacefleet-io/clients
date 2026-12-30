import { startStorageByTitle, type StorageByTitle } from "@space/shared/storageByTitle";

/**
 * What each book takes of the account's storage (STOR-USE-01): its file and its covers. `stored` is the server's list
 * of pieces with their counted sizes; `query` reads the library opened on the device.
 */
export const dodoStorageByBook = async (
  query: <T>(sql: string, params?: unknown[]) => Promise<T[]>,
  stored: ReadonlyArray<{ key: string; countedBytes?: number }>
): Promise<StorageByTitle> => {
  const counter = startStorageByTitle(stored);
  const keysOf = new Map<string, string[]>();
  const pieces = await query<{ book_id: string; object_key: string }>(
    "SELECT f.book_id, c.object_key FROM book_file_chunks c JOIN book_files f ON f.id = c.book_file_id"
  );
  for (const { book_id, object_key } of pieces) {
    const keys = keysOf.get(book_id);
    if (keys) keys.push(object_key);
    else keysOf.set(book_id, [object_key]);
  }
  const books = await query<{ id: string; title: string; authors: string; cover_object_key: string | null; cover_thumb_object_key: string | null }>(
    "SELECT id, title, authors, cover_object_key, cover_thumb_object_key FROM books"
  );
  for (const { id, title, authors, cover_object_key, cover_thumb_object_key } of books) {
    const keys = keysOf.get(id) ?? [];
    if (cover_object_key) keys.push(cover_object_key);
    if (cover_thumb_object_key) keys.push(cover_thumb_object_key);
    counter.addTitle({ id, title, detail: (JSON.parse(authors) as string[]).join(", ") }, keys);
  }
  return counter.result();
};

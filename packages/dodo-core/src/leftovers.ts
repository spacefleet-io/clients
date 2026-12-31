/** Every stored piece Dodo's library names: the clean-up of leftovers (STOR-PLACE-06) deletes none of these. A failed read rejects: nothing may be judged then. */
export const dodoKeysInUse = async (query: <T>(sql: string, params?: unknown[]) => Promise<T[]>): Promise<Set<string>> => {
  const inUse = new Set<string>();
  for (const sql of [
    "SELECT object_key AS key FROM book_file_chunks",
    "SELECT cover_object_key AS key FROM books WHERE cover_object_key IS NOT NULL",
    "SELECT cover_thumb_object_key AS key FROM books WHERE cover_thumb_object_key IS NOT NULL",
  ])
    for (const { key } of await query<{ key: string }>(sql)) inUse.add(key);
  return inUse;
};

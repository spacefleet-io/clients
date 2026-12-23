/**
 * STOR-USE-01: what each title of an app's library takes of the account's storage. The sizes are the server's own
 * figures (`GET /storage/objects/by-app`), the titles come from the library on the device, which alone can read them.
 * Portable: no DOM, no node:*.
 */

/** One title (a film, a show, an album) and what it counts for. `detail` is a second line, e.g. the album's artist. */
export type TitleStorage = { id: string; title: string; detail: string | null; usedBytes: number };

export type StorageByTitle = {
  /** What the app counts for in total: every title's figure plus `otherBytes`. */
  totalBytes: number;
  /** Biggest first; a title that stores nothing is left out. */
  titles: TitleStorage[];
  /** Pieces of no single title: shared by several, still uploading, or left over and waiting to be cleaned. */
  otherBytes: number;
};

export type StorageByTitleCounter = {
  addTitle: (title: { id: string; title: string; detail?: string | null }, keys: Iterable<string>) => void;
  result: () => StorageByTitle;
};

/** The same figures under the titles the app shows: the ones in the user's language or edited by them. */
export const withShownTitles = (
  storage: StorageByTitle,
  shown: ReadonlyArray<{ id: string; title: string }>
): StorageByTitle => {
  const names = new Map(shown.map(({ id, title }) => [id, title]));
  return { ...storage, titles: storage.titles.map((entry) => ({ ...entry, title: names.get(entry.id) ?? entry.title })) };
};

/** Titles are added one at a time, so a phone never holds every title's list of pieces at once. */
export const startStorageByTitle = (
  stored: ReadonlyArray<{ key: string; countedBytes?: number }>
): StorageByTitleCounter => {
  const sizes = new Map<string, number>();
  let totalBytes = 0;
  for (const { key, countedBytes } of stored) {
    if (countedBytes === undefined) throw new Error("storage by title: the server did not send the sizes");
    sizes.set(key, countedBytes);
    totalBytes += countedBytes;
  }
  const titles: TitleStorage[] = [];
  /** The one title using a piece; null once a second title uses it too. */
  const owners = new Map<string, TitleStorage | null>();

  return {
    addTitle: ({ id, title, detail }, keys) => {
      const entry: TitleStorage = { id, title, detail: detail || null, usedBytes: 0 };
      titles.push(entry);
      for (const key of keys) {
        const size = sizes.get(key);
        if (size === undefined) continue;
        const owner = owners.get(key);
        if (owner === undefined) {
          owners.set(key, entry);
          entry.usedBytes += size;
        } else if (owner !== null && owner !== entry) {
          owners.set(key, null);
          owner.usedBytes -= size;
        }
      }
    },
    result: () => {
      const listed = titles
        .filter((title) => title.usedBytes > 0)
        .sort((a, b) => b.usedBytes - a.usedBytes || a.title.localeCompare(b.title));
      return { totalBytes, titles: listed, otherBytes: totalBytes - listed.reduce((sum, title) => sum + title.usedBytes, 0) };
    },
  };
};

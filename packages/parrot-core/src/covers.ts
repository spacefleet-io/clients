/** An album's two cover keys as the library stores them; an album imported before the small copy existed has none. */
export type ParrotCoverKeys = { coverObjectKey: string | null; coverThumbObjectKey: string | null };

/** The key to show in a tile or list: the small copy, else the large one. */
export const parrotCoverThumbKey = (album: ParrotCoverKeys): string | null => album.coverThumbObjectKey ?? album.coverObjectKey;

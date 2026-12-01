/**
 * PAR-LIB-08 on a page's song list: an album's, a playlist's and a genre's page show the Songs list's ⚙ column chooser
 * and header sorts, without its Filter panel. Each kind of page keeps one choice of columns for all its pages; the
 * order a header click picks lasts while the page is open, and its third click goes back to the page's own order.
 */
import type { ParrotSongFieldDef } from "./songFields";
import {
  compareParrotSongs,
  isParrotUserSongField,
  parseParrotSongColumns,
  PARROT_SONG_DEFAULT_COLUMNS,
  type ParrotLibrarySongFacts,
  type ParrotSongColumn,
  type ParrotSongFieldId,
  type ParrotSongOrder,
} from "./libraryView";

/** The kinds of page whose song list has columns, each with one choice of columns shared by all its pages. */
export const PARROT_PAGE_SONG_LISTS = ["album", "playlist", "genre"] as const;
export type ParrotPageSongList = (typeof PARROT_PAGE_SONG_LISTS)[number];

/** Where each app keeps the page columns, beside the library's own picks (`parrot.libraryPrefs`). */
export const PARROT_PAGE_SONG_COLUMNS_STORAGE_KEY = "parrot.pageSongColumns";

/**
 * The columns shown until the user picks: an album's page leaves out the album (every song is on it), the others show
 * the Songs list's defaults.
 */
export const PARROT_PAGE_DEFAULT_COLUMNS: Readonly<Record<ParrotPageSongList, readonly ParrotSongColumn[]>> = {
  album: ["artist", "duration"],
  playlist: PARROT_SONG_DEFAULT_COLUMNS,
  genre: PARROT_SONG_DEFAULT_COLUMNS,
};

/** Each kind of page's picked columns; a kind left out shows its defaults. */
export type ParrotPageSongColumns = Partial<Record<ParrotPageSongList, ParrotSongColumn[]>>;

/** The stored page columns read leniently: an unknown kind or column is dropped, anything not a record is no pick. */
export const parseParrotPageSongColumns = (value: unknown): ParrotPageSongColumns => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const raw: Record<string, unknown> = { ...value };
  const picked: ParrotPageSongColumns = {};
  for (const list of PARROT_PAGE_SONG_LISTS) {
    const columns = parseParrotSongColumns(raw[list]);
    if (columns) picked[list] = columns;
  }
  return picked;
};

/** The columns a kind of page shows: the user's pick without the fields he no longer has, else the defaults. */
export const parrotPageSongColumns = (picked: ParrotPageSongColumns, list: ParrotPageSongList, defs: readonly ParrotSongFieldDef[]): ParrotSongColumn[] =>
  (picked[list] ?? [...PARROT_PAGE_DEFAULT_COLUMNS[list]]).filter((column) => !isParrotUserSongField(column) || defs.some((def) => `f:${def.id}` === column));

/**
 * A click on a column's name on a page: another column than the arrow's sorts by it ascending, the arrow's column
 * ascending turns descending, descending goes back to the page's own order (null).
 */
export const nextParrotPageSongOrder = (order: ParrotSongOrder | null, field: ParrotSongFieldId): ParrotSongOrder | null => {
  if (order?.field !== field) return { field, dir: "asc" };
  return order.dir === "asc" ? { field, dir: "desc" } : null;
};

/**
 * A page's items in `order`, songs with no value last both ways and ties kept in the page's own order; no order keeps
 * the page's own order. `song` reads an item's song, so a playlist's entries keep their positions.
 */
export const sortParrotPageItems = <T>(items: readonly T[], order: ParrotSongOrder | null, song: (item: T) => ParrotLibrarySongFacts): T[] => {
  if (!order) return [...items];
  const compare = compareParrotSongs(order);
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => compare(song(a.item), song(b.item)) || a.index - b.index)
    .map(({ item }) => item);
};

/** A page's songs in `order` (`sortParrotPageItems` on the songs themselves). */
export const sortParrotPageSongs = <S extends ParrotLibrarySongFacts>(songs: readonly S[], order: ParrotSongOrder | null): S[] =>
  sortParrotPageItems(songs, order, (song) => song);

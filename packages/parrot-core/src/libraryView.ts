/**
 * The Library page's sorts and filters for each of its tabs, Albums, Artists and Songs (PAR-LIB-06), one model for
 * every browser-engine Parrot surface (desktop renderer, web player) so the same picks give the same lists everywhere.
 * Everything here reads what the library already stores (year, genre, the original file's format, stored lyrics, the
 * Liked songs playlist) or what this device remembers (the listening history, PAR-HOME-02); nothing is fetched.
 */
import { formatClock } from "@space/shared/format";
import type { ListeningHistory } from "./history";
import { parrotGenreHas, parrotGenreId, tidyParrotGenres, type ParrotGenreIndex } from "./genres";
import type { ParrotShellKey } from "./shellStrings";

export const PARROT_LIBRARY_TABS = ["albums", "artists", "songs"] as const;
export type ParrotLibraryTab = (typeof PARROT_LIBRARY_TABS)[number];

/** Each tab's orders behind its Sort button, the default first. */
export const PARROT_LIBRARY_SORTS = {
  albums: ["recent", "played", "title", "artist", "year"],
  artists: ["name", "plays", "albums", "songs"],
  songs: ["title", "artist", "album", "year", "duration"],
} as const satisfies Record<ParrotLibraryTab, readonly string[]>;
export type ParrotLibrarySortOf<T extends ParrotLibraryTab> = (typeof PARROT_LIBRARY_SORTS)[T][number];
export type ParrotLibrarySort = ParrotLibrarySortOf<ParrotLibraryTab>;

export type ParrotLibraryFilterKind = "liked" | "genre" | "decade" | "lyrics" | "lossless";

/** Each tab's filters, in the order the Filter panel shows them (the picks first, then the on / off filters). */
export const PARROT_LIBRARY_FILTERS = {
  albums: ["genre", "decade", "lossless"],
  artists: ["genre"],
  songs: ["liked", "genre", "decade", "lyrics", "lossless"],
} as const satisfies Record<ParrotLibraryTab, readonly ParrotLibraryFilterKind[]>;

/**
 * The Songs list's fields (PAR-LIB-08): what a column shows, what a click on its name sorts by and, for a number field,
 * what the Filter panel narrows to a range. Text fields sort A–Z; year, length and number fields sort lowest first and
 * filter by a from–to range. Later fields (BPM, the user's own number fields, PAR-FIELD-01) join this list.
 */
export type ParrotSongFieldKind = "text" | "year" | "duration" | "number";
export const PARROT_SONG_FIELDS = {
  title: { kind: "text" },
  artist: { kind: "text" },
  album: { kind: "text" },
  year: { kind: "year" },
  duration: { kind: "duration" },
} as const satisfies Record<string, { kind: ParrotSongFieldKind }>;
export type ParrotSongFieldId = keyof typeof PARROT_SONG_FIELDS;
export const PARROT_SONG_FIELD_IDS = Object.keys(PARROT_SONG_FIELDS) as ParrotSongFieldId[];
export const parrotSongFieldKind = (field: ParrotSongFieldId): ParrotSongFieldKind => PARROT_SONG_FIELDS[field].kind;
/** The fields the Filter panel narrows to a from–to range: every number field. */
export const PARROT_SONG_RANGE_FIELDS: readonly ParrotSongFieldId[] = PARROT_SONG_FIELD_IDS.filter((field) => parrotSongFieldKind(field) !== "text");

/**
 * The Songs list's columns the user can show or hide, in the order they stand after the title (always shown), and the
 * ones shown until the user picks: today's columns, artist, album and length.
 */
export const PARROT_SONG_COLUMNS = ["artist", "album", "year", "duration"] as const satisfies readonly ParrotSongFieldId[];
export type ParrotSongColumn = (typeof PARROT_SONG_COLUMNS)[number];
export const PARROT_SONG_DEFAULT_COLUMNS: readonly ParrotSongColumn[] = ["artist", "album", "duration"];

/** A Songs order set by a click on a column's name: the field and its direction. */
export type ParrotSongOrder = { field: ParrotSongFieldId; dir: "asc" | "desc" };

/** A number field's from–to range, both ends included; an end left out is open. */
export type ParrotSongRange = { min?: number; max?: number };

/** The picks of one tab's filters; a filter left out is off. */
export type ParrotLibraryFilters = {
  /** One genre, compared without case or accents. */
  genre?: string;
  /** The first year of a decade: 1990 keeps 1990 to 1999. */
  decade?: number;
  liked?: boolean;
  lyrics?: boolean;
  lossless?: boolean;
  /** Songs: number fields narrowed to a range (PAR-LIB-08); a song with no value for a ranged field is left out. */
  ranges?: Partial<Record<ParrotSongFieldId, ParrotSongRange>>;
};

export type ParrotLibraryTabPrefs<T extends ParrotLibraryTab = ParrotLibraryTab> = {
  sort: ParrotLibrarySortOf<T>;
  filters: ParrotLibraryFilters;
  /** Songs only: the order picked by a click on a column's name, in place of `sort` (PAR-LIB-08). */
  order?: ParrotSongOrder;
  /** Songs only: the columns shown; absent, `PARROT_SONG_DEFAULT_COLUMNS`. */
  columns?: readonly ParrotSongColumn[];
};
export type ParrotLibraryPrefs = { [T in ParrotLibraryTab]: ParrotLibraryTabPrefs<T> };

/** Where a browser-engine app keeps each tab's sort and filters, so the library opens on the user's last picks. */
export const PARROT_LIBRARY_PREFS_STORAGE_KEY = "parrot.libraryPrefs";

export const defaultParrotLibraryPrefs = (): ParrotLibraryPrefs => ({
  albums: { sort: "recent", filters: {} },
  artists: { sort: "name", filters: {} },
  songs: { sort: "title", filters: {} },
});

const parseFilters = (tab: ParrotLibraryTab, value: unknown): ParrotLibraryFilters => {
  if (!value || typeof value !== "object") return {};
  const raw: Record<string, unknown> = { ...value };
  const allowed: readonly string[] = PARROT_LIBRARY_FILTERS[tab];
  const filters: ParrotLibraryFilters = {};
  if (allowed.includes("genre") && typeof raw.genre === "string" && raw.genre.trim()) filters.genre = raw.genre;
  if (allowed.includes("decade") && typeof raw.decade === "number" && Number.isInteger(raw.decade) && raw.decade % 10 === 0) filters.decade = raw.decade;
  for (const flag of ["liked", "lyrics", "lossless"] as const) if (allowed.includes(flag) && raw[flag] === true) filters[flag] = true;
  if (tab === "songs") {
    const ranges = parseRanges(raw.ranges);
    if (ranges) filters.ranges = ranges;
  }
  return filters;
};

const finite = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);

/** Only number fields, only ends that are numbers; a range with neither end is no range. */
const parseRanges = (value: unknown): ParrotLibraryFilters["ranges"] => {
  if (!value || typeof value !== "object") return undefined;
  const raw: Record<string, unknown> = { ...value };
  const ranges: NonNullable<ParrotLibraryFilters["ranges"]> = {};
  for (const field of PARROT_SONG_RANGE_FIELDS) {
    const one = raw[field];
    if (!one || typeof one !== "object") continue;
    const ends: Record<string, unknown> = { ...one };
    const range = parrotSongRange(finite(ends.min), finite(ends.max));
    if (range) ranges[field] = range;
  }
  return Object.keys(ranges).length > 0 ? ranges : undefined;
};

/** A range from what the user typed: none when both ends are empty, the ends swapped when typed high to low. */
export const parrotSongRange = (min: number | undefined, max: number | undefined): ParrotSongRange | undefined => {
  if (min === undefined && max === undefined) return undefined;
  if (min !== undefined && max !== undefined && min > max) return { min: max, max: min };
  return { ...(min !== undefined && { min }), ...(max !== undefined && { max }) };
};

const parseOrder = (value: unknown): ParrotSongOrder | undefined => {
  if (!value || typeof value !== "object") return undefined;
  const raw: Record<string, unknown> = { ...value };
  const field = PARROT_SONG_FIELD_IDS.find((one) => one === raw.field);
  return field && (raw.dir === "asc" || raw.dir === "desc") ? { field, dir: raw.dir } : undefined;
};

/** The columns kept in their list order, each once; anything unknown dropped. Not a list: the default columns. */
const parseColumns = (value: unknown): ParrotSongColumn[] | undefined =>
  Array.isArray(value) ? PARROT_SONG_COLUMNS.filter((column) => value.includes(column)) : undefined;

/** Reads stored picks back; an unknown sort or filter falls back to the tab's default, anything unreadable to all defaults. */
export const parseParrotLibraryPrefs = (raw: string | null | undefined): ParrotLibraryPrefs => {
  const prefs = defaultParrotLibraryPrefs();
  if (!raw) return prefs;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return prefs;
  }
  if (!value || typeof value !== "object") return prefs;
  const stored: Record<string, unknown> = { ...value };
  for (const tab of PARROT_LIBRARY_TABS) {
    const picks = stored[tab];
    if (!picks || typeof picks !== "object") continue;
    const sort = "sort" in picks ? picks.sort : undefined;
    const sorts: readonly string[] = PARROT_LIBRARY_SORTS[tab];
    const known = sorts.find((one) => one === sort);
    // The tab's sort union differs per tab; `known` came from that tab's own list.
    if (known) prefs[tab] = { ...prefs[tab], sort: known } as never;
    prefs[tab].filters = parseFilters(tab, "filters" in picks ? picks.filters : undefined);
    if (tab === "songs") {
      const order = parseOrder("order" in picks ? picks.order : undefined);
      const columns = parseColumns("columns" in picks ? picks.columns : undefined);
      if (order) prefs.songs.order = order;
      if (columns) prefs.songs.columns = columns;
    }
  }
  return prefs;
};

/** How many filters are on; each ranged field counts as one. */
export const countParrotLibraryFilters = (filters: ParrotLibraryFilters): number =>
  (filters.genre ? 1 : 0) +
  (filters.decade !== undefined ? 1 : 0) +
  (filters.liked ? 1 : 0) +
  (filters.lyrics ? 1 : 0) +
  (filters.lossless ? 1 : 0) +
  Object.values(filters.ranges ?? {}).filter(Boolean).length;

/** What the filters and sorts read off an album (desktop `ParrotLibraryAlbum`, web `AlbumRow`). */
export type ParrotLibraryAlbumFacts = {
  id: string;
  title: string;
  artistName: string;
  artistId?: string | null;
  year: number | null;
  addedAt: number;
  genre?: string | null;
};
export type ParrotLibraryArtistFacts = { id: string; name: string; albumCount: number; trackCount: number };
/** A song's year and genre are the ones it shows (its own, else its album's); `lossless` is its original file's. */
export type ParrotLibrarySongFacts = {
  id: string;
  albumId: string;
  title: string;
  artistName: string;
  artistId?: string | null;
  albumTitle: string;
  durationMs: number | null;
  year?: number | null;
  genre?: string | null;
  lossless?: boolean | number | null;
  hasLyrics?: boolean | number | null;
};

/** The whole library and this device's history, which some filters and sorts look across. */
export type ParrotLibraryContext = {
  albums: readonly ParrotLibraryAlbumFacts[];
  songs: readonly ParrotLibrarySongFacts[];
  history: ListeningHistory;
  /** The songs in the Liked songs playlist (PAR-PL-04). */
  likedSongIds: ReadonlySet<string>;
  /** The catalog's genre list (PAR-GENRE-01), once this device has it: genres are tidied and grouped by it. */
  genreIndex?: ParrotGenreIndex | null;
};

/** A stored genre text split into its genres, tidied as PAR-GENRE-01 says ("Rock/Pop" is Rock and Pop once the list knows both). */
export const parrotGenres = (genre: string | null | undefined, index?: ParrotGenreIndex | null): string[] => tidyParrotGenres(genre, index);

const hasGenre = (genre: string | null | undefined, wanted: string, index?: ParrotGenreIndex | null) => parrotGenreHas(genre, wanted.trim(), index);

export const parrotDecade = (year: number | null | undefined): number | null => (year && year > 0 ? Math.floor(year / 10) * 10 : null);

const byText = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });
/** Newest first; a missing value last. */
const byNewest = (a: number | null | undefined, b: number | null | undefined) => (b ?? -Infinity) - (a ?? -Infinity) || 0;

/** Per album: true when it has songs and every one's original file is lossless. */
const losslessAlbums = (songs: readonly ParrotLibrarySongFacts[]): Set<string> => {
  const seen = new Map<string, boolean>();
  for (const song of songs) seen.set(song.albumId, (seen.get(song.albumId) ?? true) && !!song.lossless);
  return new Set([...seen].filter(([, lossless]) => lossless).map(([id]) => id));
};

/** Per artist: the genres of their albums and songs. */
const artistGenres = (context: ParrotLibraryContext): Map<string, string[]> => {
  const genres = new Map<string, string[]>();
  const add = (artistId: string | null | undefined, genre: string | null | undefined) => {
    if (!artistId || !genre) return;
    const list = genres.get(artistId) ?? [];
    list.push(genre);
    genres.set(artistId, list);
  };
  for (const album of context.albums) add(album.artistId, album.genre);
  for (const song of context.songs) add(song.artistId, song.genre);
  return genres;
};

/** The genres a tab's Genre filter offers: every genre its rows carry, once each (first spelling kept), A to Z. */
export const parrotLibraryGenreOptions = (tab: ParrotLibraryTab, context: ParrotLibraryContext): string[] => {
  const tags = tab === "songs" ? context.songs.map((song) => song.genre) : [...context.albums.map((album) => album.genre), ...(tab === "artists" ? context.songs.map((song) => song.genre) : [])];
  const found = new Map<string, string>();
  for (const tag of tags) for (const genre of parrotGenres(tag, context.genreIndex)) if (!found.has(parrotGenreId(genre, context.genreIndex))) found.set(parrotGenreId(genre, context.genreIndex), genre);
  return [...found.values()].sort(byText);
};

/** The decades a tab's Decade filter offers, newest first. */
export const parrotLibraryDecadeOptions = (tab: ParrotLibraryTab, context: ParrotLibraryContext): number[] => {
  const years = tab === "songs" ? context.songs.map((song) => song.year) : context.albums.map((album) => album.year);
  return [...new Set(years.map(parrotDecade).filter((decade): decade is number => decade !== null))].sort((a, b) => b - a);
};

/** The Albums tab's grid: `filters` applied, then `sort`. */
export const shownParrotAlbums = <A extends ParrotLibraryAlbumFacts>(
  albums: readonly A[],
  prefs: ParrotLibraryTabPrefs<"albums">,
  context: ParrotLibraryContext
): A[] => {
  const { filters, sort } = prefs;
  const lossless = filters.lossless ? losslessAlbums(context.songs) : null;
  const kept = albums.filter(
    (album) =>
      (!filters.genre || hasGenre(album.genre, filters.genre, context.genreIndex)) &&
      (filters.decade === undefined || parrotDecade(album.year) === filters.decade) &&
      (!lossless || lossless.has(album.id))
  );
  const playedAt = new Map<string, number>();
  for (const entry of context.history.albums) if (!playedAt.has(entry.albumId)) playedAt.set(entry.albumId, entry.playedAt);
  return kept.sort((a, b) => {
    switch (sort) {
      case "played":
        // Played on this device first, last played first; then the rest as "Recently added".
        return byNewest(playedAt.get(a.id), playedAt.get(b.id)) || b.addedAt - a.addedAt || byText(a.title, b.title);
      case "title":
        return byText(a.title, b.title) || byText(a.artistName, b.artistName);
      case "artist":
        return byText(a.artistName, b.artistName) || (a.year ?? 0) - (b.year ?? 0) || byText(a.title, b.title);
      case "year":
        return byNewest(a.year, b.year) || byText(a.artistName, b.artistName) || byText(a.title, b.title);
      default:
        // "recent": one import adds a whole folder at once, so the title breaks ties.
        return b.addedAt - a.addedAt || byText(a.title, b.title);
    }
  });
};

/** The Artists tab's grid: `filters` applied, then `sort`. */
export const shownParrotArtists = <R extends ParrotLibraryArtistFacts>(
  artists: readonly R[],
  prefs: ParrotLibraryTabPrefs<"artists">,
  context: ParrotLibraryContext
): R[] => {
  const { filters, sort } = prefs;
  const genres = filters.genre ? artistGenres(context) : null;
  const kept = artists.filter((artist) => !genres || (genres.get(artist.id) ?? []).some((genre) => hasGenre(genre, filters.genre!, context.genreIndex)));
  const plays = context.history.artistPlays;
  return kept.sort((a, b) => {
    switch (sort) {
      case "plays":
        return (plays[b.id] ?? 0) - (plays[a.id] ?? 0) || byText(a.name, b.name);
      case "albums":
        return b.albumCount - a.albumCount || b.trackCount - a.trackCount || byText(a.name, b.name);
      case "songs":
        return b.trackCount - a.trackCount || byText(a.name, b.name);
      default:
        return byText(a.name, b.name);
    }
  });
};

/**
 * A song's value for a field, as its column shows it: the text, the year when known, the length in whole seconds
 * (the list's "3:07" is 187). `null`: the song has none.
 */
export const parrotSongFieldValue = (song: ParrotLibrarySongFacts, field: ParrotSongFieldId): string | number | null => {
  switch (field) {
    case "title":
      return song.title;
    case "artist":
      return song.artistName;
    case "album":
      return song.albumTitle;
    case "year":
      return song.year && song.year > 0 ? song.year : null;
    case "duration":
      return song.durationMs == null || !Number.isFinite(song.durationMs) || song.durationMs < 0 ? null : Math.floor(song.durationMs / 1000);
  }
};

/** The order each named Songs sort runs in, so a click on a column's name and the Sort panel mark the same order. */
const SONG_SORT_ORDERS: Record<ParrotLibrarySortOf<"songs">, ParrotSongOrder> = {
  title: { field: "title", dir: "asc" },
  artist: { field: "artist", dir: "asc" },
  album: { field: "album", dir: "asc" },
  year: { field: "year", dir: "desc" },
  duration: { field: "duration", dir: "desc" },
};

/** The named sort that runs in `order`, if the Sort panel has one. */
export const namedParrotSongSort = (order: ParrotSongOrder): ParrotLibrarySortOf<"songs"> | undefined =>
  PARROT_LIBRARY_SORTS.songs.find((sort) => SONG_SORT_ORDERS[sort].field === order.field && SONG_SORT_ORDERS[sort].dir === order.dir);

/**
 * The column showing an arrow, and its direction: the order a click on a column's name picked, else the named sort's
 * column; none for the tab's default order (Title A–Z) left as it opens.
 */
export const parrotSongSortArrow = (prefs: ParrotLibraryTabPrefs<"songs">): ParrotSongOrder | null =>
  prefs.order ?? (prefs.sort === PARROT_LIBRARY_SORTS.songs[0] ? null : SONG_SORT_ORDERS[prefs.sort]);

/**
 * A click on a column's name (PAR-LIB-08): another column than the arrow's sorts by it ascending (A–Z, oldest,
 * shortest, lowest), the arrow's column ascending turns descending, descending goes back to the tab's default order.
 */
export const nextParrotSongPrefs = (prefs: ParrotLibraryTabPrefs<"songs">, field: ParrotSongFieldId): ParrotLibraryTabPrefs<"songs"> => {
  const arrow = parrotSongSortArrow(prefs);
  const { order: _order, ...rest } = prefs;
  if (arrow?.field !== field) return { ...rest, order: { field, dir: "asc" } };
  if (arrow.dir === "asc") return { ...rest, order: { field, dir: "desc" } };
  return { ...rest, sort: PARROT_LIBRARY_SORTS.songs[0] };
};

/**
 * What the Sort panel marks: the named sort running now, or, for a column order it has no name for (Title Z–A,
 * Release year oldest first), that order, shown as one extra marked line.
 */
export const parrotSongSortMark = (prefs: ParrotLibraryTabPrefs<"songs">): { sort: ParrotLibrarySortOf<"songs"> } | { order: ParrotSongOrder } => {
  if (!prefs.order) return { sort: prefs.sort };
  const sort = namedParrotSongSort(prefs.order);
  return sort ? { sort } : { order: prefs.order };
};

/** Each field's name in the shell's words (`library.*`), for headings and the Sort panel's extra line. */
export const PARROT_SONG_FIELD_LABEL_KEYS = {
  title: "library.sortTitle",
  artist: "library.sortArtist",
  album: "library.sortAlbum",
  year: "library.sortYear",
  duration: "library.length",
} as const satisfies Record<ParrotSongFieldId, ParrotShellKey>;

const ORDER_LABEL_KEYS = {
  text: { asc: "library.sortAz", desc: "library.sortZa" },
  year: { asc: "library.sortOldest", desc: "library.sortNewest" },
  duration: { asc: "library.sortShortest", desc: "library.sortDuration" },
  number: { asc: "library.sortLowest", desc: "library.sortHighest" },
} as const satisfies Record<ParrotSongFieldKind, Record<ParrotSongOrder["dir"], ParrotShellKey>>;

/**
 * An order's words in the shell's strings: `key` takes the field's name (`fieldKey`) as `{sort}`, so the Sort panel's
 * extra line reads "Title (Z–A)", "Release year (oldest first)" or "BPM (highest first)".
 */
export const parrotSongOrderLabelKeys = (order: ParrotSongOrder): { key: ParrotShellKey; fieldKey: ParrotShellKey } => ({
  key: ORDER_LABEL_KEYS[parrotSongFieldKind(order.field)][order.dir],
  fieldKey: PARROT_SONG_FIELD_LABEL_KEYS[order.field],
});

/** The lowest and highest value the library's songs carry for a field, the range filter's hints; null when none has one. */
export const parrotSongFieldBounds = (songs: readonly ParrotLibrarySongFacts[], field: ParrotSongFieldId): { min: number; max: number } | null => {
  let bounds: { min: number; max: number } | null = null;
  for (const song of songs) {
    const value = parrotSongFieldValue(song, field);
    if (typeof value !== "number") continue;
    bounds = bounds ? { min: Math.min(bounds.min, value), max: Math.max(bounds.max, value) } : { min: value, max: value };
  }
  return bounds;
};

/** A number field's value as the range filter writes it: a length as "3:07", anything else as the number. */
export const formatParrotSongFieldValue = (field: ParrotSongFieldId, value: number): string =>
  parrotSongFieldKind(field) === "duration" ? formatClock(value) : String(value);

/**
 * What the user typed in a range filter's box: `undefined` for an empty box (that end open), `null` for something
 * that is not a value of the field. A length is "3:07", "1:02:30" or whole minutes ("4" is 4:00); a year a whole
 * number; a number field any number ("120", "120.5" or "120,5").
 */
export const parseParrotSongFieldValue = (field: ParrotSongFieldId, text: string): number | null | undefined => {
  const typed = text.trim();
  if (!typed) return undefined;
  const kind = parrotSongFieldKind(field);
  if (kind === "duration") {
    const clock = /^(\d+)(?::([0-5]?\d))?(?::([0-5]\d))?$/.exec(typed);
    if (!clock) return null;
    const [, first, second, third] = clock;
    if (third !== undefined) return Number(first) * 3600 + Number(second) * 60 + Number(third);
    return second !== undefined ? Number(first) * 60 + Number(second) : Number(first) * 60;
  }
  if (kind === "text") return null;
  const value = Number(typed.replace(",", "."));
  if (!Number.isFinite(value) || !/^-?\d+([.,]\d+)?$/.test(typed)) return null;
  return kind === "year" && !Number.isInteger(value) ? null : value;
};

/** Missing values last whichever way the order runs; numbers by size, text as the list's names sort. */
const byOrder =
  ({ field, dir }: ParrotSongOrder) =>
  (a: ParrotLibrarySongFacts, b: ParrotLibrarySongFacts): number => {
    const left = parrotSongFieldValue(a, field);
    const right = parrotSongFieldValue(b, field);
    if (left === null || right === null) return left === right ? 0 : left === null ? 1 : -1;
    const compared = typeof left === "number" && typeof right === "number" ? left - right : byText(String(left), String(right));
    return dir === "asc" ? compared : -compared;
  };

const inRange = (song: ParrotLibrarySongFacts, field: ParrotSongFieldId, range: ParrotSongRange | undefined): boolean => {
  if (!range) return true;
  const value = parrotSongFieldValue(song, field);
  return typeof value === "number" && (range.min === undefined || value >= range.min) && (range.max === undefined || value <= range.max);
};

/**
 * The Songs tab's list: `filters` applied (a number field's range keeps its ends), then the column order a click on a
 * column's name picked (PAR-LIB-08), else `sort`.
 */
export const shownParrotSongs = <S extends ParrotLibrarySongFacts>(songs: readonly S[], prefs: ParrotLibraryTabPrefs<"songs">, context: ParrotLibraryContext): S[] => {
  const { filters, order } = prefs;
  const ranges = Object.entries(filters.ranges ?? {}) as Array<[ParrotSongFieldId, ParrotSongRange | undefined]>;
  const kept = songs.filter(
    (song) =>
      (!filters.liked || context.likedSongIds.has(song.id)) &&
      (!filters.genre || hasGenre(song.genre, filters.genre, context.genreIndex)) &&
      (filters.decade === undefined || parrotDecade(song.year) === filters.decade) &&
      (!filters.lyrics || !!song.hasLyrics) &&
      (!filters.lossless || !!song.lossless) &&
      ranges.every(([field, range]) => inRange(song, field, range))
  );
  // A column order the Sort panel has a name for runs as that named sort (same ties).
  const sort = order ? namedParrotSongSort(order) : prefs.sort;
  if (!sort) {
    const compare = byOrder(order!);
    return kept.sort((a, b) => compare(a, b) || byText(a.title, b.title) || byText(a.artistName, b.artistName));
  }
  return kept.sort((a, b) => {
    switch (sort) {
      case "artist":
        return byText(a.artistName, b.artistName) || byText(a.albumTitle, b.albumTitle) || byText(a.title, b.title);
      case "album":
        return byText(a.albumTitle, b.albumTitle) || byText(a.title, b.title);
      case "year":
        return byNewest(a.year, b.year) || byText(a.artistName, b.artistName) || byText(a.title, b.title);
      case "duration":
        return byNewest(a.durationMs, b.durationMs) || byText(a.title, b.title);
      default:
        return byText(a.title, b.title) || byText(a.artistName, b.artistName);
    }
  });
};

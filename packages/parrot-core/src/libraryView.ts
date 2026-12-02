/**
 * The Library page's sorts and filters for each of its tabs, Albums, Artists and Songs (PAR-LIB-06), one model for
 * every browser-engine Parrot surface (desktop renderer, web player) so the same picks give the same lists everywhere.
 * Everything here reads what the library already stores (year, genre, the original file's format, stored lyrics, the
 * Liked songs playlist) or what this device remembers (the listening history, PAR-HOME-02); nothing is fetched.
 */
import { formatClock } from "@space/shared/format";
import { allAtOnce, mapSlices, runInSlices, SLICE, SLICE_MS, sortSlices, TextShards, type SliceStats, type Slices } from "@space/shared/slices";
import type { ListeningHistory } from "./history";
import { parrotGenreHas, parrotGenreId, tidyParrotGenres, type ParrotGenreIndex } from "./genres";
import type { ParrotShellKey } from "./shellStrings";
import { parrotDayOf, parrotDayText, type ParrotSongFieldDef, type ParrotSongFieldStored, type ParrotUserFieldKind } from "./songFields";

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
 * The Songs list's fields (PAR-LIB-08): what a column shows, what a click on its name sorts by and, for a number or a
 * date, what the Filter panel narrows to a range. Text fields sort A–Z; year, length, BPM and number fields sort
 * lowest first and filter by a from–to range. The user's own fields (PAR-FIELD-01) join them as `f:<field id>`: a
 * number or a date filters by range, a choice by the picks, yes/no by its on / off box; a free note only shows and sorts.
 */
export type ParrotSongFieldKind = "text" | "year" | "duration" | "number" | "date" | "choice" | "yesno" | "note";
export const PARROT_SONG_FIELDS = {
  title: { kind: "text" },
  artist: { kind: "text" },
  album: { kind: "text" },
  year: { kind: "year" },
  duration: { kind: "duration" },
  /** PAR-FIELD-02: the song's tempo, from its tags, measured on the device or the user's own. */
  bpm: { kind: "number" },
} as const satisfies Record<string, { kind: ParrotSongFieldKind }>;
export type ParrotBuiltinSongFieldId = keyof typeof PARROT_SONG_FIELDS;
/** One of the user's fields, by its id (PAR-FIELD-01). */
export type ParrotUserSongFieldId = `f:${string}`;
export type ParrotSongFieldId = ParrotBuiltinSongFieldId | ParrotUserSongFieldId;
export const PARROT_SONG_FIELD_IDS = Object.keys(PARROT_SONG_FIELDS) as ParrotBuiltinSongFieldId[];

/** The Songs list's field for one of the user's fields. */
export const parrotUserSongFieldId = (fieldId: string): ParrotUserSongFieldId => `f:${fieldId}`;
export const isParrotUserSongField = (field: string): field is ParrotUserSongFieldId => field.startsWith("f:") && field.length > 2;
const isBuiltinField = (field: string): field is ParrotBuiltinSongFieldId => (PARROT_SONG_FIELD_IDS as readonly string[]).includes(field);
const isSongFieldId = (field: unknown): field is ParrotSongFieldId => typeof field === "string" && (isBuiltinField(field) || isParrotUserSongField(field));

/** The user's field behind `field`, when it is one and he still has it. */
export const parrotSongFieldDef = (field: ParrotSongFieldId, defs: readonly ParrotSongFieldDef[]): ParrotSongFieldDef | undefined =>
  isParrotUserSongField(field) ? defs.find((def) => def.id === field.slice(2)) : undefined;

const USER_KINDS: Record<ParrotUserFieldKind, ParrotSongFieldKind> = { number: "number", date: "date", choice: "choice", yesno: "yesno", note: "note" };

/** How a field shows, sorts and filters; a user's field he no longer has reads as text. */
export const parrotSongFieldKind = (field: ParrotSongFieldId, defs: readonly ParrotSongFieldDef[] = []): ParrotSongFieldKind => {
  if (isBuiltinField(field)) return PARROT_SONG_FIELDS[field].kind;
  const def = parrotSongFieldDef(field, defs);
  return def ? USER_KINDS[def.kind] : "text";
};

/** Whether the Filter panel narrows a field of this kind to a from–to range: every number and date. */
const isRangeKind = (kind: ParrotSongFieldKind) => kind === "year" || kind === "duration" || kind === "number" || kind === "date";

/** The fields the Filter panel narrows to a from–to range: year, length and BPM, then the user's numbers and dates. */
export const parrotSongRangeFields = (defs: readonly ParrotSongFieldDef[] = []): ParrotSongFieldId[] => [
  ...PARROT_SONG_FIELD_IDS.filter((field) => isRangeKind(PARROT_SONG_FIELDS[field].kind)),
  ...defs.filter((def) => def.kind === "number" || def.kind === "date").map((def) => parrotUserSongFieldId(def.id)),
];

/** A column the user can show or hide: every field but the title, which always shows. */
export type ParrotSongColumn = Exclude<ParrotSongFieldId, "title">;

/**
 * The Songs list's columns the user can show or hide, in the order they stand after the title: artist, album, year,
 * length and BPM, then the user's fields in the order he made them.
 */
export const parrotSongColumns = (defs: readonly ParrotSongFieldDef[] = []): ParrotSongColumn[] => [
  ...PARROT_SONG_FIELD_IDS.filter((field): field is Exclude<ParrotBuiltinSongFieldId, "title"> => field !== "title"),
  ...defs.map((def) => parrotUserSongFieldId(def.id)),
];
/** The columns shown until the user picks: artist, album and length. */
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
  /** Songs: number and date fields narrowed to a range (PAR-LIB-08); a song with no value for a ranged field is left out. */
  ranges?: Partial<Record<ParrotSongFieldId, ParrotSongRange>>;
  /** Songs: a choice field narrowed to the user's picks (PAR-FIELD-01); a song with any of them stays. */
  picks?: Partial<Record<ParrotUserSongFieldId, string[]>>;
  /** Songs: yes/no fields turned on (PAR-FIELD-01); only the songs marked yes stay. */
  yes?: Partial<Record<ParrotUserSongFieldId, true>>;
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
    const picks = parsePicks(raw.picks);
    if (picks) filters.picks = picks;
    const yes = parseYes(raw.yes);
    if (yes) filters.yes = yes;
  }
  return filters;
};

const finite = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);

/** Only number and date fields, only ends that are numbers; a range with neither end is no range. */
const parseRanges = (value: unknown): ParrotLibraryFilters["ranges"] => {
  if (!value || typeof value !== "object") return undefined;
  const ranges: NonNullable<ParrotLibraryFilters["ranges"]> = {};
  for (const [field, one] of Object.entries(value)) {
    if (!isSongFieldId(field) || (isBuiltinField(field) && !isRangeKind(PARROT_SONG_FIELDS[field].kind))) continue;
    if (!one || typeof one !== "object") continue;
    const ends: Record<string, unknown> = { ...one };
    const range = parrotSongRange(finite(ends.min), finite(ends.max));
    if (range) ranges[field] = range;
  }
  return Object.keys(ranges).length > 0 ? ranges : undefined;
};

const parsePicks = (value: unknown): ParrotLibraryFilters["picks"] => {
  if (!value || typeof value !== "object") return undefined;
  const picks: NonNullable<ParrotLibraryFilters["picks"]> = {};
  for (const [field, list] of Object.entries(value)) {
    if (!isParrotUserSongField(field) || !Array.isArray(list)) continue;
    const kept = list.filter((pick): pick is string => typeof pick === "string" && pick.trim().length > 0);
    if (kept.length) picks[field] = kept;
  }
  return Object.keys(picks).length > 0 ? picks : undefined;
};

const parseYes = (value: unknown): ParrotLibraryFilters["yes"] => {
  if (!value || typeof value !== "object") return undefined;
  const yes: NonNullable<ParrotLibraryFilters["yes"]> = {};
  for (const [field, on] of Object.entries(value)) if (isParrotUserSongField(field) && on === true) yes[field] = true;
  return Object.keys(yes).length > 0 ? yes : undefined;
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
  return isSongFieldId(raw.field) && (raw.dir === "asc" || raw.dir === "desc") ? { field: raw.field, dir: raw.dir } : undefined;
};

/**
 * The columns kept, each once, the built-in ones in their list order, then the user's; anything unknown dropped. Not
 * a list: the default columns.
 */
const parseColumns = (value: unknown): ParrotSongColumn[] | undefined =>
  Array.isArray(value)
    ? [
        ...parrotSongColumns().filter((column) => value.includes(column)),
        ...new Set(value.filter((column): column is ParrotUserSongFieldId => typeof column === "string" && isParrotUserSongField(column))),
      ]
    : undefined;

/** A stored list of columns read leniently (each once, in list order, anything unknown dropped); not a list: undefined. */
export const parseParrotSongColumns = parseColumns;

/**
 * The Songs picks with what names a field the user no longer has taken out (a field deleted on another device): its
 * column, its order (back to the named sort), its filters.
 */
export const knownParrotSongPrefs = (prefs: ParrotLibraryTabPrefs<"songs">, defs: readonly ParrotSongFieldDef[]): ParrotLibraryTabPrefs<"songs"> => {
  const known = (field: string) => !isParrotUserSongField(field) || defs.some((def) => `f:${def.id}` === field);
  const keep = <V>(record: Partial<Record<string, V>> | undefined) => {
    if (!record) return undefined;
    const kept = Object.fromEntries(Object.entries(record).filter(([field]) => known(field)));
    return Object.keys(kept).length ? kept : undefined;
  };
  const { order, columns, filters, ...rest } = prefs;
  const { ranges, picks, yes, ...others } = filters;
  const nextRanges = keep(ranges);
  // A pick of a choice the field no longer offers (removed or renamed) is dropped; none left drops the field's filter.
  const nextPicks = keep(
    picks &&
      Object.fromEntries(
        Object.entries(picks).flatMap(([field, list]) => {
          const def = defs.find((each) => `f:${each.id}` === field);
          const kept = def ? (list ?? []).filter((choice) => def.choices.includes(choice)) : (list ?? []);
          return kept.length ? [[field, kept]] : [];
        })
      )
  );
  const nextYes = keep(yes);
  return {
    ...rest,
    ...(order && known(order.field) && { order }),
    ...(columns && { columns: columns.filter(known) }),
    filters: { ...others, ...(nextRanges && { ranges: nextRanges }), ...(nextPicks && { picks: nextPicks }), ...(nextYes && { yes: nextYes }) },
  };
};

/** JSON with every object's keys in order: two picks that differ only in key order read the same. */
const stableJson = (value: unknown): string =>
  JSON.stringify(value, (_key, inner: unknown) =>
    inner && typeof inner === "object" && !Array.isArray(inner) ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : inner
  );

/**
 * The remembered picks with the Songs ones naming a field the user no longer has taken out (PAR-LIB-06), or null when
 * nothing had to go, so a caller stores the result only when it changed. Call it only once the fields are read: with
 * the fields still unknown, every pick on a field of the user's own would be dropped.
 */
export const withKnownParrotSongPrefs = (prefs: ParrotLibraryPrefs, defs: readonly ParrotSongFieldDef[]): ParrotLibraryPrefs | null => {
  const songs = knownParrotSongPrefs(prefs.songs, defs);
  return stableJson(songs) === stableJson(prefs.songs) ? null : { ...prefs, songs };
};

/**
 * PAR-FIELD-01: filters after the user deleted fields or renamed or removed a choice field's options (`choices` maps
 * an option as it was to its new name, null when removed). A deleted field's range, picks and "only yes" go; a pick
 * follows its option's new name; a choice field left with no pick loses its filter. Other filters stay as they are.
 */
export const parrotFiltersAfterFieldChanges = (
  filters: ParrotLibraryFilters,
  change: { deleted?: readonly string[]; choices?: Readonly<Record<string, Readonly<Record<string, string | null>>>> }
): ParrotLibraryFilters => {
  const gone = new Set((change.deleted ?? []).map((id) => `f:${id}`));
  const { ranges, picks, yes, ...others } = filters;
  const without = <V>(record: Partial<Record<string, V>> | undefined) => {
    const kept = Object.entries(record ?? {}).filter(([field]) => !gone.has(field));
    return kept.length ? Object.fromEntries(kept) : undefined;
  };
  const nextPicks = without(
    picks &&
      Object.fromEntries(
        Object.entries(picks).flatMap(([field, list]) => {
          const map = change.choices?.[field.slice(2)];
          const next = map ? [...new Set((list ?? []).flatMap((choice) => (Object.hasOwn(map, choice) ? (map[choice] === null ? [] : [map[choice] as string]) : [choice])))] : (list ?? []);
          return next.length ? [[field, next]] : [];
        })
      )
  );
  const nextRanges = without(ranges);
  const nextYes = without(yes);
  return { ...others, ...(nextRanges && { ranges: nextRanges }), ...(nextPicks && { picks: nextPicks }), ...(nextYes && { yes: nextYes }) };
};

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

/** How many filters are on; each ranged field, each picked choice field and each yes/no field counts as one. */
export const countParrotLibraryFilters = (filters: ParrotLibraryFilters): number =>
  (filters.genre ? 1 : 0) +
  (filters.decade !== undefined ? 1 : 0) +
  (filters.liked ? 1 : 0) +
  (filters.lyrics ? 1 : 0) +
  (filters.lossless ? 1 : 0) +
  Object.values(filters.ranges ?? {}).filter(Boolean).length +
  Object.values(filters.picks ?? {}).filter((picks) => picks && picks.length > 0).length +
  Object.values(filters.yes ?? {}).filter(Boolean).length;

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
  /** PAR-FIELD-02: the song's tempo; none until it is measured, or when no beat was found. */
  bpm?: number | null;
  /** PAR-FIELD-01: the song's values for the user's fields, by field id (`ParrotSongExtras`). */
  fields?: Readonly<Record<string, ParrotSongFieldStored>>;
  /** PAR-PL-07: when the song came into the library (its first file's import, else its album's), epoch ms. */
  addedAt?: number | null;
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
  /** The user's own fields (PAR-FIELD-01): a filter on a field he no longer has is not applied. */
  songFields?: readonly ParrotSongFieldDef[];
};

/** A stored genre text split into its genres, tidied as PAR-GENRE-01 says ("Rock/Pop" is Rock and Pop once the list knows both). */
export const parrotGenres = (genre: string | null | undefined, index?: ParrotGenreIndex | null): string[] => tidyParrotGenres(genre, index);

const hasGenre = (genre: string | null | undefined, wanted: string, index?: ParrotGenreIndex | null) => parrotGenreHas(genre, wanted.trim(), index);

export const parrotDecade = (year: number | null | undefined): number | null => (year && year > 0 ? Math.floor(year / 10) * 10 : null);

/**
 * Text as the lists sort it: without case or accents, numbers inside by size ("Track 2" before "Track 10"). One
 * collator made once, the same order as `localeCompare` with these options, which builds one on every call: on a
 * 100,000-song list that was most of a sort's time (PAR-PERF-01).
 */
const byText = new Intl.Collator(undefined, { sensitivity: "base", numeric: true }).compare;
/** Two texts the same without case or accents: a choice field's picks. */
const sameText = new Intl.Collator(undefined, { sensitivity: "base" }).compare;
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

/**
 * The Songs tab's filter choices, worked out once per song list (and genre list) and kept while that list lives: the
 * Songs tab opening again, the Filter panel and a playlist's filters then reuse them instead of reading 100,000 songs
 * again (PAR-PERF-01). Each answer is handed out as a copy, so a caller changing it changes no other's.
 */
const SONG_GENRE_OPTIONS = new WeakMap<readonly ParrotLibrarySongFacts[], { genreIndex: ParrotGenreIndex | null | undefined; genres: string[] }>();
const SONG_DECADE_OPTIONS = new WeakMap<readonly ParrotLibrarySongFacts[], number[]>();
const SONG_FIELD_BOUNDS = new WeakMap<readonly ParrotLibrarySongFacts[], Map<ParrotSongFieldId, { min: number; max: number } | null>>();

const genreOptionsOf = (tags: Iterable<string | null | undefined>, genreIndex: ParrotGenreIndex | null | undefined): string[] => {
  const found = new Map<string, string>();
  // Each genre text once (in the order first met, so the first spelling is still kept): a big library repeats a few.
  for (const tag of new Set(tags)) for (const genre of parrotGenres(tag, genreIndex)) if (!found.has(parrotGenreId(genre, genreIndex))) found.set(parrotGenreId(genre, genreIndex), genre);
  return [...found.values()].sort(byText);
};

/** The genres a tab's Genre filter offers: every genre its rows carry, once each (first spelling kept), A to Z. */
export const parrotLibraryGenreOptions = (tab: ParrotLibraryTab, context: Pick<ParrotLibraryContext, "albums" | "songs" | "genreIndex">): string[] => {
  if (tab !== "songs")
    return genreOptionsOf([...context.albums.map((album) => album.genre), ...(tab === "artists" ? context.songs.map((song) => song.genre) : [])], context.genreIndex);
  const kept = SONG_GENRE_OPTIONS.get(context.songs);
  if (kept && kept.genreIndex === context.genreIndex) return [...kept.genres];
  const genres = genreOptionsOf(context.songs.map((song) => song.genre), context.genreIndex);
  SONG_GENRE_OPTIONS.set(context.songs, { genreIndex: context.genreIndex, genres });
  return [...genres];
};

const decadeOptionsOf = (years: readonly (number | null | undefined)[]): number[] =>
  [...new Set(years.map(parrotDecade).filter((decade): decade is number => decade !== null))].sort((a, b) => b - a);

/** The decades a tab's Decade filter offers, newest first. */
export const parrotLibraryDecadeOptions = (tab: ParrotLibraryTab, context: Pick<ParrotLibraryContext, "albums" | "songs">): number[] => {
  if (tab !== "songs") return decadeOptionsOf(context.albums.map((album) => album.year));
  let decades = SONG_DECADE_OPTIONS.get(context.songs);
  if (!decades) SONG_DECADE_OPTIONS.set(context.songs, (decades = decadeOptionsOf(context.songs.map((song) => song.year))));
  return [...decades];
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
 * (the list's "3:07" is 187), the tempo in whole beats; for the user's fields the number, the day (days since
 * 1970-01-01), 1 for yes and 0 for no, the picks as one text, the note. `null`: the song has none.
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
    case "bpm":
      return song.bpm != null && Number.isFinite(song.bpm) && song.bpm > 0 ? Math.round(song.bpm) : null;
    default: {
      const value = song.fields?.[field.slice(2)];
      if (value === undefined) return null;
      if (typeof value === "boolean") return value ? 1 : 0;
      if (Array.isArray(value)) return value.length ? value.join(", ") : null;
      return value as string | number;
    }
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

/** Each built-in field's name in the shell's words (`library.*`), for headings and the Sort panel's extra line. */
export const PARROT_SONG_FIELD_LABEL_KEYS = {
  title: "library.sortTitle",
  artist: "library.sortArtist",
  album: "library.sortAlbum",
  year: "library.sortYear",
  duration: "library.length",
  bpm: "library.bpm",
} as const satisfies Record<ParrotBuiltinSongFieldId, ParrotShellKey>;

/** A field's name: a built-in one in the shell's words (`name` looks the key up), the user's own as he named it. */
export const parrotSongFieldName = (field: ParrotSongFieldId, defs: readonly ParrotSongFieldDef[], name: (key: ParrotShellKey) => string): string =>
  isBuiltinField(field) ? name(PARROT_SONG_FIELD_LABEL_KEYS[field]) : (parrotSongFieldDef(field, defs)?.name ?? "");

const ORDER_LABEL_KEYS = {
  text: { asc: "library.sortAz", desc: "library.sortZa" },
  year: { asc: "library.sortOldest", desc: "library.sortNewest" },
  duration: { asc: "library.sortShortest", desc: "library.sortDuration" },
  number: { asc: "library.sortLowest", desc: "library.sortHighest" },
  date: { asc: "library.sortOldest", desc: "library.sortNewest" },
  choice: { asc: "library.sortAz", desc: "library.sortZa" },
  note: { asc: "library.sortAz", desc: "library.sortZa" },
  yesno: { asc: "library.sortNoFirst", desc: "library.sortYesFirst" },
} as const satisfies Record<ParrotSongFieldKind, Record<ParrotSongOrder["dir"], ParrotShellKey>>;

/**
 * An order's words in the shell's strings: the key takes the field's name (`parrotSongFieldName`) as `{sort}`, so the
 * Sort panel's extra line reads "Title (Z–A)", "Release year (oldest first)" or "BPM (highest first)".
 */
export const parrotSongOrderLabelKey = (order: ParrotSongOrder, defs: readonly ParrotSongFieldDef[] = []): ParrotShellKey =>
  ORDER_LABEL_KEYS[parrotSongFieldKind(order.field, defs)][order.dir];

/**
 * The lowest and highest value the library's songs carry for a field, the range filter's hints; null when none has one.
 * Kept per song list like the genre and decade choices (PAR-PERF-01).
 */
export const parrotSongFieldBounds = (songs: readonly ParrotLibrarySongFacts[], field: ParrotSongFieldId): { min: number; max: number } | null => {
  let byField = SONG_FIELD_BOUNDS.get(songs);
  if (!byField) SONG_FIELD_BOUNDS.set(songs, (byField = new Map()));
  const kept = byField.get(field);
  if (kept !== undefined) return kept && { ...kept };
  let min = 0;
  let max = 0;
  let any = false;
  for (const song of songs) {
    const value = parrotSongFieldValue(song, field);
    if (typeof value !== "number") continue;
    if (any) {
      min = Math.min(min, value);
      max = Math.max(max, value);
    } else {
      min = max = value;
      any = true;
    }
  }
  const bounds = any ? { min, max } : null;
  byField.set(field, bounds);
  return bounds && { ...bounds };
};

/** A range field's value as the range filter writes it: a length as "3:07", a date as "2026-03-12", anything else as the number. */
export const formatParrotSongFieldValue = (field: ParrotSongFieldId, value: number, defs: readonly ParrotSongFieldDef[] = []): string => {
  const kind = parrotSongFieldKind(field, defs);
  return kind === "duration" ? formatClock(value) : kind === "date" ? parrotDayText(value) : String(value);
};

/**
 * What the user typed in a range filter's box: `undefined` for an empty box (that end open), `null` for something
 * that is not a value of the field. A length is "3:07", "1:02:30" or whole minutes ("4" is 4:00); a year a whole
 * number; a date "2026-03-12"; a number field any number ("120", "120.5" or "120,5").
 */
export const parseParrotSongFieldValue = (field: ParrotSongFieldId, text: string, defs: readonly ParrotSongFieldDef[] = []): number | null | undefined => {
  const typed = text.trim();
  if (!typed) return undefined;
  const kind = parrotSongFieldKind(field, defs);
  if (kind === "duration") {
    const clock = /^(\d+)(?::([0-5]?\d))?(?::([0-5]\d))?$/.exec(typed);
    if (!clock) return null;
    const [, first, second, third] = clock;
    if (third !== undefined) return Number(first) * 3600 + Number(second) * 60 + Number(third);
    return second !== undefined ? Number(first) * 60 + Number(second) : Number(first) * 60;
  }
  if (kind === "date") return parrotDayOf(typed);
  if (!isRangeKind(kind)) return null;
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

/** Two songs compared by a column order (PAR-LIB-08): missing values last both ways; 0 for a tie, which the caller breaks. */
export const compareParrotSongs = byOrder;

const inRange = (song: ParrotLibrarySongFacts, field: ParrotSongFieldId, range: ParrotSongRange | undefined): boolean => {
  if (!range) return true;
  const value = parrotSongFieldValue(song, field);
  return typeof value === "number" && (range.min === undefined || value >= range.min) && (range.max === undefined || value <= range.max);
};

/**
 * Each text's place in the list's text order (`byText`; texts the same without case or accents share one), worked out
 * once per song list and kept while that list lives: a sort then compares whole numbers, and a new filter on the same
 * library sorts without comparing any text again (PAR-PERF-01). "names" ranks every title, artist and album; a user's
 * field ranks its values as text.
 */
const TEXT_RANKS = new WeakMap<readonly ParrotLibrarySongFacts[], Map<string, TextShards<number>>>();

function* textRanks(songs: readonly ParrotLibrarySongFacts[], source: "names" | ParrotUserSongFieldId, fresh: boolean): Slices<TextShards<number>> {
  let bySource = TEXT_RANKS.get(songs);
  if (!bySource) TEXT_RANKS.set(songs, (bySource = new Map()));
  const kept = fresh ? undefined : bySource.get(source);
  if (kept) return kept;
  const seen = new TextShards<true>();
  const texts: string[] = [];
  const add = (text: string) => {
    if (seen.has(text)) return;
    seen.set(text, true);
    texts.push(text);
  };
  for (let at = 0; at < songs.length; at++) {
    const song = songs[at]!;
    if (source === "names") {
      add(song.title);
      add(song.artistName);
      add(song.albumTitle);
    } else {
      const value = parrotSongFieldValue(song, source);
      if (value !== null) add(String(value));
    }
    if (at % SLICE === SLICE - 1) yield;
  }
  const sorted = yield* sortSlices(texts, byText);
  const ranks = new TextShards<number>();
  let rank = 0;
  for (let at = 0; at < sorted.length; at++) {
    if (at > 0 && byText(sorted[at - 1]!, sorted[at]!) !== 0) rank++;
    ranks.set(sorted[at]!, rank);
    if (at % SLICE === SLICE - 1) yield;
  }
  bySource.set(source, ranks);
  return ranks;
}

/** The ranks of `texts` (a null: -1, never read); a text the kept ranks lack (a song edited in place) ranks them again. */
function* rankedTexts(songs: readonly ParrotLibrarySongFacts[], source: "names" | ParrotUserSongFieldId, texts: readonly (string | null)[]): Slices<Int32Array> {
  const out = new Int32Array(texts.length);
  let ranks = yield* textRanks(songs, source, false);
  for (let at = 0; at < texts.length; at++) {
    const text = texts[at]!;
    if (text === null) {
      out[at] = -1;
      continue;
    }
    let rank = ranks.get(text);
    if (rank === undefined) {
      ranks = yield* textRanks(songs, source, true);
      rank = ranks.get(text) ?? 0;
      // Earlier ranks came from the old ones: redo them from the new.
      for (let back = 0; back < at; back++) if (texts[back] !== null) out[back] = ranks.get(texts[back]!) ?? 0;
    }
    out[at] = rank;
    if (at % SLICE === SLICE - 1) yield;
  }
  return out;
}

/** Two kept songs compared by their places in the kept list; 0 for a tie, which the next key breaks. */
type SongKey = (left: number, right: number) => number;

/** `byNewest` on values read once. */
function* newestKey<S>(kept: readonly S[], value: (song: S) => number | null | undefined): Slices<SongKey> {
  const keys = new Float64Array(kept.length);
  for (let at = 0; at < kept.length; at++) {
    keys[at] = value(kept[at]!) ?? -Infinity;
    if (at % SLICE === SLICE - 1) yield;
  }
  return (left, right) => keys[right]! - keys[left]! || 0;
}

/** `byOrder` on values read once and text ranked once: the same signs, so the same order. */
function* orderKey(songs: readonly ParrotLibrarySongFacts[], kept: readonly ParrotLibrarySongFacts[], { field, dir }: ParrotSongOrder): Slices<SongKey> {
  const values = new Array<ReturnType<typeof parrotSongFieldValue>>(kept.length);
  const numbers = new Float64Array(kept.length);
  const isNumber = new Uint8Array(kept.length);
  let hasText = false;
  for (let at = 0; at < kept.length; at++) {
    const value = parrotSongFieldValue(kept[at]!, field);
    values[at] = value;
    if (typeof value === "number") {
      numbers[at] = value;
      isNumber[at] = 1;
    } else if (value !== null) hasText = true;
    if (at % SLICE === SLICE - 1) yield;
  }
  let ranks: Int32Array | null = null;
  if (hasText) {
    const texts = new Array<string | null>(kept.length);
    for (let at = 0; at < kept.length; at++) {
      const value = values[at];
      texts[at] = value === null ? null : String(value);
      if (at % SLICE === SLICE - 1) yield;
    }
    ranks = yield* rankedTexts(songs, isParrotUserSongField(field) ? field : "names", texts);
  }
  const asc = dir === "asc";
  return (left, right) => {
    const leftMissing = values[left] === null;
    const rightMissing = values[right] === null;
    if (leftMissing || rightMissing) return leftMissing === rightMissing ? 0 : leftMissing ? 1 : -1;
    const compared = isNumber[left] && isNumber[right] ? numbers[left]! - numbers[right]! : ranks![left]! - ranks![right]!;
    return asc ? compared : -compared;
  };
}

/** `kept` in the order of `keys`, each breaking the ties of the one before; a full tie keeps the given order. */
function* sortedBy<S>(kept: readonly S[], keys: readonly SongKey[]): Slices<S[]> {
  const at = new Array<number>(kept.length);
  for (let one = 0; one < kept.length; one++) {
    at[one] = one;
    if (one % SLICE === SLICE - 1) yield;
  }
  const places = yield* sortSlices(
    at,
    (left, right) => {
      for (const key of keys) {
        const compared = key(left, right);
        if (compared) return compared;
      }
      return 0;
    }
  );
  return yield* mapSlices(places, (at) => kept[at]!);
}

/** The ranks of one name of each kept song: its title, artist or album. */
function* nameKey<S extends ParrotLibrarySongFacts>(songs: readonly S[], kept: readonly S[], name: (song: S) => string): Slices<SongKey> {
  const ranks = yield* rankedTexts(songs, "names", yield* mapSlices(kept, name));
  return (left, right) => ranks[left]! - ranks[right]!;
}

/** A choice field's picks keep a song carrying any of them, compared without case or accents; each value compared once per filtering. */
const hasPick = (song: ParrotLibrarySongFacts, field: ParrotUserSongFieldId, picks: readonly string[] | undefined, seen: Map<string, boolean>): boolean => {
  if (!picks?.length) return true;
  const value = song.fields?.[field.slice(2)];
  return (
    Array.isArray(value) &&
    value.some((one: string) => {
      let same = seen.get(one);
      if (same === undefined) seen.set(one, (same = picks.some((pick) => sameText(one, pick) === 0)));
      return same;
    })
  );
};

/** What matching songs against filters reads besides the songs: the liked songs, the genre list and the user's fields. */
export type ParrotSongMatchContext = Pick<ParrotLibraryContext, "likedSongIds" | "genreIndex" | "songFields">;

/**
 * The songs `filters` keep, in their given order: the Songs tab's filters (PAR-LIB-06, PAR-LIB-08, PAR-FIELD-01) and
 * a playlist that keeps itself up to date (PAR-PL-07) match songs the same way.
 */
export const parrotSongsMatching = <S extends ParrotLibrarySongFacts>(songs: readonly S[], filters: ParrotLibraryFilters, context: ParrotSongMatchContext): S[] =>
  allAtOnce(matchingSlices(songs, filters, context));

function* matchingSlices<S extends ParrotLibrarySongFacts>(songs: readonly S[], filters: ParrotLibraryFilters, context: ParrotSongMatchContext): Slices<S[]> {
  // A filter on a field the user no longer has (deleted on another device) is not applied.
  const known = (field: string) => !isParrotUserSongField(field) || (context.songFields ?? []).some((def) => `f:${def.id}` === field);
  const ranges = (Object.entries(filters.ranges ?? {}) as Array<[ParrotSongFieldId, ParrotSongRange | undefined]>).filter(([field]) => known(field));
  const picks = (Object.entries(filters.picks ?? {}) as Array<[ParrotUserSongFieldId, string[] | undefined]>)
    .filter(([field]) => known(field))
    .map(([field, list]) => [field, list, new Map<string, boolean>()] as const);
  const yes = (Object.keys(filters.yes ?? {}) as ParrotUserSongFieldId[]).filter((field) => known(field) && filters.yes?.[field]);
  // Each genre text is tidied and matched once: a big library repeats a few.
  const genres = new Map<string | null | undefined, boolean>();
  const keepsGenre = (genre: string | null | undefined) => {
    let keeps = genres.get(genre);
    if (keeps === undefined) genres.set(genre, (keeps = hasGenre(genre, filters.genre!, context.genreIndex)));
    return keeps;
  };
  const keeps = (song: S) =>
    (!filters.liked || context.likedSongIds.has(song.id)) &&
    (!filters.genre || keepsGenre(song.genre)) &&
    (filters.decade === undefined || parrotDecade(song.year) === filters.decade) &&
    (!filters.lyrics || !!song.hasLyrics) &&
    (!filters.lossless || !!song.lossless) &&
    ranges.every(([field, range]) => inRange(song, field, range)) &&
    picks.every(([field, list, seen]) => hasPick(song, field, list, seen)) &&
    yes.every((field) => song.fields?.[field.slice(2)] === true);
  const kept: S[] = [];
  for (let at = 0; at < songs.length; at++) {
    if (keeps(songs[at]!)) kept.push(songs[at]!);
    if (at % SLICE === SLICE - 1) yield;
  }
  return kept;
}

/**
 * The Songs tab's list: `filters` applied (a number field's range keeps its ends), then the column order a click on a
 * column's name picked (PAR-LIB-08), else `sort`. The whole library is filtered and sorted, whatever is on screen.
 */
export const shownParrotSongs = <S extends ParrotLibrarySongFacts>(songs: readonly S[], prefs: ParrotLibraryTabPrefs<"songs">, context: ParrotSongMatchContext): S[] =>
  allAtOnce(shownSlices(songs, prefs, context));

function* shownSlices<S extends ParrotLibrarySongFacts>(songs: readonly S[], prefs: ParrotLibraryTabPrefs<"songs">, context: ParrotSongMatchContext): Slices<S[]> {
  const { filters, order } = prefs;
  const kept = yield* matchingSlices(songs, filters, context);
  // A column order the Sort panel has a name for runs as that named sort (same ties).
  const sort = order ? namedParrotSongSort(order) : prefs.sort;
  const title = () => nameKey(songs, kept, (song) => song.title);
  const artist = () => nameKey(songs, kept, (song) => song.artistName);
  const album = () => nameKey(songs, kept, (song) => song.albumTitle);
  if (!sort) return yield* sortedBy(kept, [yield* orderKey(songs, kept, order!), yield* title(), yield* artist()]);
  switch (sort) {
    case "artist":
      return yield* sortedBy(kept, [yield* artist(), yield* album(), yield* title()]);
    case "album":
      return yield* sortedBy(kept, [yield* album(), yield* title()]);
    case "year":
      return yield* sortedBy(kept, [yield* newestKey(kept, (song) => song.year), yield* artist(), yield* title()]);
    case "duration":
      return yield* sortedBy(kept, [yield* newestKey(kept, (song) => song.durationMs), yield* title()]);
    default:
      return yield* sortedBy(kept, [yield* title(), yield* artist()]);
  }
}

/**
 * `shownParrotSongs` worked out in slices of at most about `sliceMs` on the screen's thread, pausing between them so
 * a tap or a key is answered at once, then handed to `done`: the very same list, over the WHOLE library, never a part
 * of it (PAR-PERF-01). Returns a stop: the work is dropped and `done` is never called (a newer sort or filter came).
 */
export const shownParrotSongsInSlices = <S extends ParrotLibrarySongFacts>(
  songs: readonly S[],
  prefs: ParrotLibraryTabPrefs<"songs">,
  context: ParrotSongMatchContext,
  done: (shown: S[], stats: SliceStats) => void,
  sliceMs: number = SLICE_MS
): (() => void) => runInSlices(shownSlices(songs, prefs, context), done, sliceMs);

/** How the user sorted a playlist that keeps itself up to date (the Songs list's sorts); none, newest added first. */
export type ParrotSmartPlaylistSort = Pick<ParrotLibraryTabPrefs<"songs">, "sort" | "order">;

/**
 * PAR-PL-07: the songs of a playlist that keeps itself up to date, worked out from its filters on every read: every
 * song they keep, the most recently added to the library first (title, then artist, among songs added together),
 * unless the user sorts the list.
 */
export const parrotSmartPlaylistSongs = <S extends ParrotLibrarySongFacts>(
  songs: readonly S[],
  filters: ParrotLibraryFilters,
  context: ParrotSongMatchContext,
  sorted?: ParrotSmartPlaylistSort | null
): S[] => {
  if (sorted) return shownParrotSongs(songs, { ...sorted, filters }, context);
  return allAtOnce(
    (function* () {
      const kept = yield* matchingSlices(songs, filters, context);
      return yield* sortedBy(kept, [yield* newestKey(kept, (song) => song.addedAt), yield* nameKey(songs, kept, (song) => song.title), yield* nameKey(songs, kept, (song) => song.artistName)]);
    })()
  );
};

/** The column showing an arrow on a playlist that keeps itself up to date (PAR-PL-07); none while newest added runs first. */
export const parrotSmartPlaylistSortArrow = (sorted: ParrotSmartPlaylistSort | null): ParrotSongOrder | null => {
  if (!sorted) return null;
  return sorted.order ?? SONG_SORT_ORDERS[sorted.sort];
};

/**
 * A click on a column's name on a playlist that keeps itself up to date (PAR-PL-07): like the Songs list (ascending,
 * then descending), except that the third click goes back to its own default order, newest added first.
 */
export const nextParrotSmartPlaylistSort = (sorted: ParrotSmartPlaylistSort | null, field: ParrotSongFieldId): ParrotSmartPlaylistSort | null => {
  const arrow = parrotSmartPlaylistSortArrow(sorted);
  if (arrow?.field !== field) return { sort: PARROT_LIBRARY_SORTS.songs[0], order: { field, dir: "asc" } };
  if (arrow.dir === "asc") return { sort: PARROT_LIBRARY_SORTS.songs[0], order: { field, dir: "desc" } };
  return null;
};

/** The Songs filters stored with a playlist that keeps itself up to date (PAR-PL-07), read leniently like the saved prefs. */
export const parseParrotSongFilters = (value: unknown): ParrotLibraryFilters => parseFilters("songs", value);

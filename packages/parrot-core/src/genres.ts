// Genres (PAR-GENRE-01, PAR-LIB-07), the logic every Parrot surface shares: tidying the genre text a file or the
// library holds against the catalog's genre list, and the family → subgenre tree the Genres tab browses.
//
// An album and a song keep up to three genres as one text joined by "; " in their existing `genre` column, so a
// library written by an older app (one genre per text, ";" already read as a separator) reads the same. The text is
// tidied again on every read, so old raw tags group like new ones.
import type { MusicGenre, MusicGenres } from "@space/shared/api";
import { allAtOnce, SLICE, sortSlices, type Slices } from "@space/shared/slices";

/** An album or song holds at most this many genres; past it, the first ones in the file's order are kept. */
export const PARROT_GENRE_MAX = 3;

/** How a stored list of genres is joined in one `genre` text (older apps split it back on ";"). */
export const PARROT_GENRE_JOIN = "; ";

/**
 * The Genres tab's families (PAR-LIB-07), in the order its gallery shows them: catalog genre names, each a
 * top-level tile even where the catalog places it under another (metal under rock), so every family stands alone.
 */
export const PARROT_GENRE_FAMILIES = [
  "rock",
  "pop",
  "electronic",
  "hip hop",
  "r&b",
  "soul",
  "jazz",
  "blues",
  "classical",
  "country",
  "folk",
  "metal",
  "punk",
  "reggae",
  "latin",
  "ambient",
] as const;

/** The pseudo-family for genres whose "subgenre of" chain reaches no family, and file genres the catalog does not know. */
export const PARROT_GENRE_OTHER = "*other";

/** How often a device asks for the genre list again: it changes with a monthly catalog copy at most. */
export const PARROT_GENRE_CATALOG_REFRESH_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * A genre name's match key: no accents, no case, "&" / "and" / "n" / "'n'" read alike, spaces, hyphens, dots and
 * apostrophes dropped. "Drum & Bass", "drum n bass" and "Drum'n'Bass" share a key; so do "Hip-Hop" and "HipHop".
 */
export const parrotGenreKey = (text: string): string =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\s*['’]n['’]\s*/g, " and ")
    .split(/[\s\-_]+/)
    .map((word) => word.replace(/['’.]/g, ""))
    .map((word) => (word === "n" ? "and" : word))
    .join("");

/**
 * Text that counts as no genre (PAR-GENRE-01 step 3), compared by key: "Other", "Unknown", empty, and placeholders that
 * say nothing. None of them is a catalog name or other name.
 */
const JUNK: Record<string, true> = Object.fromEntries(
  ["other", "unknown", "", "music", "misc", "miscellaneous", "genre", "none", "n/a", "unknown genre", "undefined", "unclassified", "default", "various"].map((word) => [parrotGenreKey(word), true]),
);
const YEAR = /^\d{4}$/;

/** Words the catalog writes in lower case that read as letters: shown in capitals. */
const ACRONYMS: Record<string, true> = { "r&b": true, edm: true, idm: true, ebm: true, aor: true, uk: true, us: true, mpb: true, dnb: true };

/** A catalog name as Parrot shows it: its words as the catalog writes them, the first letter capital ("Drum and bass", "R&B"). */
export const parrotGenreLabel = (name: string): string => {
  const words = name.split(" ").map((word) => (ACRONYMS[word] === true ? word.toUpperCase() : word));
  const text = words.join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** The catalog's genre list, read for matching and for the tree. */
export type ParrotGenreIndex = {
  version: string | null;
  /** By key: the catalog name a name or other name stands for (a name wins over another genre's other name). */
  byKey: ReadonlyMap<string, string>;
  /** By catalog name: its parents in the tree, families never having any. */
  parents: ReadonlyMap<string, readonly string[]>;
  /** By catalog name: the genres directly under it, families never among them, A–Z. */
  children: ReadonlyMap<string, readonly string[]>;
};

const FAMILY_SET: ReadonlySet<string> = new Set(PARROT_GENRE_FAMILIES);
export const isParrotGenreFamily = (name: string) => FAMILY_SET.has(name);

const byText = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });

export const buildParrotGenreIndex = (catalog: Pick<MusicGenres, "version" | "genres">): ParrotGenreIndex => {
  const names = new Set(catalog.genres.map((genre) => genre.name));
  const byKey = new Map<string, string>();
  for (const genre of catalog.genres) byKey.set(parrotGenreKey(genre.name), genre.name);
  for (const genre of catalog.genres)
    for (const other of genre.otherNames) {
      const key = parrotGenreKey(other);
      if (key && !byKey.has(key)) byKey.set(key, genre.name);
    }
  const parents = new Map<string, string[]>();
  const children = new Map<string, string[]>();
  for (const genre of catalog.genres) {
    // A family is a top-level tile: its own parents are not followed.
    const up = FAMILY_SET.has(genre.name) ? [] : [...new Set(genre.parents.filter((parent) => names.has(parent) && parent !== genre.name))];
    parents.set(genre.name, up);
    for (const parent of up) {
      const list = children.get(parent) ?? [];
      list.push(genre.name);
      children.set(parent, list);
    }
  }
  for (const list of children.values()) list.sort(byText);
  return { version: catalog.version, byKey, parents, children };
};

const cleanPart = (part: string) => part.replace(/\s+/g, " ").trim();
const isJunk = (part: string) => JUNK[parrotGenreKey(part)] === true || YEAR.test(part);

/**
 * One album's or song's genres from the text a file or the library holds, in PAR-GENRE-01's order: split on ";",
 * split on "/" or "," only when every part is a known genre, drop "Other" / "Unknown" / a placeholder ("Music", "Misc",
 * …) / empty / a year, match each to
 * the catalog's name by its name or other names (shown as `parrotGenreLabel`), an unknown one kept as written, each
 * genre once, at most three in the text's order. Without the list (not fetched yet) only ";" splits and nothing
 * matches.
 */
export const tidyParrotGenres = (text: string | null | undefined, index?: ParrotGenreIndex | null): string[] => {
  const known = (part: string) => index?.byKey.get(parrotGenreKey(part));
  const parts = (text ?? "").split(";").map(cleanPart).filter(Boolean);
  const split = parts.flatMap((part) => {
    if (!index || !/[/,]/.test(part)) return [part];
    const pieces = part.split(/[/,]/).map(cleanPart);
    return pieces.every((piece) => piece && known(piece)) ? pieces : [part];
  });
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const part of split) {
    if (isJunk(part)) continue;
    const name = known(part);
    const shown = name ? parrotGenreLabel(name) : part;
    const id = name ?? parrotGenreKey(part);
    if (seen.has(id)) continue;
    seen.add(id);
    kept.push(shown);
    if (kept.length === PARROT_GENRE_MAX) break;
  }
  return kept;
};

/** A list of genres as the library stores it; none is `null`. */
export const joinParrotGenres = (genres: readonly string[]): string | null => (genres.length > 0 ? genres.slice(0, PARROT_GENRE_MAX).join(PARROT_GENRE_JOIN) : null);

/**
 * The genre text an import stores: the file's genres tidied; when none is left, the catalog's most-voted ones (at most
 * three, best first) fill it. A file genre the catalog does not know is kept, never replaced by votes.
 */
export const parrotImportGenre = (fileText: string | null | undefined, votes: readonly string[] | null | undefined, index?: ParrotGenreIndex | null): string | null => {
  const own = tidyParrotGenres(fileText, index);
  if (own.length > 0) return joinParrotGenres(own);
  return joinParrotGenres(tidyParrotGenres((votes ?? []).join(";"), index));
};

/** The id a shown genre has in the tree: its catalog name, else (a file genre the catalog does not know) "?" + its key. */
export const parrotGenreId = (shown: string, index?: ParrotGenreIndex | null): string => index?.byKey.get(parrotGenreKey(shown)) ?? `?${parrotGenreKey(shown)}`;

/** True when `text` (a stored genre text) holds the genre `wanted`, both tidied and compared by key. */
export const parrotGenreHas = (text: string | null | undefined, wanted: string, index?: ParrotGenreIndex | null): boolean => {
  const want = parrotGenreId(wanted, index);
  return tidyParrotGenres(text, index).some((genre) => parrotGenreId(genre, index) === want);
};

/** What the Genres tab reads off an album and a song: the song's genre is the one it shows (its own, else its album's). */
export type ParrotGenreAlbumFacts = { id: string; genre?: string | null; coverObjectKey?: string | null };
export type ParrotGenreSongFacts = { id: string; albumId: string; genre?: string | null };

/** One genre node of the tree as the library holds it. */
export type ParrotGenreNode = {
  /** Its catalog name, `PARROT_GENRE_OTHER`, or "?" + key for a file genre the catalog does not know. */
  id: string;
  /** The shown name; Other's is `null` (the app says it in the user's language). */
  name: string | null;
  albumIds: string[];
  songIds: string[];
};

/** A family tile: its genre, album count and the first albums with a cover, for its collage. */
export type ParrotGenreTile = ParrotGenreNode & { coverAlbumIds: string[] };

/** A genre page: where it sits (family first), its subgenres the library holds, its albums and songs. */
export type ParrotGenrePage = ParrotGenreNode & {
  path: string[];
  /** The path's names, family first, for the breadcrumb ("Jazz › Swing"); Other's entry is `null`. */
  crumbs: Array<string | null>;
  chips: ParrotGenreNode[];
};

/** A genre the palette can find: its name and the page that opens. */
export type ParrotGenreFound = { id: string; name: string; path: string[]; albumCount: number; songCount: number };

export type ParrotGenreLibrary = {
  tiles: ParrotGenreTile[];
  /** The page at a path; `null` when the path no longer leads anywhere the library holds. */
  page: (path: readonly string[]) => ParrotGenrePage | null;
  /** Every genre the library holds (Other left out), A–Z, with the first path to its page. */
  genres: ParrotGenreFound[];
};

/** How many covers a tile's collage shows. */
export const PARROT_GENRE_COLLAGE = 4;

/**
 * The Genres tab over the library (PAR-LIB-07): each held genre sits under every parent the catalog gives it, up to a
 * family, or under Other when a chain reaches none; a page holds its own music and that of every genre under it.
 * In slices (PAR-PERF-01), so a phone's search builds it over a long library without holding the screen's thread.
 */
export function* parrotGenreLibrarySlices(
  albums: readonly ParrotGenreAlbumFacts[],
  songs: readonly ParrotGenreSongFacts[],
  index?: ParrotGenreIndex | null
): Slices<ParrotGenreLibrary> {
  const parents = (id: string): readonly string[] => (id.startsWith("?") ? [PARROT_GENRE_OTHER] : (index?.parents.get(id) ?? []));
  /** A genre with no parent that is not a family hangs under Other. */
  const up = (id: string): readonly string[] => {
    if (id === PARROT_GENRE_OTHER || FAMILY_SET.has(id)) return [];
    const list = parents(id);
    return list.length > 0 ? list : [PARROT_GENRE_OTHER];
  };
  const closures = new Map<string, Set<string>>();
  const closure = (id: string): Set<string> => {
    const found = closures.get(id);
    if (found) return found;
    const seen = new Set<string>();
    const walk = [id];
    while (walk.length > 0) {
      const next = walk.pop()!;
      if (seen.has(next)) continue;
      seen.add(next);
      walk.push(...up(next));
    }
    closures.set(id, seen);
    return seen;
  };
  const names = new Map<string, string>();
  // A node's songs are a list, not a set: a set of 100,000 grows by copying itself whole, holding a phone's thread
  // 50 ms and more in one go (PAR-PERF-01). Songs come one by one, so `lastSong` keeps a song reached twice (by two of
  // its genres) from being listed twice.
  const nodes = new Map<string, { albums: Set<string>; songs: string[]; lastSong: number }>();
  const node = (id: string) => {
    let one = nodes.get(id);
    if (!one) nodes.set(id, (one = { albums: new Set(), songs: [], lastSong: -1 }));
    return one;
  };
  // A library repeats a few genre texts over and over, so each distinct text is tidied once (PAR-PERF-01).
  const textGenres = new Map<string, string[]>();
  const genresOf = (text: string | null | undefined): string[] => {
    const key = text ?? "";
    const found = textGenres.get(key);
    if (found) return found;
    const ids = tidyParrotGenres(text, index).map((shown) => {
      const id = parrotGenreId(shown, index);
      if (!names.has(id)) names.set(id, shown);
      return id;
    });
    textGenres.set(key, ids);
    return ids;
  };
  let done = 0;
  for (const album of albums) {
    for (const id of genresOf(album.genre)) for (const at of closure(id)) node(at).albums.add(album.id);
    if (++done % SLICE === 0) yield;
  }
  for (let at = 0; at < songs.length; at++) {
    const song = songs[at]!;
    for (const id of genresOf(song.genre))
      for (const genre of closure(id)) {
        const one = node(genre);
        if (one.lastSong !== at) {
          one.lastSong = at;
          one.songs.push(song.id);
        }
        // A song's album is on its page too (an album whose songs carry their own genres).
        one.albums.add(song.albumId);
      }
    if (++done % SLICE === 0) yield;
  }

  // The album order and the covered albums, read in slices too: on a phone 10,000 albums held the thread 70 ms at once.
  const albumOrder = new Map<string, number>();
  const covered = new Set<string>();
  for (let i = 0; i < albums.length; i++) {
    const album = albums[i]!;
    albumOrder.set(album.id, i);
    if (album.coverObjectKey) covered.add(album.id);
    if (i % SLICE === SLICE - 1) yield;
  }
  const byAlbumOrder = (a: string, b: string) => (albumOrder.get(a) ?? Infinity) - (albumOrder.get(b) ?? Infinity);
  const ordered = (ids: Set<string>) => [...ids].sort(byAlbumOrder);
  const nameOf = (id: string): string | null => (id === PARROT_GENRE_OTHER ? null : (names.get(id) ?? (id.startsWith("?") ? id.slice(1) : parrotGenreLabel(id))));
  const nodeOf = (id: string): ParrotGenreNode | null => {
    const one = nodes.get(id);
    return one ? { id, name: nameOf(id), albumIds: ordered(one.albums), songIds: [...one.songs] } : null;
  };
  /** Under Other: the parentless genres and the unknown ones. */
  const childrenOf = (id: string): string[] => {
    if (id === PARROT_GENRE_OTHER) return [...nodes.keys()].filter((one) => one !== PARROT_GENRE_OTHER && !FAMILY_SET.has(one) && up(one).includes(PARROT_GENRE_OTHER));
    return [...(index?.children.get(id) ?? [])];
  };
  const byName = (a: ParrotGenreNode, b: ParrotGenreNode) => byText(a.name ?? "", b.name ?? "");

  const tiles: ParrotGenreTile[] = [];
  for (const id of [...PARROT_GENRE_FAMILIES, PARROT_GENRE_OTHER]) {
    const one = nodes.get(id);
    if (!one) continue;
    const heldAlbums: string[] = [];
    for (const album of one.albums) if (heldAlbums.push(album) % SLICE === 0) yield;
    const albumIds = yield* sortSlices(heldAlbums, byAlbumOrder);
    const coverAlbumIds: string[] = [];
    for (const album of albumIds) if (covered.has(album) && coverAlbumIds.push(album) === PARROT_GENRE_COLLAGE) break;
    tiles.push({ id, name: nameOf(id), albumIds, songIds: one.songs, coverAlbumIds });
  }

  const page = (path: readonly string[]): ParrotGenrePage | null => {
    if (path.length === 0 || (!FAMILY_SET.has(path[0]!) && path[0] !== PARROT_GENRE_OTHER)) return null;
    for (let i = 1; i < path.length; i += 1) if (!childrenOf(path[i - 1]!).includes(path[i]!)) return null;
    const id = path[path.length - 1]!;
    const one = nodeOf(id);
    if (!one) return null;
    const chips = childrenOf(id)
      .map(nodeOf)
      .filter((chip): chip is ParrotGenreNode => chip !== null)
      .sort(byName);
    return { ...one, path: [...path], crumbs: path.map(nameOf), chips };
  };

  /** The first path to a genre: shortest, then A–Z by its names. */
  const firstPath = (id: string): string[] => {
    const paths: string[][] = [];
    const walk = (at: string, below: string[], seen: Set<string>) => {
      const ups = up(at);
      if (ups.length === 0) {
        paths.push([at, ...below]);
        return;
      }
      for (const parent of ups) if (!seen.has(parent)) walk(parent, [at, ...below], new Set(seen).add(parent));
    };
    walk(id, [], new Set([id]));
    const text = (path: string[]) => path.map((one) => nameOf(one) ?? "").join(" › ");
    return paths.sort((a, b) => a.length - b.length || byText(text(a), text(b)))[0] ?? [id];
  };

  const found: ParrotGenreFound[] = [];
  for (const [id, one] of nodes) {
    if (id === PARROT_GENRE_OTHER) continue;
    found.push({ id, name: nameOf(id)!, path: firstPath(id), albumCount: one.albums.size, songCount: one.songs.length });
    if (found.length % GENRE_PATHS_SLICE === 0) yield;
  }
  const genres = yield* sortSlices(found, (a, b) => byText(a.name, b.name));

  return { tiles, page, genres };
}

/** A genre's first path walks its parents: a few dozen of them make one slice. */
const GENRE_PATHS_SLICE = 32;

export const buildParrotGenreLibrary = (
  albums: readonly ParrotGenreAlbumFacts[],
  songs: readonly ParrotGenreSongFacts[],
  index?: ParrotGenreIndex | null
): ParrotGenreLibrary => allAtOnce(parrotGenreLibrarySlices(albums, songs, index));

/** The genre list a device keeps between launches, with when it fetched it. */
export type ParrotGenreCatalogCache = { fetchedAt: number; catalog: MusicGenres };

/** True when the kept list is missing or older than a week: the device asks for it again. */
export const parrotGenreCatalogStale = (cache: ParrotGenreCatalogCache | null | undefined, now: number): boolean =>
  !cache || !Array.isArray(cache.catalog?.genres) || now - cache.fetchedAt >= PARROT_GENRE_CATALOG_REFRESH_MS;

/** Reads a kept list back; anything unreadable is no list. */
export const parseParrotGenreCatalogCache = (raw: string | null | undefined): ParrotGenreCatalogCache | null => {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object") return null;
    const { fetchedAt, catalog } = value as Partial<ParrotGenreCatalogCache>;
    if (typeof fetchedAt !== "number" || !catalog || !Array.isArray(catalog.genres)) return null;
    const genres = catalog.genres.filter(
      (genre: Partial<MusicGenre>): genre is MusicGenre => typeof genre?.name === "string" && Array.isArray(genre.otherNames) && Array.isArray(genre.parents)
    );
    return { fetchedAt, catalog: { version: typeof catalog.version === "string" ? catalog.version : null, genres } };
  } catch {
    return null;
  }
};

/** Where a device keeps the genre list: a file on the desktop, localStorage in the browser, the phone's storage. */
export type ParrotGenreCatalogStore = {
  read: () => string | null | Promise<string | null>;
  write: (raw: string) => void | Promise<void>;
};

/**
 * The genre list this device uses (PAR-GENRE-01): the kept one while it is under a week old, else a fresh one from the
 * lookup, kept for next time. A list from a copy built before genres were imported (empty) is used but not kept, so
 * the device asks again next launch. When the lookup fails the old list stands; with none, null (genres then split on
 * ";" only).
 */
export const loadParrotGenreCatalog = async (store: ParrotGenreCatalogStore, fetchCatalog: () => Promise<MusicGenres>, now: number, log?: (message: string) => void): Promise<MusicGenres | null> => {
  const kept = parseParrotGenreCatalogCache(await store.read());
  if (kept && !parrotGenreCatalogStale(kept, now)) return kept.catalog;
  try {
    const catalog = await fetchCatalog();
    log?.(`[genres] fetched ${catalog.genres.length} genres (copy ${catalog.version ?? "none"})`);
    if (catalog.genres.length > 0) await store.write(JSON.stringify({ fetchedAt: now, catalog } satisfies ParrotGenreCatalogCache));
    return catalog.genres.length > 0 || !kept ? catalog : kept.catalog;
  } catch (error) {
    log?.(`[genres] lookup failed, ${kept ? "keeping the old list" : "no list yet"}: ${error instanceof Error ? error.message : String(error)}`);
    return kept?.catalog ?? null;
  }
};

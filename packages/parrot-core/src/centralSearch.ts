// UX-SEARCH-03: Parrot's one search, the palette of UX-SEARCH-01 opened by the top bar's Search button, Ctrl/Cmd+K and
// Ctrl/Cmd+F. Whatever the user can name is found there, in groups by kind with the page's kind first; a genre, a tag,
// a decade or a song field's value is offered as a filter. "/" and a kind's name then a space search that kind only.
// The groups are indexed once per library with the shared matcher (UX-SEARCH-02), in slices (PAR-PERF-01).
import { foldSearchText, fuzzyIndexSlices, searchFuzzyGroupsSlices, type FuzzyGroupHits, type FuzzyIndex } from "@space/shared/fuzzySearch";
import type { Slices } from "@space/shared/slices";
import { parrotUserSongFieldId, type ParrotUserSongFieldId } from "./libraryView";
import type { ParrotSongFieldDef } from "./songFields";
import { SHELL_EN } from "./shellStrings";

/** The kinds a slash can name, in the order the list after "/" shows them. */
export const PARROT_CENTRAL_SEARCH_KINDS = ["songs", "albums", "artists", "playlists", "genres", "tags"] as const;
export type ParrotCentralSearchKind = (typeof PARROT_CENTRAL_SEARCH_KINDS)[number];
/** The palette's groups: the slash kinds, then the filters a decade or a song field's value gives (no slash name). */
export type ParrotCentralSearchGroupKind = ParrotCentralSearchKind | "filters";

/** The groups' order where the page has no kind of its own (Home, Settings), the phone search's own order first. */
export const PARROT_CENTRAL_SEARCH_GROUP_ORDER: readonly ParrotCentralSearchGroupKind[] = ["artists", "albums", "songs", "playlists", "genres", "tags", "filters"];

/** Results a group shows before its "Show all N" link. */
export const PARROT_CENTRAL_SEARCH_PER_GROUP = 5;

/** A filter a result sets: a decade, one pick of a choice field, or a yes/no field turned on (PAR-LIB-06, PAR-FIELD-01). */
export type ParrotCentralSearchFilter = { kind: "decade"; decade: number } | { kind: "pick"; fieldId: ParrotUserSongFieldId; option: string } | { kind: "yes"; fieldId: ParrotUserSongFieldId };

export type ParrotCentralSearchItem =
  | { kind: "artist"; id: string; name: string }
  | { kind: "album"; id: string; title: string; artistName: string; artistId?: string | null }
  | { kind: "song"; id: string; title: string; artistName: string; artistId?: string | null; albumId: string; albumTitle: string }
  | { kind: "playlist"; id: string; name: string }
  /** A genre the library holds (PAR-LIB-07); `detail` is where it sits ("Rock › Metal") or its album count. */
  | { kind: "genre"; id: string; name: string; detail?: string }
  /** A playlist tag (PAR-PL-06); `detail` is its playlist count. */
  | { kind: "tag"; id: string; name: string; detail?: string }
  /** "Decade: 1990s", "Dance: Lindy hop": `field` and `value` in the app's language, `keywords` other texts that find it. */
  | { kind: "filter"; filter: ParrotCentralSearchFilter; field: string; value: string; keywords?: readonly string[] };

export type ParrotCentralSearchSource = {
  artists: readonly Extract<ParrotCentralSearchItem, { kind: "artist" }>[];
  albums: readonly Extract<ParrotCentralSearchItem, { kind: "album" }>[];
  songs: readonly Extract<ParrotCentralSearchItem, { kind: "song" }>[];
  playlists: readonly Extract<ParrotCentralSearchItem, { kind: "playlist" }>[];
  genres: readonly Extract<ParrotCentralSearchItem, { kind: "genre" }>[];
  tags: readonly Extract<ParrotCentralSearchItem, { kind: "tag" }>[];
  filters: readonly Extract<ParrotCentralSearchItem, { kind: "filter" }>[];
};

/** The searched texts of an item, its main name first: an album also matches by its artist, a song by its artist and album. */
const searchedTexts = (item: ParrotCentralSearchItem): readonly string[] => {
  switch (item.kind) {
    case "artist":
    case "playlist":
    case "genre":
    case "tag":
      return [item.name];
    case "album":
      return [item.title, item.artistName];
    case "song":
      return [item.title, item.artistName, item.albumTitle];
    case "filter":
      return [item.value, item.field, ...(item.keywords ?? [])];
  }
};

export type ParrotCentralSearchGroups = { id: ParrotCentralSearchGroupKind; index: FuzzyIndex<ParrotCentralSearchItem> }[];

const SOURCE_OF: Record<ParrotCentralSearchGroupKind, keyof ParrotCentralSearchSource> = {
  songs: "songs",
  albums: "albums",
  artists: "artists",
  playlists: "playlists",
  genres: "genres",
  tags: "tags",
  filters: "filters",
};

/** Every group's index, in `PARROT_CENTRAL_SEARCH_GROUP_ORDER`. Built once per library version, never per keystroke. */
export function* parrotCentralSearchGroupsSlices(source: ParrotCentralSearchSource): Slices<ParrotCentralSearchGroups> {
  const groups: ParrotCentralSearchGroups = [];
  for (const id of PARROT_CENTRAL_SEARCH_GROUP_ORDER) {
    const items: readonly ParrotCentralSearchItem[] = source[SOURCE_OF[id]];
    groups.push({ id, index: yield* fuzzyIndexSlices(items, searchedTexts) });
  }
  return groups;
}

/** How many items the groups search in all. */
export const parrotCentralSearchSize = (groups: ParrotCentralSearchGroups) => groups.reduce((count, group) => count + group.index.size, 0);

/**
 * The groups a query looks through, in the order they show: with a stamp only that kind's; otherwise every group, the
 * page's own kind first (playlists on the Playlists page), the others in `PARROT_CENTRAL_SEARCH_GROUP_ORDER`.
 */
export const parrotCentralSearchGroupsFor = (groups: ParrotCentralSearchGroups, page: ParrotCentralSearchGroupKind | null, stamp: ParrotCentralSearchKind | null): ParrotCentralSearchGroups => {
  if (stamp) return groups.filter((group) => group.id === stamp);
  if (!page) return groups;
  return [...groups.filter((group) => group.id === page), ...groups.filter((group) => group.id !== page)];
};

/** Where a search looks: the page's kind (listed first), the stamp's kind (the only one), the group "Show all" opened. */
export type ParrotCentralSearchScope = { page: ParrotCentralSearchGroupKind | null; stamp: ParrotCentralSearchKind | null; opened: ParrotCentralSearchGroupKind | null };

/**
 * Searches the groups for `query`, in slices so a key typed meanwhile is answered (PAR-PERF-01). A group keeps its best
 * `PARROT_CENTRAL_SEARCH_PER_GROUP`, or every match once opened by "Show all" or by the stamp; `total` is how many match.
 */
export const parrotCentralSearchSlices = (
  groups: ParrotCentralSearchGroups,
  query: string,
  { page, stamp, opened }: ParrotCentralSearchScope,
): Slices<FuzzyGroupHits<ParrotCentralSearchItem>[]> =>
  searchFuzzyGroupsSlices(parrotCentralSearchGroupsFor(groups, page, stamp), query, (id) => (stamp || id === opened ? Infinity : PARROT_CENTRAL_SEARCH_PER_GROUP));

/** The kinds' names after "/", in the app's language (lower case, as typed). */
export type ParrotCentralSearchKindNames = Record<ParrotCentralSearchKind, string>;

const ENGLISH_KIND_NAMES = Object.fromEntries(PARROT_CENTRAL_SEARCH_KINDS.map((kind) => [kind, SHELL_EN[`search.slash.${kind}`]])) as ParrotCentralSearchKindNames;

/** The kinds whose name in the app's language, or in English, starts with what follows the "/", in the list's order. */
export const parrotCentralSearchKindsMatching = (typed: string, names: ParrotCentralSearchKindNames): ParrotCentralSearchKind[] => {
  const folded = foldSearchText(typed.trim());
  return PARROT_CENTRAL_SEARCH_KINDS.filter((kind) => foldSearchText(names[kind]).startsWith(folded) || foldSearchText(ENGLISH_KIND_NAMES[kind]).startsWith(folded));
};

/**
 * What the field holds: a plain search; "/" and the start of a kind's name (the list of kinds shows, narrowed); or "/",
 * a kind's name and a space, which sets the stamp and searches the rest in that kind. A name typed in full wins, else
 * the first kind it starts (the highlighted one in the list). Anything else after "/" is a plain search: the slash
 * takes only kind names, there are no other search words or operators.
 */
export type ParrotCentralSearchInput =
  | { kind: "plain"; query: string }
  | { kind: "slash"; typed: string; kinds: ParrotCentralSearchKind[] }
  | { kind: "stamp"; stamp: ParrotCentralSearchKind; query: string };

export const parseParrotCentralSearchInput = (text: string, names: ParrotCentralSearchKindNames): ParrotCentralSearchInput => {
  const slash = /^\/(\S*)(\s+)?([\s\S]*)$/u.exec(text);
  if (!slash) return { kind: "plain", query: text };
  const [, typed = "", space, rest = ""] = slash;
  const kinds = parrotCentralSearchKindsMatching(typed, names);
  if (!space) return kinds.length > 0 ? { kind: "slash", typed, kinds } : { kind: "plain", query: text };
  const folded = foldSearchText(typed);
  const exact = PARROT_CENTRAL_SEARCH_KINDS.find((kind) => foldSearchText(names[kind]) === folded || foldSearchText(ENGLISH_KIND_NAMES[kind]) === folded);
  const stamp = typed ? (exact ?? kinds[0]) : undefined;
  return stamp ? { kind: "stamp", stamp, query: rest } : { kind: "plain", query: text };
};

/** Words the filter results are named with, in the app's language. */
export type ParrotCentralSearchFilterWords = { decadeField: string; decade: (decade: number) => string; yes: string };

/**
 * The filters a search offers: each decade the songs span ("Decade: 1990s", also found by "90s"), each choice of a
 * choice field ("Dance: Lindy hop") and each yes/no field ("Live: yes"). Number, date and note fields name no value.
 */
export const parrotCentralSearchFilters = (
  decades: readonly number[],
  fields: readonly ParrotSongFieldDef[],
  words: ParrotCentralSearchFilterWords,
): Extract<ParrotCentralSearchItem, { kind: "filter" }>[] => [
  ...decades.map((decade) => ({
    kind: "filter" as const,
    filter: { kind: "decade" as const, decade },
    field: words.decadeField,
    value: words.decade(decade),
    keywords: [String(decade), `${String(decade % 100).padStart(2, "0")}s`],
  })),
  ...fields.flatMap((field): Extract<ParrotCentralSearchItem, { kind: "filter" }>[] => {
    const fieldId = parrotUserSongFieldId(field.id);
    if (field.kind === "choice") return field.choices.map((option) => ({ kind: "filter", filter: { kind: "pick", fieldId, option }, field: field.name, value: option }));
    if (field.kind === "yesno") return [{ kind: "filter", filter: { kind: "yes", fieldId }, field: field.name, value: words.yes }];
    return [];
  }),
];


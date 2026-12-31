/**
 * The Library page's one slim row (PAR-LIB-06), shared by Parrot's browser-engine apps (desktop renderer and web
 * player) and drawn by the row Badger uses too (`LibraryRow`, Chris 2026-11-20: "same row design for both apps"): the
 * Albums / Artists / Songs switch, a divider and the quiet counts on the left; on the right a Filter button opening the
 * tab's filters in a panel, then Sort opening the tab's sorts. Parrot has one view per tab, so no view button. The row
 * stays pinned under the top bar while the page scrolls. No title and no search box: the app-wide search (Ctrl/Cmd+K)
 * finds music.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { ListPlus, SlidersHorizontal, SortAsc } from "lucide-react";
import {
  countParrotLibraryFilters,
  formatParrotSongFieldValue,
  nextParrotSongPrefs,
  parrotLibraryDecadeOptions,
  parrotLibraryGenreOptions,
  parrotSongFieldBounds,
  parrotSongFieldKind,
  parrotSongFieldName,
  parrotSongOrderLabelKey,
  parrotSongRange,
  parrotSongSortArrow,
  parrotSongSortMark,
  parseParrotLibraryPrefs,
  parseParrotSongFieldValue,
  PARROT_LIBRARY_FILTERS,
  PARROT_LIBRARY_PREFS_STORAGE_KEY,
  PARROT_LIBRARY_SORTS,
  PARROT_LIBRARY_TABS,
  PARROT_SONG_DEFAULT_COLUMNS,
  parrotSongRangeFields,
  shownParrotAlbums,
  shownParrotArtists,
  withKnownParrotSongPrefs,
  type ParrotSongsQuery,
  type ParrotSongsView,
  type ListeningHistory,
  type ParrotGenreIndex,
  type ParrotLibraryAlbumFacts,
  type ParrotLibraryArtistFacts,
  type ParrotLibraryFilterKind,
  type ParrotLibraryFilters,
  type ParrotLibraryPrefs,
  type ParrotLibrarySongFacts,
  type ParrotLibrarySort,
  type ParrotLibraryTab,
  type ParrotLibraryTabPrefs,
  type ParrotSongFieldDef,
  type ParrotSongFieldId,
  type ParrotSmartPlaylistSort,
  type ParrotUserSongFieldId,
  type ParrotSongOrder,
  type ParrotSongRange,
} from "@space/parrot-core";
import type { ParrotShellKey } from "@space/parrot-core/shell-strings";
import { useParrotSongsQueries } from "./songs-view";
import { Input } from "../input";
import {
  LibraryFilterButton,
  LibraryRowButton,
  LibraryModal,
  LibraryModalButtons,
  LibraryModalSection,
  LibraryPills,
  LibraryRow,
  LibrarySegmented,
  LibrarySortButton,
  type LibraryCount,
} from "../library-row";
import { cn } from "../utils";
import type { ParrotSongColumnsControl } from "./library";

// Every user of the picks reads the same value: Home's "Recently added" "See all" (PAR-HOME-01) picks "Recently
// added" for the library's Albums tab, which is another component.
const prefsListeners = new Set<() => void>();
let prefsWithoutStorage: string | null = null;
let cached: { raw: string | null; prefs: ParrotLibraryPrefs } | null = null;
// Before the pinned row (2026-11-20) only Albums had a pick, under "parrot.albumSort": until the user picks anew, it
// still opens Albums in that order (an unknown value falls back to the default like any stored pick).
const LEGACY_ALBUM_SORT_KEY = "parrot.albumSort";
const readStoredPrefs = (storage: Storage): string | null => {
  const raw = storage.getItem(PARROT_LIBRARY_PREFS_STORAGE_KEY);
  if (raw !== null) return raw;
  const legacy = storage.getItem(LEGACY_ALBUM_SORT_KEY);
  return legacy === null ? null : JSON.stringify({ albums: { sort: legacy, filters: {} } });
};
const readPrefs = (): ParrotLibraryPrefs => {
  const raw = globalThis.localStorage ? readStoredPrefs(globalThis.localStorage) : prefsWithoutStorage;
  // useSyncExternalStore needs the same object while nothing changed.
  if (!cached || cached.raw !== raw) cached = { raw, prefs: parseParrotLibraryPrefs(raw) };
  return cached.prefs;
};
const subscribePrefs = (listener: () => void) => {
  prefsListeners.add(listener);
  return () => void prefsListeners.delete(listener);
};
const writeTabPrefs = <T extends ParrotLibraryTab>(tab: T, next: ParrotLibraryTabPrefs<T>) => {
  const raw = JSON.stringify({ ...readPrefs(), [tab]: next });
  console.info("[parrot-library] picks", JSON.stringify({ tab, sort: next.sort, order: next.order, columns: next.columns, filters: next.filters }));
  if (globalThis.localStorage) globalThis.localStorage.setItem(PARROT_LIBRARY_PREFS_STORAGE_KEY, raw);
  else prefsWithoutStorage = raw;
  for (const listener of prefsListeners) listener();
};

/**
 * Each tab's sort and filters, kept in the browser's storage so the library opens on the user's last picks; a tab's
 * picks are its own (picking a sort on Songs leaves Albums as it was).
 */
export function useParrotLibraryPrefs(): [ParrotLibraryPrefs, <T extends ParrotLibraryTab>(tab: T, next: ParrotLibraryTabPrefs<T>) => void] {
  return [useSyncExternalStore(subscribePrefs, readPrefs, readPrefs), writeTabPrefs];
}

/**
 * One tab's lists as the row's picks leave them, for the desktop and the web player alike: only the open tab's list
 * is worked out (the others come back empty), with what its Genre and Decade filters offer and whether any filter is on.
 */
export function useParrotLibraryShown<A extends ParrotLibraryAlbumFacts, R extends ParrotLibraryArtistFacts, S extends ParrotLibrarySongFacts>({
  tab,
  albums,
  artists,
  songs,
  history,
  likedSongIds,
  genreIndex,
  songFields = NO_SONG_FIELDS,
  songFieldsKnown = false,
  songsView,
}: {
  tab: ParrotLibraryTab;
  albums: readonly A[];
  artists: readonly R[];
  songs: readonly S[];
  history: ListeningHistory;
  likedSongIds: ReadonlySet<string>;
  /** The genre list (PAR-GENRE-01): the Genre filter tidies and matches file genres with it. */
  genreIndex?: ParrotGenreIndex | null;
  /** The user's own fields (PAR-FIELD-01): their columns, sorts and filters. */
  songFields?: readonly ParrotSongFieldDef[];
  /**
   * The library's fields are read (not the empty list of a library still opening): a remembered pick on a field no
   * longer among them is then dropped and the picks stored without it (PAR-LIB-06).
   */
  songFieldsKnown?: boolean;
  /**
   * PAR-PERF-01: the worker the Songs list is sorted and filtered on (the desktop app's); without one (the web
   * player, tests) the list is worked out here.
   */
  songsView?: ParrotSongsView | null;
}) {
  const [prefs, setPrefs] = useParrotLibraryPrefs();
  useEffect(() => {
    if (!songFieldsKnown) return;
    const known = withKnownParrotSongPrefs(prefs, songFields);
    if (!known) return;
    console.info("[parrot-library] dropped picks on a field no longer kept", JSON.stringify({ before: prefs.songs, after: known.songs }));
    setPrefs("songs", known.songs);
  }, [songFieldsKnown, prefs, songFields, setPrefs]);
  const context = useMemo(() => ({ albums, songs, history, likedSongIds, genreIndex, songFields }), [albums, songs, history, likedSongIds, genreIndex, songFields]);
  const tabPrefs = prefs[tab];
  const shownAlbums = useMemo(() => (tab === "albums" ? shownParrotAlbums(albums, prefs.albums, context) : []), [tab, albums, prefs.albums, context]);
  const shownArtists = useMemo(() => (tab === "artists" ? shownParrotArtists(artists, prefs.artists, context) : []), [tab, artists, prefs.artists, context]);
  const matchContext = useMemo(() => ({ likedSongIds, genreIndex, songFields }), [likedSongIds, genreIndex, songFields]);
  const songQueries = useMemo<ParrotSongsQuery[] | null>(() => (tab === "songs" ? [{ kind: "shown", prefs: prefs.songs }] : null), [tab, prefs.songs]);
  const songsRun = useParrotSongsQueries(songsView, "library-songs", songs, matchContext, songQueries);
  const shownSongs = (tab === "songs" ? songsRun.done?.lists[0] : undefined) ?? NO_SONGS;
  const genres = useMemo(() => parrotLibraryGenreOptions(tab, context), [tab, context]);
  const decades = useMemo(() => parrotLibraryDecadeOptions(tab, context), [tab, context]);
  // Each number or date field's lowest and highest value in the library: the range filters' hints (PAR-LIB-08, PAR-FIELD-01).
  const rangeBounds = useMemo(
    () => (tab === "songs" ? Object.fromEntries(parrotSongRangeFields(songFields).map((field) => [field, parrotSongFieldBounds(songs, field)])) : {}) as ParrotSongRangeBounds,
    [tab, songs, songFields]
  );
  return {
    prefs: tabPrefs,
    setPrefs: (next: ParrotLibraryTabPrefs) => setPrefs(tab, next as never),
    filtered: countParrotLibraryFilters(tabPrefs.filters) > 0,
    shownAlbums,
    shownArtists,
    shownSongs,
    shownCount: tab === "albums" ? shownAlbums.length : tab === "artists" ? shownArtists.length : shownSongs.length,
    genres,
    decades,
    rangeBounds,
    songFields,
    /** PAR-PERF-01: the Songs list's first answer from the worker is still on its way (nothing to show yet, nor to count). */
    songsPending: songsRun.pending && songsRun.done === null,
  };
}

/**
 * PAR-PL-07: the Songs tab's filter choices (genres, decades, range hints), whichever tab the library shows: what the
 * Filter panel of a playlist that keeps itself up to date offers.
 */
export function useParrotSongFilterOptions(
  songs: readonly ParrotLibrarySongFacts[],
  genreIndex: ParrotGenreIndex | null | undefined,
  songFields: readonly ParrotSongFieldDef[] = NO_SONG_FIELDS
) {
  return useMemo(
    () => ({
      genres: parrotLibraryGenreOptions("songs", { albums: [], songs, genreIndex }),
      decades: parrotLibraryDecadeOptions("songs", { albums: [], songs }),
      rangeBounds: Object.fromEntries(parrotSongRangeFields(songFields).map((field) => [field, parrotSongFieldBounds(songs, field)])) as ParrotSongRangeBounds,
    }),
    [songs, genreIndex, songFields]
  );
}

const NO_SONG_FIELDS: readonly ParrotSongFieldDef[] = [];
/** The Songs list while another tab is open or the worker's first answer is on its way: one array, kept between renders. */
const NO_SONGS: never[] = [];

/** Each number or date field's lowest and highest value in the library; null or absent: no song has one. */
export type ParrotSongRangeBounds = Partial<Record<ParrotSongFieldId, { min: number; max: number } | null>>;

/**
 * What the Songs list's sortable, chosen columns need (PAR-LIB-08) from the Songs tab's picks: the columns shown, the
 * arrow, a click on a column's name (ascending, descending, then the default order) and the ⚙ chooser's pick, both
 * kept with the tab's other picks.
 */
export const parrotSongColumnsControl = (
  prefs: ParrotLibraryTabPrefs,
  setPrefs: (next: ParrotLibraryTabPrefs) => void,
  labels: ParrotLibraryToolbarLabels,
  songFields: readonly ParrotSongFieldDef[] = NO_SONG_FIELDS
): ParrotSongColumnsControl => {
  const songs = prefs as ParrotLibraryTabPrefs<"songs">;
  return {
    shown: songs.columns ?? PARROT_SONG_DEFAULT_COLUMNS,
    sorted: parrotSongSortArrow(songs),
    onSort: (field) => setPrefs(nextParrotSongPrefs(songs, field)),
    onChange: (columns) => setPrefs({ ...songs, columns }),
    fields: songFields,
    labels: {
      year: labels.year,
      bpm: labels.bpm,
      yes: labels.yes,
      no: labels.no,
      chooseColumns: labels.chooseColumns,
      done: labels.done,
      close: labels.close,
      sortedAsc: labels.columnSortedAsc,
      sortedDesc: labels.columnSortedDesc,
    },
  };
};

/** Every sort's name, shared by the tabs that offer it ("Title" on Albums and Songs). */
export type ParrotLibrarySortLabels = Record<ParrotLibrarySort, string>;

export type ParrotLibraryToolbarLabels = {
  /** The switch's name for assistive tech ("Library"), the same whichever tab is open. */
  tabsLabel: string;
  tabs: Record<ParrotLibraryTab, string>;
  /** The Sort button's word. */
  sort: string;
  /** The Sort panel's title ("Sort by"). */
  sortTitle: string;
  /** Each sort's name in the Sort panel, with its direction where the name alone leaves it open ("Title (A–Z)"). */
  sorts: ParrotLibrarySortLabels;
  /** The Filter button's word and the Filter panel's title. */
  filter: string;
  filters: Record<ParrotLibraryFilterKind, string>;
  /** The panel's heading over the on / off filters (Liked, With lyrics, Lossless). */
  showOnly: string;
  /** "1990s". */
  decade: (decade: number) => string;
  /** The row's link that drops every filter. */
  clear: string;
  /** The Filter panel's buttons: Reset empties the draft, Apply keeps it. */
  reset: string;
  apply: string;
  /** The Sort panel's button. */
  done: string;
  /** The panels' corner close button, for assistive tech. */
  close: string;
  /** A song field's name: the range and pick filters' headings (PAR-LIB-08, PAR-FIELD-01); the user's own as he named it. */
  fieldName: (field: ParrotSongFieldId, defs: readonly ParrotSongFieldDef[]) => string;
  /** The Sort panel's extra line for a column order it has no name for: "Title (Z–A)", "BPM (highest first)". */
  songOrder: (order: ParrotSongOrder, defs: readonly ParrotSongFieldDef[]) => string;
  /** A range filter's two boxes. */
  rangeFrom: string;
  rangeTo: string;
  /** The Songs list's Year column heading. */
  year: string;
  /** The Songs list's BPM column heading (PAR-FIELD-02). */
  bpm: string;
  /** A yes/no field's cell, and its filter's one pill ("Only yes"). */
  yes: string;
  no: string;
  filterYes: string;
  /** The ⚙ button's name and its panel's title. */
  chooseColumns: string;
  /** A sorted column's name for screen readers. */
  columnSortedAsc: (column: string) => string;
  columnSortedDesc: (column: string) => string;
  /** Songs with filters on: saves them as a playlist that keeps itself up to date (PAR-PL-07). */
  saveAsPlaylist: string;
  /** Such a playlist's page: its Filter panel's button and title. */
  changeFilters: string;
  /** Such a playlist's own order in its Sort panel, newest added first ("Recently added"). */
  recent: string;
};

/** The row's words from the shell's shared words (`@space/parrot-core/shell-strings`), in the app's language. */
export const parrotLibraryToolbarLabels = (t: (key: ParrotShellKey, vars?: Record<string, string | number>) => string): ParrotLibraryToolbarLabels => {
  const names: ParrotLibrarySortLabels = {
    recent: t("library.sortRecent"),
    played: t("library.sortPlayed"),
    title: t("library.sortTitle"),
    artist: t("library.sortArtist"),
    year: t("library.sortYear"),
    name: t("library.sortName"),
    plays: t("library.sortPlays"),
    albums: t("library.sortAlbumCount"),
    songs: t("library.sortSongCount"),
    album: t("library.sortAlbum"),
    duration: t("library.sortDuration"),
  };
  // "Recently added", "Most played", "Longest first" already say which way they run; the names sorted A to Z and the
  // year (newest first) say it in the panel.
  const az = (sort: string) => t("library.sortAz", { sort });
  return {
    tabsLabel: t("library.title"),
    tabs: { albums: t("library.albums"), artists: t("library.artists"), songs: t("library.songs") },
    sort: t("library.sort"),
    sortTitle: t("library.sortHeading"),
    sorts: { ...names, title: az(names.title), artist: az(names.artist), name: az(names.name), album: az(names.album), year: t("library.sortNewest", { sort: names.year }) },
    filter: t("library.filter"),
    filters: {
      genre: t("library.filterGenre"),
      decade: t("library.filterDecade"),
      liked: t("library.filterLiked"),
      lyrics: t("library.filterLyrics"),
      lossless: t("library.filterLossless"),
    },
    showOnly: t("library.filterShowOnly"),
    decade: (decade) => t("library.decade", { decade }),
    clear: t("library.clearFilters"),
    reset: t("library.filterReset"),
    apply: t("library.filterApply"),
    done: t("library.sortDone"),
    close: t("library.close"),
    fieldName: (field, defs) => parrotSongFieldName(field, defs, (key) => t(key)),
    songOrder: (order, defs) => t(parrotSongOrderLabelKey(order, defs), { sort: parrotSongFieldName(order.field, defs, (key) => t(key)) }),
    rangeFrom: t("library.rangeFrom"),
    rangeTo: t("library.rangeTo"),
    year: t("library.year"),
    bpm: t("library.bpm"),
    yes: t("manage.fieldYes"),
    no: t("manage.fieldNo"),
    filterYes: t("library.filterYes"),
    chooseColumns: t("library.chooseColumns"),
    columnSortedAsc: (column) => t("library.columnSortedAsc", { column }),
    columnSortedDesc: (column) => t("library.columnSortedDesc", { column }),
    saveAsPlaylist: t("playlists.saveAsPlaylist"),
    changeFilters: t("playlists.changeFilters"),
    recent: t("library.sortRecent"),
  };
};

export type ParrotLibraryToolbarProps = {
  tab: ParrotLibraryTab;
  onTab: (tab: ParrotLibraryTab) => void;
  counts: LibraryCount[];
  /** Of the app, for the counts' numbers. */
  language: string;
  prefs: ParrotLibraryTabPrefs;
  onPrefs: (next: ParrotLibraryTabPrefs) => void;
  /** What the Genre and Decade filters offer on this tab; a filter with nothing to offer is left out unless it is on. */
  genres: string[];
  decades: number[];
  /** Songs: each number field's lowest and highest value (`useParrotLibraryShown`), so its range filter shows (PAR-LIB-08). */
  rangeBounds?: ParrotSongRangeBounds;
  /** Songs: the user's own fields (PAR-FIELD-01), each filtered by range, picks or yes as its kind allows. */
  songFields?: readonly ParrotSongFieldDef[];
  labels: ParrotLibraryToolbarLabels;
  /**
   * Where the row pins, against the top of its scroller's content: the height covered by the app's top bar (64 when
   * the window scrolls under a fixed bar), or minus the scroller's top padding when the page scrolls in its own padded
   * box under the bar (-32 on Parrot desktop), so the row rides flush with the box's top edge.
   */
  pinTop?: number;
  /** Extra classes for the pinned row, to reach the page's side edges with its background. */
  className?: string;
  /**
   * The fourth segment, Genres (PAR-LIB-07): its word, whether it is open (the switch marks it and the row drops Filter
   * and Sort, which the Genres gallery has none of) and what picking it does. Without it the switch has three segments.
   */
  genresTab?: { label: string; open: boolean; onOpen: () => void };
  /** Songs with filters on: "Save as playlist" saves them as a playlist that keeps itself up to date (PAR-PL-07). */
  onSaveAsPlaylist?: () => void;
};

type ParrotFlagFilter = "liked" | "lyrics" | "lossless";
const isFlag = (kind: ParrotLibraryFilterKind): kind is ParrotFlagFilter => kind === "liked" || kind === "lyrics" || kind === "lossless";

/** A range filter's two boxes as the user typed them, kept apart from the draft so a half-typed "3:" stays. */
type ParrotRangeText = Partial<Record<ParrotSongFieldId, { min: string; max: string }>>;
const rangeTextOf = (ranges: ParrotLibraryFilters["ranges"], defs: readonly ParrotSongFieldDef[]): ParrotRangeText =>
  Object.fromEntries(
    Object.entries(ranges ?? {}).map(([field, range]) => {
      const id = field as ParrotSongFieldId;
      const end = (value: number | undefined) => (value === undefined ? "" : formatParrotSongFieldValue(id, value, defs));
      return [id, { min: end(range?.min), max: end(range?.max) }];
    })
  );

/** The range filters a tab offers: each number or date field some song has a value for, or whose filter is on (PAR-LIB-08, PAR-FIELD-01). */
const rangeFieldsOf = (tab: ParrotLibraryTab, defs: readonly ParrotSongFieldDef[], rangeBounds: ParrotSongRangeBounds | undefined, filters: ParrotLibraryFilters): ParrotSongFieldId[] =>
  tab === "songs" ? parrotSongRangeFields(defs).filter((field) => rangeBounds?.[field] || filters.ranges?.[field]) : [];

export type ParrotLibraryFilterModalProps = {
  tab: ParrotLibraryTab;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The filters on now: the panel's draft starts from them each time it opens. */
  filters: ParrotLibraryFilters;
  /** Apply: the draft, kept. */
  onApply: (next: ParrotLibraryFilters) => void;
  genres: string[];
  decades: number[];
  rangeBounds?: ParrotSongRangeBounds;
  songFields?: readonly ParrotSongFieldDef[];
  labels: ParrotLibraryToolbarLabels;
  /** The panel's title; the Filter button's word unless given. */
  title?: string;
  testId?: string;
};

/**
 * A tab's filters in a panel (PAR-LIB-06, PAR-LIB-08, PAR-FIELD-01): the Library row's Filter panel, and a playlist
 * that keeps itself up to date's "Change filters" (PAR-PL-07). It edits a draft: Apply keeps it, Reset empties it,
 * closing the panel drops it (as in Badger).
 */
export function ParrotLibraryFilterModal({
  tab,
  open,
  onOpenChange,
  filters,
  onApply,
  genres,
  decades,
  rangeBounds,
  songFields: defs = NO_SONG_FIELDS,
  labels,
  title,
  testId = "library-filter-modal",
}: ParrotLibraryFilterModalProps) {
  // The range boxes' text (PAR-LIB-08): read into the filters' ranges when Apply keeps the draft.
  const [rangeText, setRangeText] = useState<ParrotRangeText>({});
  const [draft, setDraft] = useState<ParrotLibraryFilters>({});
  // Opening the panel starts the draft from the filters on now, while rendering, so its first frame shows them.
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setDraft(filters);
      setRangeText(rangeTextOf(filters.ranges, defs));
    }
  }
  const draftWith = <K extends keyof ParrotLibraryFilters>(kind: K, value: ParrotLibraryFilters[K] | undefined) => {
    const next = { ...draft };
    if (value === undefined) delete next[kind];
    else next[kind] = value;
    setDraft(next);
  };

  const kinds = PARROT_LIBRARY_FILTERS[tab] as readonly ParrotLibraryFilterKind[];
  // A pick list with nothing to offer (no song carries a genre) is left out, unless a pick is on: it stays reachable
  // (to clear it) even once the library no longer offers it.
  const genreOptions = draft.genre && !genres.includes(draft.genre) ? [draft.genre, ...genres] : genres;
  const decadeOptions = draft.decade !== undefined && !decades.includes(draft.decade) ? [draft.decade, ...decades] : decades;
  const flags = kinds.filter(isFlag);
  const rangeFields = rangeFieldsOf(tab, defs, rangeBounds, filters);
  const typed = (field: ParrotSongFieldId, end: "min" | "max") => parseParrotSongFieldValue(field, rangeText[field]?.[end] ?? "", defs);
  // Songs: a choice field filters by the user's picks of its list, a yes/no field by "Only yes" (PAR-FIELD-01).
  const choiceFields = tab === "songs" ? defs.filter((def) => def.kind === "choice" && def.choices.length > 0) : [];
  const yesFields = tab === "songs" ? defs.filter((def) => def.kind === "yesno") : [];
  const togglePick = (field: ParrotUserSongFieldId, choice: string) => {
    const now = draft.picks?.[field] ?? [];
    const next = now.includes(choice) ? now.filter((each) => each !== choice) : [...now, choice];
    const picks: NonNullable<ParrotLibraryFilters["picks"]> = { ...draft.picks, [field]: next };
    if (next.length === 0) delete picks[field];
    draftWith("picks", Object.keys(picks).length > 0 ? picks : undefined);
  };
  const toggleYes = (field: ParrotUserSongFieldId) => {
    const yes = { ...draft.yes };
    if (yes[field]) delete yes[field];
    else yes[field] = true;
    draftWith("yes", Object.keys(yes).length > 0 ? yes : undefined);
  };
  const rangeInvalid = rangeFields.some((field) => typed(field, "min") === null || typed(field, "max") === null);
  const draftRanges = () => {
    const ranges: Partial<Record<ParrotSongFieldId, ParrotSongRange>> = {};
    for (const field of rangeFields) {
      const range = parrotSongRange(typed(field, "min") ?? undefined, typed(field, "max") ?? undefined);
      if (range) ranges[field] = range;
    }
    return Object.keys(ranges).length > 0 ? ranges : undefined;
  };

  return (
    <LibraryModal
      open={open}
      onOpenChange={onOpenChange}
      title={title ?? labels.filter}
      closeLabel={labels.close}
      testId={testId}
      footer={
        <LibraryModalButtons
          secondary={{
            label: labels.reset,
            onClick: () => {
              setDraft({});
              setRangeText({});
            },
            testId: "library-filter-reset",
          }}
          primary={{
            label: labels.apply,
            disabled: rangeInvalid,
            onClick: () => {
              const { ranges: _ranges, ...rest } = draft;
              const ranges = draftRanges();
              onApply(ranges ? { ...rest, ranges } : rest);
              onOpenChange(false);
            },
            testId: "library-filter-apply",
          }}
        />
      }
    >
      {kinds.includes("genre") && genreOptions.length > 0 && (
        <LibraryModalSection label={labels.filters.genre} testId="library-filter-genre">
          <LibraryPills
            pills={genreOptions.map((genre) => ({
              id: genre,
              label: genre,
              on: draft.genre === genre,
              onClick: () => draftWith("genre", draft.genre === genre ? undefined : genre),
            }))}
          />
        </LibraryModalSection>
      )}
      {kinds.includes("decade") && decadeOptions.length > 0 && (
        <LibraryModalSection label={labels.filters.decade} testId="library-filter-decade">
          <LibraryPills
            pills={decadeOptions.map((decade) => ({
              id: String(decade),
              label: labels.decade(decade),
              on: draft.decade === decade,
              onClick: () => draftWith("decade", draft.decade === decade ? undefined : decade),
            }))}
          />
        </LibraryModalSection>
      )}
      {flags.length > 0 && (
        <LibraryModalSection label={labels.showOnly} testId="library-filter-flags">
          <LibraryPills
            pills={flags.map((kind) => ({
              id: kind,
              label: labels.filters[kind],
              on: !!draft[kind],
              onClick: () => draftWith(kind, draft[kind] ? undefined : true),
              testId: `library-filter-${kind}`,
            }))}
          />
        </LibraryModalSection>
      )}
      {choiceFields.map((def) => {
        const field = `f:${def.id}` as const;
        return (
          <LibraryModalSection key={field} label={def.name} testId={`library-filter-picks-${def.id}`}>
            <LibraryPills
              pills={def.choices.map((choice) => ({
                id: choice,
                label: choice,
                on: draft.picks?.[field]?.includes(choice) ?? false,
                onClick: () => togglePick(field, choice),
                testId: `library-filter-pick-${def.id}-${choice}`,
              }))}
            />
          </LibraryModalSection>
        );
      })}
      {yesFields.map((def) => {
        const field = `f:${def.id}` as const;
        return (
          <LibraryModalSection key={field} label={def.name} testId={`library-filter-yes-${def.id}`}>
            <LibraryPills pills={[{ id: "yes", label: labels.filterYes, on: !!draft.yes?.[field], onClick: () => toggleYes(field), testId: `library-filter-yes-${def.id}-on` }]} />
          </LibraryModalSection>
        );
      })}
      {rangeFields.map((field) => (
        <LibraryModalSection key={field} label={labels.fieldName(field, defs)} testId={`library-filter-range-${field}`}>
          <div className="flex items-center gap-3" role="group" aria-label={labels.fieldName(field, defs)}>
            {(["min", "max"] as const).map((end) => {
              const bound = rangeBounds?.[field]?.[end];
              return (
                <label key={end} className="flex items-center gap-2 text-sm text-muted-foreground">
                  {end === "min" ? labels.rangeFrom : labels.rangeTo}
                  <Input
                    className={cn("h-9 tabular-nums", parrotSongFieldKind(field, defs) === "date" ? "w-40" : "w-24")}
                    type={parrotSongFieldKind(field, defs) === "date" ? "date" : "text"}
                    inputMode={field === "duration" || parrotSongFieldKind(field, defs) === "date" ? "text" : "numeric"}
                    placeholder={bound === undefined ? undefined : formatParrotSongFieldValue(field, bound, defs)}
                    value={rangeText[field]?.[end] ?? ""}
                    aria-invalid={typed(field, end) === null || undefined}
                    onChange={(event) => {
                      const text = event.target.value;
                      setRangeText((now) => ({ ...now, [field]: { min: now[field]?.min ?? "", max: now[field]?.max ?? "", [end]: text } }));
                    }}
                    data-testid={`library-range-${field}-${end}`}
                  />
                </label>
              );
            })}
          </div>
        </LibraryModalSection>
      ))}
    </LibraryModal>
  );
}

/** The Library page's pinned row (PAR-LIB-06). */
export function ParrotLibraryToolbar({
  tab,
  onTab,
  counts,
  language,
  prefs,
  onPrefs,
  genres,
  decades,
  rangeBounds,
  songFields: defs = NO_SONG_FIELDS,
  labels,
  pinTop,
  className,
  genresTab,
  onSaveAsPlaylist,
}: ParrotLibraryToolbarProps) {
  const [filterOpen, setFilterOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  const { filters } = prefs;
  const active = countParrotLibraryFilters(filters);
  const setFilters = (next: ParrotLibraryFilters) => onPrefs({ ...prefs, filters: next });
  const openFilters = (open: boolean) => {
    console.info("[parrot-library] filter panel", open ? "open" : "closed", JSON.stringify({ tab, filters }));
    setFilterOpen(open);
  };

  const kinds = PARROT_LIBRARY_FILTERS[tab] as readonly ParrotLibraryFilterKind[];
  // With no flag and no pick list to show (Artists in a library without genre tags), the panel would open empty.
  const offersFilters =
    kinds.some(isFlag) ||
    active > 0 ||
    rangeFieldsOf(tab, defs, rangeBounds, filters).length > 0 ||
    (tab === "songs" && defs.some((def) => (def.kind === "choice" && def.choices.length > 0) || def.kind === "yesno")) ||
    (kinds.includes("genre") && genres.length > 0) ||
    (kinds.includes("decade") && decades.length > 0);
  const sorts = PARROT_LIBRARY_SORTS[tab] as readonly ParrotLibrarySort[];
  // Songs: the named sort running now, or a column order the panel has no name for, shown as one extra line (PAR-LIB-08).
  const mark = tab === "songs" ? parrotSongSortMark(prefs as ParrotLibraryTabPrefs<"songs">) : { sort: prefs.sort };
  const pickSort = (sort: ParrotLibrarySort) => {
    const { order: _order, ...rest } = prefs;
    onPrefs({ ...rest, sort } as ParrotLibraryTabPrefs);
  };

  return (
    <LibraryRow
      pinTop={pinTop}
      className={className}
      logTag="parrot-library"
      counts={counts}
      language={language}
      switcher={
        <LibrarySegmented<ParrotLibraryTab | "genres">
          ariaLabel={labels.tabsLabel}
          value={genresTab?.open ? "genres" : tab}
          onChange={(next) => (next === "genres" ? genresTab?.onOpen() : onTab(next))}
          testId="library-tabs"
          options={[
            ...PARROT_LIBRARY_TABS.map((value) => ({ id: value, label: labels.tabs[value], testId: `library-chip-${value}` })),
            ...(genresTab ? [{ id: "genres" as const, label: genresTab.label, testId: "library-chip-genres" }] : []),
          ]}
        />
      }
      trailing={
        genresTab?.open ? null : (
        <>
          {onSaveAsPlaylist && tab === "songs" && active > 0 && (
            <LibraryRowButton icon={<ListPlus />} label={labels.saveAsPlaylist} onClick={onSaveAsPlaylist} testId="library-save-playlist" />
          )}
          <LibraryFilterButton
            label={labels.filter}
            clearLabel={labels.clear}
            count={active}
            disabled={!offersFilters}
            onOpen={() => openFilters(true)}
            onClear={() => setFilters({})}
          />
          <LibrarySortButton label={labels.sort} onOpen={() => setSortOpen(true)} />
          <ParrotLibraryFilterModal
            tab={tab}
            open={filterOpen}
            onOpenChange={openFilters}
            filters={filters}
            onApply={setFilters}
            genres={genres}
            decades={decades}
            rangeBounds={rangeBounds}
            songFields={defs}
            labels={labels}
          />
          <LibraryModal
            open={sortOpen}
            onOpenChange={setSortOpen}
            title={labels.sortTitle}
            closeLabel={labels.close}
            testId="library-sort-modal"
            footer={<LibraryModalButtons primary={{ label: labels.done, onClick: () => setSortOpen(false), testId: "library-sort-done" }} />}
          >
            <LibraryPills
              pills={[
                ...sorts.map((sort) => ({
                  id: sort,
                  label: labels.sorts[sort],
                  on: "sort" in mark && sort === mark.sort,
                  onClick: () => pickSort(sort),
                  testId: `library-sort-${sort}`,
                })),
                // The column order the panel has no name for: marked; a named sort's click replaces it.
                ...("order" in mark ? [{ id: "column", label: labels.songOrder(mark.order, defs), on: true, onClick: () => {}, testId: "library-sort-column" }] : []),
              ]}
            />
          </LibraryModal>
        </>
        )
      }
    />
  );
}

/**
 * A playlist that keeps itself up to date's page buttons (PAR-PL-07): Sort, with "Recently added" (its own order,
 * newest added first) then the Songs list's sorts, and "Change filters", the Songs Filter panel on its filters.
 * The sort is the page's while it is open; the filters are saved with the playlist.
 */
export function ParrotSmartPlaylistControls({
  filters,
  onFilters,
  sorted,
  onSorted,
  genres,
  decades,
  rangeBounds,
  songFields: defs = NO_SONG_FIELDS,
  labels,
}: {
  filters: ParrotLibraryFilters;
  onFilters: (next: ParrotLibraryFilters) => void;
  sorted: ParrotSmartPlaylistSort | null;
  onSorted: (next: ParrotSmartPlaylistSort | null) => void;
  genres: string[];
  decades: number[];
  rangeBounds?: ParrotSongRangeBounds;
  songFields?: readonly ParrotSongFieldDef[];
  labels: ParrotLibraryToolbarLabels;
}) {
  const [filterOpen, setFilterOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  const mark = sorted ? parrotSongSortMark({ ...sorted, filters }) : null;
  return (
    <>
      <LibraryRowButton icon={<SortAsc />} label={labels.sort} onClick={() => setSortOpen(true)} testId="smart-playlist-sort-button" />
      <LibraryRowButton icon={<SlidersHorizontal />} label={labels.changeFilters} onClick={() => setFilterOpen(true)} testId="playlist-change-filters" />
      <ParrotLibraryFilterModal
        tab="songs"
        open={filterOpen}
        onOpenChange={setFilterOpen}
        filters={filters}
        onApply={(next) => {
          console.info("[parrot-playlists] smart filters", JSON.stringify(next));
          onFilters(next);
        }}
        genres={genres}
        decades={decades}
        rangeBounds={rangeBounds}
        songFields={defs}
        labels={labels}
        title={labels.changeFilters}
        testId="smart-playlist-filter-modal"
      />
      <LibraryModal
        open={sortOpen}
        onOpenChange={setSortOpen}
        title={labels.sortTitle}
        closeLabel={labels.close}
        testId="smart-playlist-sort-modal"
        footer={<LibraryModalButtons primary={{ label: labels.done, onClick: () => setSortOpen(false), testId: "smart-playlist-sort-done" }} />}
      >
        <LibraryPills
          pills={[
            { id: "recent", label: labels.recent, on: mark === null, onClick: () => onSorted(null), testId: "smart-playlist-sort-recent" },
            ...PARROT_LIBRARY_SORTS.songs.map((sort) => ({
              id: sort,
              label: labels.sorts[sort],
              on: mark !== null && "sort" in mark && sort === mark.sort,
              onClick: () => onSorted({ sort }),
              testId: `smart-playlist-sort-${sort}`,
            })),
            ...(mark && "order" in mark ? [{ id: "column", label: labels.songOrder(mark.order, defs), on: true, onClick: () => {}, testId: "smart-playlist-sort-column" }] : []),
          ]}
        />
      </LibraryModal>
    </>
  );
}

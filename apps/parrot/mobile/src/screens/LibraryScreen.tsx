// The Library tab (PAR-LOOK-01, PAR-NAV-02, PAR-NAV-04, PAR-LIB-06, PAR-LIB-07): no page title, the tab bar names the
// page. The library row of the desktop and the web player brought to the phone: the Albums / Artists / Songs / Genres
// switch, the quiet counts and the Filter and Sort buttons (DRAFT layouts A / B / C, see @space/mobile-shell/library-row),
// then the chosen view. Albums: the grid of album art, newest added first. Artists: each artist, a tap shows their albums.
// Songs: every song by title, a tap plays it and the songs after it. Genres: a tile per family, a tap opens its page (no
// Filter or Sort there). No search here: the bar's centre Search button searches the whole
// library (UX-PHONE-12). Playlists live in their own tab. While the phone is offline, what is not kept on it is greyed
// out and does not play (PAR-OFFL-04).
import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { UNAVAILABLE_LOOK } from "@space/mobile-shell/theme";
import { MobileButton, MobileLibraryLoading, SkyCover, useSkyScroll } from "@space/mobile-shell/components";
import {
  MobileLibraryFilterPicker,
  MobileLibraryHeader,
  MobileLibraryPills,
  MobileLibrarySegmented,
  MobileLibrarySheet,
  MobileLibrarySheetButtons,
  MobileLibrarySheetSection,
  type MobileLibraryCount,
} from "@space/mobile-shell/library-row";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useTranslation } from "@space/mobile-shell/i18n";
import { libraryContent } from "@space/shared/libraryContent";
import { guardRenderItem } from "@space/mobile-shell/render-boundary";
import {
  countParrotLibraryFilters,
  defaultParrotLibraryPrefs,
  formatParrotSongFieldValue,
  namedParrotSongSort,
  parrotArtistPictureThumbKey,
  parrotCoverThumbKey,
  parrotLibraryDecadeOptions,
  parrotLibraryGenreOptions,
  parrotSongFieldBounds,
  parrotSongFieldName,
  parrotSongOrderLabelKey,
  parrotSongRange,
  parrotSongRangeFields,
  parrotSongSortMark,
  parseParrotSongFieldValue,
  shownParrotAlbums,
  shownParrotArtists,
  shownParrotSongs,
  PARROT_LIBRARY_FILTERS,
  PARROT_LIBRARY_SORTS,
  withParrotSongFields,
  buildParrotGenreLibrary,
  type ArtistRow,
  type ParrotAlbumSort,
  type ParrotLibraryContext,
  type ParrotLibraryFilters,
  type ParrotLibraryPrefs,
  type ParrotLibrarySort,
  type ParrotLibraryTab,
  type ParrotSongFieldDef,
  type ParrotSongFieldId,
  type ParrotSongOrder,
  type ParrotSongRange,
  type SongRow,
} from "@space/parrot-core";
import { shellCountKey } from "@space/parrot-core/shell-strings";
import { useSession } from "../state/session";
import { useQuery } from "../state/useQuery";
import { usePlay } from "../state/usePlay";
import { useNowPlaying } from "../state/usePlayerState";
import { usePlaylistEditor } from "../state/playlistEditor";
import { useListeningHistory } from "../state/history";
import { listAlbums, listArtists, listPlaylists, listSongFields, listSongs, type AlbumWithCover, type WithCoverKeys } from "../lib/library";
import { isLikedPlaylist } from "../lib/playlists";
import { PARROT_MASCOT } from "../brand";
import { colors, spacing } from "../theme";
import { ParrotArt } from "./art";
import { AlbumGrid } from "./AlbumGrid";
import { SongListRow, songKeptMark, songRowLinks, songRowNames } from "./SongListRow";
import { useKept, useOfflineReach } from "./kept";
import { EmptyLibrary } from "./EmptyLibrary";
import { GenresView } from "./genres";
import { useGenreIndex } from "../lib/genres";
import { Body, Centered, ErrorText } from "./ui";
import type { RootStack } from "./routes";

/** The library's lists: Albums, Artists, Songs, then Genres (PAR-LIB-07). */
export type LibraryView = ParrotLibraryTab | "genres";

/** Home's "See all" asks for a list, and for albums maybe an order ("Recently added": "recent"). */
export type LibraryRequest = { view: LibraryView; albumSort?: ParrotAlbumSort };

/**
 * Each sort's words in the Sort sheet (the shell's, shared with the desktop and the web player): sort id → key under
 * `shell.library.`. The ids are quoted: a bare `title:` property reads as a hard-coded screen title to the UX-I18N-02
 * check in `tests/i18n-translation-files.test.ts`.
 */
const SORT_LABEL: Record<ParrotLibraryTab, Record<string, string>> = {
  albums: { "recent": "sortRecent", "played": "sortPlayed", "title": "sortTitle", "artist": "sortArtist", "year": "sortYear" },
  artists: { "name": "sortName", "plays": "sortPlays", "albums": "sortAlbumCount", "songs": "sortSongCount" },
  songs: { "title": "sortTitle", "artist": "sortArtist", "album": "sortAlbum", "year": "sortYear", "duration": "sortDuration" },
};

/** The count words of each tab's items ("14 albums"). */
const COUNT_KIND = { albums: "album", artists: "artist", songs: "song" } as const;

type LibraryScreenProps = {
  /** False while another tab shows: the page stays mounted in the tab pager, so it goes back to Albums. */
  active: boolean;
  /** Home's "See all" asks for a list (PAR-HOME-01); each new request object opens that list. */
  viewRequest: LibraryRequest | null;
};

/** A range filter's two boxes as typed, kept apart from the draft so a half-typed "3:" stays (PAR-LIB-08). */
type RangeText = Partial<Record<ParrotSongFieldId, { min: string; max: string }>>;
const rangeTextOf = (ranges: ParrotLibraryFilters["ranges"], defs: readonly ParrotSongFieldDef[]): RangeText =>
  Object.fromEntries(
    Object.entries(ranges ?? {}).map(([field, range]) => {
      const id = field as ParrotSongFieldId;
      const end = (value: number | undefined) => (value === undefined ? "" : formatParrotSongFieldValue(id, value, defs));
      return [id, { min: end(range?.min), max: end(range?.max) }];
    })
  );

/**
 * The phone's Songs sheets offer the number fields: the built-in ones (year, length, BPM) and the user's own number
 * fields (PAR-FIELD-01, PAR-FIELD-02: phone). Dates, choices, yes/no and notes stay on the computer.
 */
const phoneRangeFields = (defs: readonly ParrotSongFieldDef[]) => parrotSongRangeFields(defs.filter((def) => def.kind === "number"));

/**
 * The phone's number sorts with no named line in the Sort sheet (PAR-LIB-08: no columns to click on the phone): each
 * number field's other direction ("Release year (oldest first)", "Shortest first"), and both directions of BPM and of
 * each of the user's number fields.
 */
const extraSongOrders = (defs: readonly ParrotSongFieldDef[]): ParrotSongOrder[] =>
  phoneRangeFields(defs).flatMap((field) => (["asc", "desc"] as const).map((dir) => ({ field, dir })).filter((order) => !namedParrotSongSort(order)));

type Sheet = "filter" | "sort" | null;

export const LibraryScreen = ({ active, viewRequest }: LibraryScreenProps) => {
  const { library, reloadLibrary, localChanges } = useSession();
  const { t, i18n } = useTranslation();
  const [view, setView] = useState<LibraryView>(viewRequest?.view ?? "albums");
  const [prefs, setPrefs] = useState<ParrotLibraryPrefs>(() => withAlbumSort(defaultParrotLibraryPrefs(), viewRequest?.albumSort));
  const [sheet, setSheet] = useState<Sheet>(null);
  const [draft, setDraft] = useState<ParrotLibraryFilters>({});
  const [rangeText, setRangeText] = useState<RangeText>({});
  // The list whose filters and sort the sheets show; Genres has none (PAR-LIB-07) and reads the Albums one.
  const tab: ParrotLibraryTab = view === "genres" ? "albums" : view;
  const genreIndex = useGenreIndex();
  // The Library tab itself always opens on Albums; only Home's "See all" picks another list or order.
  useEffect(() => {
    if (active) return;
    setView("albums");
    setSheet(null);
  }, [active]);
  useEffect(() => {
    if (!viewRequest) return;
    setView(viewRequest.view);
    setPrefs((current) => withAlbumSort(current, viewRequest.albumSort));
  }, [viewRequest]);
  // An empty library shows the empty-library screen instead of the row over an empty list (PAR-EMPTY-01).
  const version = library.status === "ready" ? library.version : -1;
  const albums = useQuery(() => (version < 0 ? Promise.resolve(null) : listAlbums()), [version]);
  const artists = useQuery(() => (version < 0 ? Promise.resolve(null) : listArtists()), [version]);
  // PAR-FIELD-01, PAR-FIELD-02: each song with its tempo and its values in the user's fields.
  const songs = useQuery(
    () => (version < 0 ? Promise.resolve(null) : Promise.all([listSongs(), listSongFields()]).then(([rows, fields]) => ({ rows: withParrotSongFields(rows, fields), defs: fields.defs }))),
    [version]
  );
  const songRows = songs.data?.rows;
  const songFields = useMemo(() => songs.data?.defs ?? [], [songs.data]);
  const playlists = useQuery(() => (version < 0 ? Promise.resolve([]) : listPlaylists()), [version, localChanges]);
  const history = useListeningHistory();
  const context = useMemo<ParrotLibraryContext>(
    () => ({
      albums: albums.data ?? [],
      songs: songRows ?? [],
      history,
      likedSongIds: new Set(playlists.data?.find((playlist) => isLikedPlaylist(playlist.id))?.trackIds ?? []),
      genreIndex,
      songFields,
    }),
    [albums.data, songRows, history, playlists.data, genreIndex, songFields]
  );
  // The Genres tab's tree, built only while it shows (PAR-LIB-07).
  const genreLibrary = useMemo(
    () => (view === "genres" ? buildParrotGenreLibrary(albums.data ?? [], songRows ?? [], genreIndex) : null),
    [view, albums.data, songRows, genreIndex]
  );
  const shownAlbums = useMemo(() => shownParrotAlbums(albums.data ?? [], prefs.albums, context), [albums.data, prefs.albums, context]);
  const shownArtists = useMemo(() => shownParrotArtists(artists.data ?? [], prefs.artists, context), [artists.data, prefs.artists, context]);
  const shownSongs = useMemo(() => shownParrotSongs(songRows ?? [], prefs.songs, context), [songRows, prefs.songs, context]);
  // The picks a list offers: only a list with two or more choices shows (UX-LIB-01).
  const genres = useMemo(() => parrotLibraryGenreOptions(tab, context), [tab, context]);
  const decades = useMemo(() => parrotLibraryDecadeOptions(tab, context), [tab, context]);
  // Songs: each number field's lowest and highest value, the range boxes' hints (PAR-LIB-08).
  const rangeBounds = useMemo(
    () => Object.fromEntries(phoneRangeFields(songFields).map((field) => [field, parrotSongFieldBounds(songRows ?? [], field)])) as Partial<Record<ParrotSongFieldId, { min: number; max: number } | null>>,
    [songRows, songFields]
  );

  if (library.status === "error") {
    return (
      <Centered>
        <ErrorText>{t("parrot.library.openFailed", { error: library.error })}</ErrorText>
        <MobileButton label={t("parrot.library.tryAgain")} onPress={() => void reloadLibrary()} />
      </Centered>
    );
  }
  if (library.status === "missing") return <EmptyLibrary />;
  // The empty library only once the albums of the library open now are read (UX-WAIT-04).
  const content = libraryContent({
    itemCount: library.status === "ready" ? (albums.data?.length ?? 0) : 0,
    settled: library.status === "ready" && albums.answered,
  });
  if (content === "loading") return <MobileLibraryLoading app="parrot" source={PARROT_MASCOT} label={t("parrot.library.loading")} />;
  if (content === "empty") return <EmptyLibrary />;

  const tabPrefs = prefs[tab];
  // Genres has nothing to filter or sort: its counts are the library's (PAR-LIB-07).
  const filterCount = view === "genres" ? 0 : countParrotLibraryFilters(tabPrefs.filters);
  const setTab = <T extends ParrotLibraryTab>(tab: T, next: Partial<ParrotLibraryPrefs[T]>) =>
    setPrefs((current) => ({ ...current, [tab]: { ...current[tab], ...next } }));
  const setFilters = (filters: ParrotLibraryFilters) => setTab(tab, { filters });
  const countText = (kind: "album" | "song" | "artist", n: number) => t(`shell.${shellCountKey(i18n.language, kind, n)}`, { n });
  const totals = { albums: albums.data?.length ?? 0, artists: artists.data?.length ?? 0, songs: songRows?.length ?? 0 };
  const shownCount = tab === "albums" ? shownAlbums.length : tab === "artists" ? shownArtists.length : shownSongs.length;
  // PAR-LIB-06: the quiet counts; with a filter on, how many of the open tab's are shown.
  const counts: MobileLibraryCount[] =
    filterCount > 0
      ? [{ n: shownCount, text: t("shell.library.shownOf", { shown: shownCount, total: countText(COUNT_KIND[tab], totals[tab]) }) }]
      : (["albums", "songs", "artists"] as const).map((tab) => ({ n: totals[tab], text: countText(COUNT_KIND[tab], totals[tab]) }));
  // Songs: a range filter for each number field some song has a value for, or that is on (PAR-LIB-08).
  const rangeFields = view === "songs" ? phoneRangeFields(songFields).filter((field) => rangeBounds[field] || tabPrefs.filters.ranges?.[field]) : [];
  const typed = (field: ParrotSongFieldId, end: "min" | "max") => parseParrotSongFieldValue(field, rangeText[field]?.[end] ?? "", songFields);
  const fieldName = (field: ParrotSongFieldId) => parrotSongFieldName(field, songFields, (key) => t(`shell.${key}`));
  const rangeInvalid = rangeFields.some((field) => typed(field, "min") === null || typed(field, "max") === null);
  const openFilter = () => {
    setDraft(tabPrefs.filters);
    setRangeText(rangeTextOf(tabPrefs.filters.ranges, songFields));
    setSheet("filter");
  };
  const apply = () => {
    const { ranges: _ranges, ...rest } = draft;
    const ranges: Partial<Record<ParrotSongFieldId, ParrotSongRange>> = {};
    for (const field of rangeFields) {
      const range = parrotSongRange(typed(field, "min") ?? undefined, typed(field, "max") ?? undefined);
      if (range) ranges[field] = range;
    }
    setFilters(Object.keys(ranges).length > 0 ? { ...rest, ranges } : rest);
    setSheet(null);
  };
  const allowed: readonly string[] = PARROT_LIBRARY_FILTERS[tab];
  const flags = (["liked", "lyrics", "lossless"] as const).filter((flag) => allowed.includes(flag));
  // Songs: the named sort running, or the extra number order picked (PAR-LIB-08).
  const mark = view === "songs" ? parrotSongSortMark(prefs.songs) : { sort: tabPrefs.sort };
  const pickSort = (sort: ParrotLibrarySort) =>
    setPrefs((current) => {
      const { order: _order, ...rest } = current[tab];
      return { ...current, [tab]: { ...rest, sort } };
    });
  const orderLabel = (order: ParrotSongOrder) => t(`shell.${parrotSongOrderLabelKey(order, songFields)}`, { sort: fieldName(order.field) });
  const sortSection = (
    <MobileLibrarySheetSection label={t("shell.library.sortHeading")} testID="library-sort-section">
      <MobileLibraryPills
        pills={[
          ...(PARROT_LIBRARY_SORTS[tab] as readonly ParrotLibrarySort[]).map((sort) => ({
            id: sort,
            label: t(`shell.library.${SORT_LABEL[tab][sort]}`),
            on: "sort" in mark && mark.sort === sort,
            onPress: () => pickSort(sort),
            testID: `library-sort-${sort}`,
          })),
          ...(view === "songs" ? extraSongOrders(songFields) : []).map((order) => ({
            id: `${order.field}-${order.dir}`,
            label: orderLabel(order),
            on: "order" in mark && mark.order.field === order.field && mark.order.dir === order.dir,
            onPress: () => setTab("songs", { order }),
            testID: `library-sort-${order.field}-${order.dir}`,
          })),
        ]}
      />
    </MobileLibrarySheetSection>
  );
  const more = (count: number) => t("parrot.library.more", { count });
  const switcher = (
    <MobileLibrarySegmented
      options={[
        { id: "albums", label: t("parrot.library.view.albums"), testID: "library-tab-albums" },
        { id: "artists", label: t("parrot.library.view.artists"), testID: "library-tab-artists" },
        { id: "songs", label: t("parrot.library.view.songs"), testID: "library-tab-songs" },
        { id: "genres", label: t("shell.library.genres"), testID: "library-tab-genres" },
      ]}
      value={view}
      onChange={setView}
    />
  );
  const header = (
    <View style={styles.head}>
      <MobileLibraryHeader
        switcher={switcher}
        counts={counts}
        filterCount={filterCount}
        tools={view !== "genres"}
        filterDisabled={genres.length < 2 && decades.length < 2 && flags.length === 0 && rangeFields.length === 0}
        onOpenFilter={openFilter}
        onOpenSort={() => setSheet("sort")}
        onClear={() => setFilters({})}
        labels={{
          filter: t("shell.library.filter"),
          sort: t("shell.library.sort"),
          clear: t("shell.library.clearFilters"),
          filterActive: (count) => t("parrot.library.filterOn", { count }),
        }}
      />
    </View>
  );
  return (
    <View style={{ flex: 1 }}>
      {header}
      {view === "genres" ? (
        <GenresView genres={genreLibrary} albums={albums.data ?? []} loading={albums.loading || songs.loading} />
      ) : view === "albums" ? (
        <AlbumsView albums={shownAlbums} loading={albums.loading} />
      ) : view === "artists" ? (
        <ArtistsView artists={shownArtists} loading={artists.loading} />
      ) : (
        <SongsView songs={shownSongs} loading={songs.loading} error={songs.error} />
      )}
      <MobileLibrarySheet
        visible={sheet === "filter"}
        onClose={() => setSheet(null)}
        title={t("shell.library.filter")}
        testID="library-filter-sheet"
        footer={
          <MobileLibrarySheetButtons
            secondary={{
              label: t("shell.library.filterReset"),
              onPress: () => {
                setDraft({});
                setRangeText({});
              },
              testID: "library-filter-reset",
            }}
            primary={{ label: t("shell.library.filterApply"), onPress: apply, disabled: rangeInvalid, testID: "library-filter-apply" }}
          />
        }
      >
        {genres.length >= 2 ? (
          <MobileLibrarySheetSection label={t("shell.library.filterGenre")} testID="library-filter-genre">
            <MobileLibraryFilterPicker
              options={genres.map((genre) => ({ value: genre, label: genre }))}
              selected={draft.genre ? [draft.genre] : []}
              onChange={(next) => setDraft({ ...draft, genre: next[0] })}
              single
              searchPlaceholder={t("parrot.library.searchGenres")}
              emptyText={t("parrot.library.noMatch")}
              moreLabel={more}
              testID="library-genre-picker"
            />
          </MobileLibrarySheetSection>
        ) : null}
        {decades.length >= 2 ? (
          <MobileLibrarySheetSection label={t("shell.library.filterDecade")} testID="library-filter-decade">
            <MobileLibraryFilterPicker
              options={decades.map((decade) => ({ value: String(decade), label: t("shell.library.decade", { decade }) }))}
              selected={draft.decade !== undefined ? [String(draft.decade)] : []}
              onChange={(next) => setDraft({ ...draft, decade: next[0] ? Number(next[0]) : undefined })}
              single
              searchPlaceholder={t("parrot.library.searchGenres")}
              emptyText={t("parrot.library.noMatch")}
              moreLabel={more}
              testID="library-decade-picker"
            />
          </MobileLibrarySheetSection>
        ) : null}
        {flags.length > 0 ? (
          <MobileLibrarySheetSection label={t("shell.library.filterShowOnly")} testID="library-filter-flags">
            <MobileLibraryPills
              pills={flags.map((flag) => ({
                id: flag,
                label: t(`shell.library.filter${flag[0]!.toUpperCase()}${flag.slice(1)}`),
                on: !!draft[flag],
                onPress: () => setDraft({ ...draft, [flag]: draft[flag] ? undefined : true }),
                testID: `library-flag-${flag}`,
              }))}
            />
          </MobileLibrarySheetSection>
        ) : null}
        {rangeFields.map((field) => (
          <MobileLibrarySheetSection key={field} label={fieldName(field)} testID={`library-filter-range-${field}`}>
            <View style={styles.range}>
              {(["min", "max"] as const).map((end) => {
                const bound = rangeBounds[field]?.[end];
                const label = t(end === "min" ? "shell.library.rangeFrom" : "shell.library.rangeTo");
                const invalid = typed(field, end) === null;
                return (
                  <View key={end} style={styles.rangeEnd}>
                    <Text style={styles.rangeLabel}>{label}</Text>
                    <TextInput
                      value={rangeText[field]?.[end] ?? ""}
                      onChangeText={(text) => setRangeText((now) => ({ ...now, [field]: { min: now[field]?.min ?? "", max: now[field]?.max ?? "", [end]: text } }))}
                      placeholder={bound === undefined ? undefined : formatParrotSongFieldValue(field, bound, songFields)}
                      placeholderTextColor={colors.textMuted}
                      keyboardType={field === "duration" || field.startsWith("f:") ? "numbers-and-punctuation" : "number-pad"}
                      accessibilityLabel={`${fieldName(field)} ${label}`}
                      autoCorrect={false}
                      style={[styles.rangeInput, invalid && styles.rangeInvalid]}
                      testID={`library-range-${field}-${end}`}
                    />
                  </View>
                );
              })}
            </View>
          </MobileLibrarySheetSection>
        ))}
      </MobileLibrarySheet>
      <MobileLibrarySheet
        visible={sheet === "sort"}
        onClose={() => setSheet(null)}
        title={t("shell.library.sort")}
        testID="library-sort-sheet"
        footer={<MobileLibrarySheetButtons primary={{ label: t("shell.library.sortDone"), onPress: () => setSheet(null), testID: "library-sort-done" }} />}
      >
        {sortSection}
      </MobileLibrarySheet>
    </View>
  );
};

/** Home's "Recently added" "See all" (PAR-HOME-01) opens Albums in that order; the other album orders map one to one. */
const withAlbumSort = (prefs: ParrotLibraryPrefs, sort: ParrotAlbumSort | undefined): ParrotLibraryPrefs =>
  sort ? { ...prefs, albums: { ...prefs.albums, sort } } : prefs;

const AlbumsView = ({ albums, loading }: { albums: AlbumWithCover[]; loading: boolean }) => {
  const { reloadLibrary } = useSession();
  const { t } = useTranslation();
  const reach = useOfflineReach();
  return (
    <AlbumGrid
      albums={albums}
      loading={loading}
      empty={t("parrot.library.noAlbums")}
      unavailable={reach ? (album) => !reach.album(album.id) : undefined}
      onRefresh={() => void reloadLibrary()}
    />
  );
};

const ArtistsView = ({ artists, loading }: { artists: ArtistRow[]; loading: boolean }) => {
  const { t } = useTranslation();
  const navigation = useNavigation<NativeStackNavigationProp<RootStack>>();
  const reach = useOfflineReach();
  const skyScroll = useSkyScroll();
  return (
    <FlatList
      contentContainerStyle={styles.list}
      data={artists}
      keyExtractor={(artist) => artist.id}
      {...skyScroll}
      ListEmptyComponent={loading ? <ActivityIndicator color={colors.accent} /> : <Body muted>{t("parrot.library.noArtists")}</Body>}
      renderItem={guardRenderItem("artist-row", ({ item }) => {
        const meta = `${t("parrot.library.albums", { count: item.albumCount })} · ${t("parrot.library.songs", { count: item.trackCount })}`;
        const unavailable = reach ? !reach.artist(item.id) : false;
        return (
          <Pressable
            testID="artist-row"
            accessibilityRole="button"
            accessibilityLabel={`${item.name}, ${meta}`}
            accessibilityState={{ disabled: unavailable }}
            disabled={unavailable}
            onPress={() => navigation.navigate("Artist", { artistId: item.id, name: item.name })}
            style={({ pressed }) => [styles.artist, pressed && { opacity: 0.7 }]}
          >
            <View testID="artist-row-content" style={[styles.artistContent, unavailable && UNAVAILABLE_LOOK]}>
              <SkyCover>
                <ParrotArt seed={item.id} size={52} radius={26} coverKey={parrotArtistPictureThumbKey(item)} />
              </SkyCover>
              <View style={{ flex: 1 }}>
                <Text style={styles.name} numberOfLines={1}>
                  {item.name}
                </Text>
                <Text style={styles.count} numberOfLines={1}>
                  {meta}
                </Text>
              </View>
            </View>
          </Pressable>
        );
      })}
    />
  );
};

const SongsView = ({ songs, loading, error: readError }: { songs: Array<WithCoverKeys<SongRow>>; loading: boolean; error: string | null }) => {
  const { t } = useTranslation();
  const { play, queue, starting, error } = usePlay();
  const now = useNowPlaying();
  const skyScroll = useSkyScroll();
  const editor = usePlaylistEditor();
  const reach = useOfflineReach();
  const kept = useKept();
  const navigation = useNavigation<NativeStackNavigationProp<RootStack>>();
  return (
    <FlatList
      contentContainerStyle={styles.list}
      data={songs}
      keyExtractor={(song) => song.id}
      {...skyScroll}
      ListHeaderComponent={
        error || readError ? (
          <View>
            {error ? <ErrorText>{error}</ErrorText> : null}
            {readError ? <ErrorText>{readError}</ErrorText> : null}
          </View>
        ) : undefined
      }
      ListEmptyComponent={loading ? <ActivityIndicator color={colors.accent} /> : <Body muted>{t("parrot.library.noSongs")}</Body>}
      renderItem={guardRenderItem("song-row", ({ item, index }) => (
        <SongListRow
          lead={<ParrotArt seed={item.albumId} coverKey={parrotCoverThumbKey(item)} size={40} radius={6} />}
          title={item.title}
          names={songRowNames(item, navigation)}
          durationMs={item.durationMs}
          playing={now?.trackId === item.id ? { animated: now.playing } : null}
          starting={starting === item.id}
          disabled={starting !== null}
          unavailable={reach ? !reach.song(item.id) : false}
          accessibilityLabel={t(now?.trackId === item.id && now.playing ? "parrot.album.pause" : "parrot.album.play", { title: item.title })}
          onPress={() => void play(songs, index)}
          onMore={() => editor.openSong({ id: item.id, title: item.title }, undefined, { onPlayNext: () => queue([item], "next"), onAddToQueue: () => queue([item], "end"), ...songRowLinks(item, navigation) })}
          moreLabel={t("shell.song.more", { title: item.title })}
          kept={songKeptMark(kept, item.id, t)}
        />
      ))}
    />
  );
};

const styles = StyleSheet.create({
  head: { paddingTop: spacing.md, paddingBottom: spacing.sm, paddingHorizontal: spacing.lg },
  list: { padding: spacing.lg, gap: spacing.xs },
  count: { color: colors.textMuted, fontSize: 13 },
  artist: { paddingVertical: spacing.sm, minHeight: 64 },
  artistContent: { flex: 1, flexDirection: "row", alignItems: "center", gap: spacing.md },
  name: { color: colors.text, fontSize: 16, fontWeight: "600" },
  range: { flexDirection: "row", gap: spacing.md },
  rangeEnd: { flex: 1, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  rangeLabel: { color: colors.textMuted, fontSize: 14 },
  rangeInput: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    color: colors.text,
    paddingHorizontal: 12,
    fontSize: 15,
    fontVariant: ["tabular-nums"],
  },
  rangeInvalid: { borderColor: colors.danger },
});

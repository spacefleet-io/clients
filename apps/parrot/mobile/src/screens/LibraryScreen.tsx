// The Library tab (PAR-LOOK-01, PAR-NAV-02, PAR-NAV-04, PAR-LIB-06, PAR-LIB-07): no page title, the tab bar names the
// page. The library row of the desktop and the web player brought to the phone: the Albums / Artists / Songs / Genres
// switch, the quiet counts and the Filter and Sort buttons (DRAFT layouts A / B / C, see @space/mobile-shell/library-row),
// then the chosen view. Albums: the grid of album art, newest added first. Artists: each artist, a tap shows their albums.
// Songs: every song by title, a tap plays it and the songs after it. Genres: a tile per family, a tap opens its page (no
// Filter or Sort there). No search here: the bar's centre Search button searches the whole
// library (UX-PHONE-12). Playlists live in their own tab. While the phone is offline, what is not kept on it is greyed
// out and does not play (PAR-OFFL-04).
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { UNAVAILABLE_LOOK } from "@space/mobile-shell/theme";
import { MobileButton, MobileLibraryLoading, SkyCover, useSkyScroll } from "@space/mobile-shell/components";
import {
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
  parrotArtistPictureThumbKey,
  parrotCoverThumbKey,
  parrotSmartPlaylistName,
  parrotSongFieldName,
  parrotSongOrderLabelKey,
  parrotSongSortMark,
  shownParrotAlbums,
  shownParrotArtists,
  shownParrotSongs,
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
  type ParrotSongFieldId,
  type ParrotSongOrder,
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
import { loadLibraryPrefs, readLibraryPrefs, saveLibraryPrefs, withoutGoneFieldPicks } from "../lib/libraryPrefs";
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
import { extraSongOrders, hasLibraryFilterOptions, LibraryFilterSheet, libraryFilterOptions } from "./LibraryFilterSheet";
import { fixedRowHeight, useFixedRowLayout } from "./listLayout";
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

type Sheet = "filter" | "sort" | null;

export const LibraryScreen = ({ active, viewRequest }: LibraryScreenProps) => {
  const { library, reloadLibrary, localChanges } = useSession();
  const { t, i18n } = useTranslation();
  const [view, setView] = useState<LibraryView>(viewRequest?.view ?? "albums");
  // PAR-LIB-06: the picks are this phone's last ones, read before the rows show and stored on each change.
  const [prefs, setPrefs] = useState<ParrotLibraryPrefs>(() => withAlbumSort(readLibraryPrefs() ?? defaultParrotLibraryPrefs(), viewRequest?.albumSort));
  const [prefsLoaded, setPrefsLoaded] = useState(() => readLibraryPrefs() !== null);
  // Home's "See all" order asked for before the stored picks are read, applied over them once read.
  const requestedAlbumSort = useRef(viewRequest?.albumSort);
  const [sheet, setSheet] = useState<Sheet>(null);
  const editor = usePlaylistEditor();
  const navigation = useNavigation<NativeStackNavigationProp<RootStack>>();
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
    requestedAlbumSort.current = viewRequest.albumSort;
    setView(viewRequest.view);
    setPrefs((current) => withAlbumSort(current, viewRequest.albumSort));
  }, [viewRequest]);
  useEffect(() => {
    if (prefsLoaded) return;
    let live = true;
    void loadLibraryPrefs().then((stored) => {
      if (!live) return;
      setPrefs(withAlbumSort(stored, requestedAlbumSort.current));
      setPrefsLoaded(true);
    });
    return () => {
      live = false;
    };
  }, [prefsLoaded]);
  useEffect(() => {
    if (prefsLoaded) void saveLibraryPrefs(prefs);
  }, [prefs, prefsLoaded]);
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
  // A remembered pick on a field deleted since (on this phone or another device) goes, and the rest stays (PAR-LIB-06);
  // only once the library's songs and fields are read, so a library still opening drops nothing.
  useEffect(() => {
    if (!prefsLoaded || !songRows?.length) return;
    const known = withoutGoneFieldPicks(prefs, songFields);
    if (known) setPrefs(known);
  }, [prefsLoaded, prefs, songRows, songFields]);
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
  // Sort and filter always order the WHOLE library; the list only decides which of the rows it draws (PAR-PERF-01).
  const shownSongs = useMemo(() => {
    const started = performance.now();
    const shown = shownParrotSongs(songRows ?? [], prefs.songs, context);
    if (songRows) console.log(`[parrot-library] songs shown n=${shown.length} of=${songRows.length} sort=${JSON.stringify(prefs.songs.order ?? prefs.songs.sort)} ms=${Math.round(performance.now() - started)}`);
    return shown;
  }, [songRows, prefs.songs, context]);
  // What the open list's Filter sheet offers (UX-LIB-01, PAR-LIB-08).
  const filterOptions = useMemo(() => libraryFilterOptions(tab, context, prefs[tab].filters), [tab, context, prefs]);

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
  if (content === "loading" || !prefsLoaded) return <MobileLibraryLoading app="parrot" source={PARROT_MASCOT} label={t("parrot.library.loading")} />;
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
  const fieldName = (field: ParrotSongFieldId) => parrotSongFieldName(field, songFields, (key) => t(`shell.${key}`));
  // PAR-PL-07: the filtered Songs list saved as a playlist that keeps itself up to date, named after its filters; its
  // page opens once saved.
  const saveAsPlaylist =
    view === "songs" && filterCount > 0
      ? {
          label: t("shell.playlists.saveAsPlaylist"),
          testID: "library-save-playlist",
          onPress: () =>
            editor.saveSmart(prefs.songs.filters, parrotSmartPlaylistName(prefs.songs.filters, songFields, (key, vars) => t(`shell.${key}`, vars)), (playlistId, name) =>
              navigation.navigate("Playlist", { playlistId, name })
            ),
        }
      : undefined;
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
        filterDisabled={!hasLibraryFilterOptions(filterOptions)}
        onOpenFilter={() => setSheet("filter")}
        onOpenSort={() => setSheet("sort")}
        onClear={() => setFilters({})}
        filteredAction={saveAsPlaylist}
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
      <LibraryFilterSheet
        visible={sheet === "filter"}
        onClose={() => setSheet(null)}
        title={t("shell.library.filter")}
        testID="library-filter-sheet"
        filters={tabPrefs.filters}
        options={filterOptions}
        songFields={songFields}
        onApply={(filters) => {
          setFilters(filters);
          setSheet(null);
        }}
      />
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
  const { fontScale } = useWindowDimensions();
  const rowHeight = fixedRowHeight({ picture: 52, padY: spacing.sm, fontSizes: [ARTIST_NAME_SIZE, COUNT_SIZE], fontScale });
  const { list } = useFixedRowLayout({ rowHeight, paddingTop: spacing.lg });
  return (
    <FlatList
      contentContainerStyle={styles.list}
      data={artists}
      keyExtractor={(artist) => artist.id}
      {...list}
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
            style={({ pressed }) => [styles.artist, { height: rowHeight }, pressed && { opacity: 0.7 }]}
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
  const { fontScale } = useWindowDimensions();
  const rowHeight = fixedRowHeight({ picture: 40, padY: spacing.md, fontSizes: [16, 13], fontScale });
  const { list, onHeaderLayout } = useFixedRowLayout({ rowHeight, paddingTop: spacing.lg });
  const headed = !!(error || readError);
  return (
    <FlatList
      contentContainerStyle={styles.list}
      data={songs}
      keyExtractor={(song) => song.id}
      {...list}
      {...skyScroll}
      ListHeaderComponent={
        <View onLayout={onHeaderLayout} style={headed && styles.header}>
          {error ? <ErrorText>{error}</ErrorText> : null}
          {readError ? <ErrorText>{readError}</ErrorText> : null}
        </View>
      }
      ListEmptyComponent={loading ? <ActivityIndicator color={colors.accent} /> : <Body muted>{t("parrot.library.noSongs")}</Body>}
      renderItem={guardRenderItem("song-row", ({ item, index }) => (
        <SongListRow
          height={rowHeight}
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

const ARTIST_NAME_SIZE = 16;
const COUNT_SIZE = 13;

const styles = StyleSheet.create({
  head: { paddingTop: spacing.md, paddingBottom: spacing.sm, paddingHorizontal: spacing.lg },
  // No `gap`: rows sit apart by the long list's separator (listLayout.tsx).
  list: { padding: spacing.lg },
  header: { paddingBottom: spacing.xs },
  count: { color: colors.textMuted, fontSize: COUNT_SIZE },
  artist: { paddingVertical: spacing.sm, minHeight: 64 },
  artistContent: { flex: 1, flexDirection: "row", alignItems: "center", gap: spacing.md },
  name: { color: colors.text, fontSize: ARTIST_NAME_SIZE, fontWeight: "600" },
});

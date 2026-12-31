// One playlist's songs in its order (opened from the Playlists tab or chip): a tap plays the list from that song on.
// A song's sheet takes it out of the playlist; the title row keeps it on this phone (PAR-OFFL-01), "Liked songs"
// included, and its "…" opens the actions sheet to rename it, sort it or, last and in red, delete it after asking
// (PAR-PL-02); on "Liked songs" the "…" holds only Sort. The Sort sheet offers the playlist's own order first, then the
// Songs tab's sorts; the pick is not remembered, and a tap, a song's Remove and its queue actions follow the order shown
// (PAR-LIB-08). Under the title, its tags as chips (✕ takes one off) and "＋ Tag", which opens the tag picker
// (PAR-PL-06); "Liked songs" can carry tags too. A playlist that keeps filters (PAR-PL-07) says it updates itself, works
// its songs out on every read (newest added first, or the sort picked here, not saved), offers no Remove on a song and
// offers "Change filters" and "Sort" in its "…".
import React, { useMemo, useState } from "react";
import { ActivityIndicator, FlatList, StyleSheet, useWindowDimensions, View } from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { ArrowUpDown, Ellipsis, ListFilter, Pencil, Trash2 } from "lucide-react-native";
import { useTranslation } from "@space/mobile-shell/i18n";
import { MobileIconButton, MobileKeepButton } from "@space/mobile-shell/components";
import { useAppRefreshScroll } from "@space/mobile-shell/pull-to-refresh";
import { guardRenderItem } from "@space/mobile-shell/render-boundary";
import {
  isSmartPlaylist,
  parrotCoverThumbKey,
  withParrotSongFields,
  type ParrotLibraryFilters,
  type ParrotSmartPlaylistSort,
} from "@space/parrot-core";
import { useSession } from "../state/session";
import { useQuery } from "../state/useQuery";
import { usePlay } from "../state/usePlay";
import { useNowPlaying } from "../state/usePlayerState";
import { usePlaylistEditor } from "../state/playlistEditor";
import { PlaylistTagChips } from "../state/playlistTags";
import { listPlaylistSongs, listSongFields, listSongs, playlistExists } from "../lib/library";
import { useGenreIndex } from "../lib/genres";
import { isLikedPlaylist } from "../lib/playlists";
import { colors, spacing } from "../theme";
import { ParrotArt } from "./art";
import { SongListRow, songKeptMark, songRowLinks, songRowNames } from "./SongListRow";
import { KeptLine, useKept, useOfflineReach } from "./kept";
import { Body, ErrorText, PageTitle } from "./ui";
import { LibraryFilterSheet, libraryFilterOptions } from "./LibraryFilterSheet";
import { PageBackButton, usePageBottom, usePageTop } from "./pageBack";
import { ParrotSky } from "./sky";
import { SongSortSheet, usePageSongSort } from "./SongSortSheet";
import { fixedRowHeight, useFixedRowLayout } from "./listLayout";
import type { RootStack } from "./routes";
import { PlaylistGoneBack } from "./subjectGone";

export const PlaylistScreen = ({ route, navigation }: NativeStackScreenProps<RootStack, "Playlist">) => {
  const { playlistId } = route.params;
  const { t } = useTranslation();
  const { library, localChanges } = useSession();
  const editor = usePlaylistEditor();
  const version = library.status === "ready" ? library.version : -1;
  const saved = editor.playlists.find((playlist) => playlist.id === playlistId);
  // PAR-PL-07: the filters it keeps, when it keeps itself up to date.
  const filters = saved && isSmartPlaylist(saved) ? saved.filters : null;
  const [sorted, setSorted] = useState<ParrotSmartPlaylistSort | null>(null);
  const [sheet, setSheet] = useState<"filter" | "sort" | null>(null);
  // A song added or taken out shows at once, before the server has the change (PAR-PL-03). A playlist that keeps filters
  // is read in the order picked; a playlist's own songs are sorted here, below.
  const smartSort = filters ? sorted : null;
  const songs = useQuery(() => listPlaylistSongs(playlistId, smartSort).catch(() => []), [playlistId, version, localChanges, smartSort, filters]);
  const { play, queue, starting, error } = usePlay();
  const now = useNowPlaying();
  const skyScroll = useAppRefreshScroll();
  // The title row brings its own top padding.
  const top = usePageTop() - spacing.md;
  const bottom = usePageBottom();
  // A playlist can hold the whole library: one height for every row lets the list draw only those near the screen (PAR-PERF-01).
  const { fontScale } = useWindowDimensions();
  const rowHeight = fixedRowHeight({ picture: 40, padY: spacing.md, fontSizes: [16, 13], fontScale });
  const { list: rows, onHeaderLayout } = useFixedRowLayout({ rowHeight, paddingTop: top });
  const liked = isLikedPlaylist(playlistId);
  // UX-CRASH-02: whether the open library still stores this playlist ("Liked songs" is never asked). A failed read
  // leaves `data` null: no answer, never "gone".
  const stored = useQuery(
    () => (liked || library.status !== "ready" ? Promise.resolve(null) : playlistExists(playlistId)),
    [playlistId, liked, version, localChanges]
  );
  // PAR-LIB-08: a playlist's own songs in the order picked in its Sort sheet; each keeps its place in the playlist, which
  // a song's Remove names. A playlist that keeps filters is sorted as its songs are worked out.
  const pageSort = usePageSongSort(sorted, !filters && (sheet === "sort" || sorted !== null));
  const entries = (songs.data ?? []).map((song, position) => ({ song, position }));
  const shown = filters ? entries : pageSort.sort(entries, (entry) => entry.song.id, (entry) => entry.song);
  const list = shown.map((entry) => entry.song);
  const kept = useKept();
  const reach = useOfflineReach();
  // The name as saved now: a rename on this page shows at once.
  const name = saved?.name ?? route.params.name;
  const playlist = { id: playlistId, name };
  const sheets = { open: sheet, close: () => setSheet(null) };
  const sortAction = { id: "sort", label: t("shell.library.sort"), icon: ArrowUpDown, onSelect: () => setSheet("sort"), testID: "playlist-menu-sort" };
  // "Liked songs" is never renamed or deleted: its "…" holds only Sort.
  const openMenu = () =>
    editor.openActions(
      liked ? t("shell.playlists.liked") : name,
      liked
        ? [sortAction]
        : [
            { id: "rename", label: t("shell.playlists.rename"), icon: Pencil, onSelect: () => editor.renamePlaylist(playlist), testID: "playlist-menu-rename" },
            ...(filters
              ? [{ id: "filters", label: t("shell.playlists.changeFilters"), icon: ListFilter, onSelect: () => setSheet("filter"), testID: "playlist-menu-change-filters" }]
              : []),
            sortAction,
            {
              id: "delete",
              label: t("shell.playlists.delete"),
              icon: Trash2,
              destructive: true,
              onSelect: () => editor.deletePlaylist(playlist, () => navigation.goBack()),
              testID: "playlist-menu-delete",
            },
          ],
      "playlist-menu"
    );
  return (
    <ParrotSky>
      {/* UX-CRASH-02: deleted on another device, it leaves the playlists the editor lists; "Liked songs" never does. */}
      {liked ? null : <PlaylistGoneBack listed={saved !== undefined} stored={stored.error ? null : (stored.data ?? null)} />}
      <FlatList
        contentContainerStyle={[styles.list, { paddingTop: top, paddingBottom: spacing.xl + bottom }]}
        data={list}
        keyExtractor={(song, index) => `${song.id}:${index}`}
        {...rows}
        {...skyScroll}
        ListHeaderComponent={
          <View onLayout={onHeaderLayout} style={styles.header}>
            <PageTitle
              title={liked ? t("shell.playlists.liked") : name}
              actions={
                <>
                  <MobileKeepButton testID="playlist-keep" state={kept.state("playlist", playlistId)} onPress={() => editor.toggleKeep("playlist", playlistId)} />
                  <MobileIconButton testID="playlist-more" label={t("shell.card.more")} onPress={openMenu}>
                    <Ellipsis size={22} color={colors.text} />
                  </MobileIconButton>
                </>
              }
            />
            <KeptLine kind="playlist" id={playlistId} kept={kept} />
            {filters ? (
              <View testID="playlist-smart">
                <Body muted>{t("shell.playlists.updatesItself")}</Body>
              </View>
            ) : null}
            <PlaylistTagChips playlist={{ id: playlistId, name: liked ? t("shell.playlists.liked") : name }} />
            {error ? <ErrorText>{error}</ErrorText> : null}
          </View>
        }
        ListEmptyComponent={
          songs.loading ? (
            <ActivityIndicator color={colors.accent} />
          ) : (
            <Body muted>{liked ? t("parrot.playlists.likedEmpty") : filters ? t("shell.playlists.smartEmpty") : t("shell.playlists.emptyPlaylist")}</Body>
          )
        }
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
            onPress={() => void play(list, index)}
            onMore={() =>
              editor.openSong(
                { id: item.id, title: item.title },
                // A playlist that keeps filters has no songs of its own to take out (PAR-PL-07).
                filters ? undefined : { playlistId, position: shown[index]!.position },
                { onPlayNext: () => queue([item], "next"), onAddToQueue: () => queue([item], "end"), ...songRowLinks(item, navigation) }
              )
            }
            moreLabel={t("shell.song.more", { title: item.title })}
            kept={songKeptMark(kept, item.id, t)}
          />
        ))}
      />
      <PageBackButton onPress={() => navigation.goBack()} />
      {filters ? (
        <SmartPlaylistSheets playlistId={playlistId} filters={filters} sheet={sheets} sorted={sorted} onSort={setSorted} />
      ) : (
        <SongSortSheet
          visible={sheet === "sort"}
          onClose={sheets.close}
          testID="playlist-sort"
          own={{ id: "own", label: t("shell.library.sortPlaylistOrder") }}
          sorted={sorted}
          onSort={setSorted}
          songFields={pageSort.songFields}
        />
      )}
    </ParrotSky>
  );
};

/**
 * PAR-PL-07: a playlist's "Change filters" (the Songs Filter sheet, on what the library offers now, read once it opens)
 * and its Sort sheet ("Recently added", the default, then the Songs sorts, BPM and the number fields included: PAR-LIB-08).
 */
const SmartPlaylistSheets = ({
  playlistId,
  filters,
  sheet,
  sorted,
  onSort,
}: {
  playlistId: string;
  filters: ParrotLibraryFilters;
  sheet: { open: "filter" | "sort" | null; close: () => void };
  sorted: ParrotSmartPlaylistSort | null;
  onSort: (sorted: ParrotSmartPlaylistSort | null) => void;
}) => {
  const { t } = useTranslation();
  const { library } = useSession();
  const editor = usePlaylistEditor();
  const version = library.status === "ready" ? library.version : -1;
  const genreIndex = useGenreIndex();
  const filtering = sheet.open === "filter";
  const sheetOpen = sheet.open !== null;
  const songLibrary = useQuery(
    () => (!sheetOpen ? Promise.resolve(null) : Promise.all([listSongs(), listSongFields()]).then(([rows, fields]) => ({ rows: withParrotSongFields(rows, fields), defs: fields.defs }))),
    [sheetOpen, version]
  );
  const songFields = useMemo(() => songLibrary.data?.defs ?? [], [songLibrary.data]);
  const options = useMemo(
    () => libraryFilterOptions("songs", { albums: [], songs: songLibrary.data?.rows ?? [], genreIndex, songFields }, filters),
    [songLibrary.data, genreIndex, songFields, filters]
  );
  return (
    <>
      <LibraryFilterSheet
        visible={filtering}
        onClose={sheet.close}
        title={t("shell.playlists.changeFilters")}
        testID="smart-playlist-filter-sheet"
        filters={filters}
        options={options}
        songFields={songFields}
        onApply={(next) => {
          sheet.close();
          void editor.save([{ kind: "setFilters", id: playlistId, filters: next }]);
        }}
      />
      <SongSortSheet
        visible={sheet.open === "sort"}
        onClose={sheet.close}
        testID="smart-playlist-sort"
        own={{ id: "recent", label: t("shell.library.sortRecent") }}
        sorted={sorted}
        onSort={onSort}
        songFields={songFields}
      />
    </>
  );
};

// No `gap`: rows sit apart by the long list's separator (listLayout.tsx).
const styles = StyleSheet.create({ list: { paddingHorizontal: spacing.lg }, header: { paddingBottom: spacing.xs } });

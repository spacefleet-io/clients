// One playlist's songs in its order (opened from the Playlists tab or chip): a tap plays the list from that song on.
// A song's sheet takes it out of the playlist; the title row keeps it on this phone (PAR-OFFL-01), "Liked songs"
// included, and its "…" (never on "Liked songs") opens the actions sheet to rename it or, last and in red, delete it
// after asking (PAR-PL-02). Under the title, its tags as chips (✕ takes one off) and "＋ Tag", which opens the tag
// picker (PAR-PL-06); "Liked songs" can carry tags too. A playlist that keeps filters (PAR-PL-07) says it updates
// itself, works its songs out on every read (newest added first, or the sort picked here, not saved), offers no Remove
// on a song and offers "Change filters" and "Sort" in its "…".
import React, { useMemo, useState } from "react";
import { ActivityIndicator, FlatList, StyleSheet, View } from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { ArrowUpDown, Ellipsis, ListFilter, Pencil, Trash2 } from "lucide-react-native";
import { useTranslation } from "@space/mobile-shell/i18n";
import { MobileIconButton, useSkyScroll } from "@space/mobile-shell/components";
import { MobileLibraryPills, MobileLibrarySheet, MobileLibrarySheetButtons, MobileLibrarySheetSection } from "@space/mobile-shell/library-row";
import { guardRenderItem } from "@space/mobile-shell/render-boundary";
import {
  isSmartPlaylist,
  parrotCoverThumbKey,
  parrotSongFieldName,
  parrotSongOrderLabelKey,
  withParrotSongFields,
  PARROT_LIBRARY_SORTS,
  type ParrotLibraryFilters,
  type ParrotSmartPlaylistSort,
  type ParrotSongOrder,
} from "@space/parrot-core";
import { useSession } from "../state/session";
import { useQuery } from "../state/useQuery";
import { usePlay } from "../state/usePlay";
import { useNowPlaying } from "../state/usePlayerState";
import { usePlaylistEditor } from "../state/playlistEditor";
import { PlaylistTagChips } from "../state/playlistTags";
import { listPlaylistSongs, listSongFields, listSongs } from "../lib/library";
import { useGenreIndex } from "../lib/genres";
import { isLikedPlaylist } from "../lib/playlists";
import { colors, spacing } from "../theme";
import { ParrotArt } from "./art";
import { SongListRow, songKeptMark, songRowLinks, songRowNames } from "./SongListRow";
import { KeepButton, KeptLine, useKept, useOfflineReach } from "./kept";
import { Body, ErrorText, PageTitle } from "./ui";
import { extraSongOrders, LibraryFilterSheet, libraryFilterOptions } from "./LibraryFilterSheet";
import { PageBackButton, usePageTop } from "./pageBack";
import { ParrotSky } from "./sky";
import type { RootStack } from "./routes";

const SORT_LABEL = { "title": "sortTitle", "artist": "sortArtist", "album": "sortAlbum", "year": "sortYear", "duration": "sortDuration" } as const;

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
  // A song added or taken out shows at once, before the server has the change (PAR-PL-03).
  const songs = useQuery(() => listPlaylistSongs(playlistId, sorted).catch(() => []), [playlistId, version, localChanges, sorted, filters]);
  const { play, queue, starting, error } = usePlay();
  const now = useNowPlaying();
  const skyScroll = useSkyScroll();
  // The title row brings its own top padding.
  const top = usePageTop() - spacing.md;
  const list = songs.data ?? [];
  const liked = isLikedPlaylist(playlistId);
  const kept = useKept();
  const reach = useOfflineReach();
  // The name as saved now: a rename on this page shows at once.
  const name = saved?.name ?? route.params.name;
  const playlist = { id: playlistId, name };
  const sheets = { open: sheet, close: () => setSheet(null) };
  return (
    <ParrotSky>
      <FlatList
        contentContainerStyle={[styles.list, { paddingTop: top }]}
        data={list}
        keyExtractor={(song, index) => `${song.id}:${index}`}
        {...skyScroll}
        ListHeaderComponent={
          <>
            <PageTitle
              title={liked ? t("shell.playlists.liked") : name}
              actions={
                <>
                  <KeepButton testID="playlist-keep" state={kept.state("playlist", playlistId)} onPress={() => editor.toggleKeep("playlist", playlistId)} />
                  {liked ? null : (
                    <MobileIconButton
                      testID="playlist-more"
                      label={t("shell.card.more")}
                      onPress={() =>
                        editor.openActions(
                          name,
                          [
                            { id: "rename", label: t("shell.playlists.rename"), icon: Pencil, onSelect: () => editor.renamePlaylist(playlist), testID: "playlist-menu-rename" },
                            ...(filters
                              ? [
                                  { id: "filters", label: t("shell.playlists.changeFilters"), icon: ListFilter, onSelect: () => setSheet("filter"), testID: "playlist-menu-change-filters" },
                                  { id: "sort", label: t("shell.library.sort"), icon: ArrowUpDown, onSelect: () => setSheet("sort"), testID: "playlist-menu-sort" },
                                ]
                              : []),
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
                        )
                      }
                    >
                      <Ellipsis size={22} color={colors.text} />
                    </MobileIconButton>
                  )}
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
          </>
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
                filters ? undefined : { playlistId, position: index },
                { onPlayNext: () => queue([item], "next"), onAddToQueue: () => queue([item], "end"), ...songRowLinks(item, navigation) }
              )
            }
            moreLabel={t("shell.song.more", { title: item.title })}
            kept={songKeptMark(kept, item.id, t)}
          />
        ))}
      />
      <PageBackButton onPress={() => navigation.goBack()} />
      {filters ? <SmartPlaylistSheets playlistId={playlistId} filters={filters} sheet={sheets} sorted={sorted} onSort={setSorted} /> : null}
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
  const orderLabel = (order: ParrotSongOrder) =>
    t(`shell.${parrotSongOrderLabelKey(order, songFields)}`, { sort: parrotSongFieldName(order.field, songFields, (key) => t(`shell.${key}`)) });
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
      <MobileLibrarySheet
        visible={sheet.open === "sort"}
        onClose={sheet.close}
        title={t("shell.library.sort")}
        testID="smart-playlist-sort-sheet"
        footer={<MobileLibrarySheetButtons primary={{ label: t("shell.library.sortDone"), onPress: sheet.close, testID: "smart-playlist-sort-done" }} />}
      >
        <MobileLibrarySheetSection label={t("shell.library.sortHeading")} testID="smart-playlist-sort-section">
          <MobileLibraryPills
            pills={[
              { id: "recent", label: t("shell.library.sortRecent"), on: sorted === null, onPress: () => onSort(null), testID: "smart-playlist-sort-recent" },
              ...PARROT_LIBRARY_SORTS.songs.map((sort) => ({
                id: sort,
                label: t(`shell.library.${SORT_LABEL[sort]}`),
                on: sorted?.sort === sort && !sorted.order,
                onPress: () => onSort({ sort }),
                testID: `smart-playlist-sort-${sort}`,
              })),
              ...extraSongOrders(songFields).map((order) => ({
                id: `${order.field}-${order.dir}`,
                label: orderLabel(order),
                on: sorted?.order?.field === order.field && sorted.order.dir === order.dir,
                onPress: () => onSort({ sort: PARROT_LIBRARY_SORTS.songs[0], order }),
                testID: `smart-playlist-sort-${order.field}-${order.dir}`,
              })),
            ]}
          />
        </MobileLibrarySheetSection>
      </MobileLibrarySheet>
    </>
  );
};

const styles = StyleSheet.create({ list: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xl, gap: spacing.xs } });

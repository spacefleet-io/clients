// One album's songs, in disc and track order; tapping one plays it and then the rest of the album. The song that plays
// is marked (green title, equaliser for its number) and the cover is ringed while the album plays (PAR-LOOK-01). Under
// the title sit the design's Play, Shuffle, heart and "…" (PAR-LOOK-05): the "…" holds the album card's actions
// (the shared `parrotCardActionList` of @space/parrot-core, PAR-CARD-01) without Play and Shuffle, Edit metadata among
// them (PAR-META-16/17), then Sort (PAR-LIB-08), Save offline (PAR-OFFL-01) and last Delete (PAR-LIB-03). The album's
// songs the user does not have sit greyed between them, never played (PAR-LIB-05). The Sort sheet offers the album's
// track order first, then the Songs tab's sorts; the pick is not remembered, the missing songs show only in track order,
// and Play, Shuffle, the queue actions and a tap follow the order shown (PAR-LIB-08).
import React, { useState } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, View } from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import {
  ArrowDownToLine,
  ArrowUpDown,
  CircleCheck,
  Disc3,
  Ellipsis,
  Heart,
  ListEnd,
  ListPlus,
  ListStart,
  MicVocal,
  Pencil,
  Play,
  RefreshCw,
  Shuffle,
  Trash2,
} from "lucide-react-native";
import { useTranslation } from "@space/mobile-shell/i18n";
import { guardRenderItem } from "@space/mobile-shell/render-boundary";
import {
  albumPageRows,
  parrotAlbumPageActions,
  parrotCardActionList,
  parrotCoverThumbKey,
  type ParrotCardActionId,
  type ParrotCardPlayer,
  type ParrotSmartPlaylistSort,
  type TrackRow,
} from "@space/parrot-core";
import { useQuery } from "../state/useQuery";
import { usePlay } from "../state/usePlay";
import { useNowPlaying } from "../state/usePlayerState";
import { usePlaylistEditor, type SheetAction } from "../state/playlistEditor";
import { ParrotArt } from "./art";
import { PlayingBadge } from "./equalizer";
import { MissingSongRow, SongListRow, songKeptMark, songRowLinks } from "./SongListRow";
import { KeptLine, useKept, useOfflineReach } from "./kept";
import { albumHeader, listAlbumTracklist, listAlbumTracks } from "../lib/library";
import { useManage } from "../state/manage";
import { useSession } from "../state/session";
import { colors, spacing } from "../theme";
import { MobileIconButton } from "@space/mobile-shell/components";
import { useAppRefreshScroll } from "@space/mobile-shell/pull-to-refresh";
import { Body, ErrorText, Title } from "./ui";
import { PageBackButton, usePageBottom, usePageTop } from "./pageBack";
import type { RootStack } from "./routes";
import { ParrotSky } from "./sky";
import { SongSortSheet, usePageSongSort } from "./SongSortSheet";
import { LONG_LIST_WINDOW } from "./listLayout";
import { SubjectGoneBack } from "./subjectGone";

const COVER = 220;

/** The phone's icon for each shared card action (the desktop's and the web player's are lucide-react's same ones). */
const ACTION_ICONS: Record<ParrotCardActionId, SheetAction["icon"]> = {
  play: Play,
  shuffle: Shuffle,
  "play-next": ListStart,
  "add-to-queue": ListEnd,
  "go-to-album": Disc3,
  "go-to-artist": MicVocal,
  "add-to-playlist": ListPlus,
  edit: Pencil,
  "refresh-songs": RefreshCw,
};

export const AlbumScreen = ({ route }: NativeStackScreenProps<RootStack, "Album">) => {
  const { albumId } = route.params;
  const { t } = useTranslation();
  const { library } = useSession();
  const version = library.status === "ready" ? library.version : -1;
  const tracks = useQuery(() => listAlbumTracks(albumId), [albumId, version]);
  const tracklist = useQuery(() => listAlbumTracklist(albumId), [albumId, version]);
  // The page opens with what the tile knew; after an edit (PAR-META-16) the library's row says what it is now.
  const header = useQuery(() => albumHeader(albumId), [albumId, version]);
  const title = header.data?.title ?? route.params.title;
  const artistName = header.data?.artistName ?? route.params.artistName;
  const cover = header.data ?? route.params.cover ?? null;
  // UX-CRASH-02: the library answered "no such album" and has none of its songs (deleted here or on another device).
  // A failed read is not "gone": it keeps its error and Retry; nor is a library still opening or syncing.
  const gone =
    library.status === "ready" && header.answered && !header.error && header.data === null && tracks.answered && !tracks.error && (tracks.data ?? []).length === 0;
  const manage = useManage();
  const { play, queue, starting, error } = usePlay();
  const navigation = useNavigation<NativeStackNavigationProp<RootStack>>();
  const top = usePageTop();
  const bottom = usePageBottom();
  const appRefreshScroll = useAppRefreshScroll();
  const now = useNowPlaying();
  const albumPlays = now?.albumId === albumId;
  const editor = usePlaylistEditor();
  const kept = useKept();
  const reach = useOfflineReach();
  // PAR-LIB-08: the songs in the order picked in the Sort sheet (track order until then). Play, shuffle, the heart and
  // the queue use `songs` only; the missing rows are for reading and show only in track order.
  const [sorted, setSorted] = useState<ParrotSmartPlaylistSort | null>(null);
  const [sorting, setSorting] = useState(false);
  const pageSort = usePageSongSort(sorted, sorting || sorted !== null);
  const songs = pageSort.sort(tracks.data ?? [], (track) => track.id, (track) => ({ ...track, albumTitle: title }));
  const rows = pageSort.order ? songs.map((track, index) => ({ kind: "owned" as const, track, index })) : albumPageRows(songs, tracklist.data);
  const songIds = songs.map((track) => track.id);
  const allLiked = editor.allLiked(songIds);
  const albumInfo = { title, cover };
  const player: ParrotCardPlayer<TrackRow> = {
    play: (list) => void play(list, 0, albumInfo),
    shuffle: (list) => void play(list, Math.floor(Math.random() * list.length), albumInfo, { shuffle: true }),
    playNext: (list) => void queue(list, "next", albumInfo).then(editor.queued),
    addToQueue: (list) => void queue(list, "end", albumInfo).then(editor.queued),
  };
  const artistId = header.data?.artistId || songs.find((track) => track.artistId)?.artistId;
  const openArtist = artistId ? () => navigation.navigate("Artist", { artistId, name: artistName }) : undefined;
  const openMenu = () => {
    const shared = parrotAlbumPageActions(
      parrotCardActionList((key) => t(`shell.${key}`), () => songs, player, {
        onGoToArtist: openArtist,
        onAddToPlaylist: (list) => editor.addToPlaylist({ id: albumId, title, trackIds: list.map((track) => track.id) }),
        onEdit: () => manage.edit({ kind: "album", id: albumId, title, coverKey: cover?.coverObjectKey ?? null }),
        onRefreshSongs: () => manage.refreshSongs(albumId),
      })
    );
    const keptNow = kept.entry("album", albumId);
    editor.openActions(
      title,
      [
        ...shared.map((action) => ({ id: action.id, label: action.label, icon: ACTION_ICONS[action.id], onSelect: action.onSelect, testID: `album-menu-${action.id}` })),
        { id: "sort", label: t("shell.library.sort"), icon: ArrowUpDown, onSelect: () => setSorting(true), testID: "album-menu-sort" },
        {
          id: "keep",
          label: keptNow ? t("keep.remove") : t("keep.save"),
          icon: keptNow ? CircleCheck : ArrowDownToLine,
          onSelect: () => editor.toggleKeep("album", albumId),
          testID: keptNow ? "album-menu-unkeep" : "album-menu-keep",
        },
        {
          id: "delete",
          label: t("shell.manage.delete"),
          icon: Trash2,
          destructive: true,
          onSelect: () => manage.remove({ kind: "album", id: albumId }, title, () => navigation.goBack()),
          testID: "album-menu-delete",
        },
      ],
      "album-menu"
    );
  };

  return (
    <ParrotSky>
    <SubjectGoneBack gone={gone} kind="album" textKey="notify.screen.albumGone" />
    <FlatList
      contentContainerStyle={{ padding: spacing.lg, paddingTop: top, paddingBottom: spacing.lg + bottom, gap: spacing.xs }}
      data={rows}
      // Pulling down refreshes the app, as on every page (PAR-REFRESH-01).
      {...appRefreshScroll}
      // The long lists' drawing limits (PAR-PERF-01). Rows here differ in height (a song by the album's artist takes one
      // line, a missing song its own look) and albums are short, so the rows keep their own heights.
      {...LONG_LIST_WINDOW}
      keyExtractor={(row) => (row.kind === "owned" ? row.track.id : `missing:${row.listed.disc}:${row.listed.number}`)}
      ListHeaderComponent={
        <View style={{ gap: spacing.xs, marginBottom: spacing.md }}>
          <View style={{ alignSelf: "center", marginBottom: spacing.md }}>
            <ParrotArt
              seed={albumId}
              size={COVER}
              radius={14}
              playing={albumPlays}
              coverKey={cover?.coverObjectKey}
              previewKey={cover ? parrotCoverThumbKey(cover) : null}
            />
            {albumPlays ? <PlayingBadge size={COVER} animated={!!now?.playing} /> : null}
          </View>
          <Title>{title}</Title>
          {artistName ? (
            // PAR-NAV-05: the artist's name opens the artist's page.
            <Pressable testID="album-artist-link" accessibilityRole="link" disabled={!openArtist} onPress={openArtist} hitSlop={6} style={{ alignSelf: "flex-start" }}>
              <Body muted>{artistName}</Body>
            </Pressable>
          ) : null}
          <KeptLine kind="album" id={albumId} kept={kept} />
          <View style={styles.actions}>
            <Pressable
              testID="album-play"
              accessibilityRole="button"
              accessibilityLabel={t("shell.card.play")}
              disabled={songs.length === 0}
              onPress={() => player.play(songs)}
              style={({ pressed }) => [styles.play, (pressed || songs.length === 0) && { opacity: 0.6 }]}
            >
              <Play size={26} color={colors.accentText} fill={colors.accentText} />
            </Pressable>
            <MobileIconButton testID="album-shuffle" label={t("shell.card.shuffle")} onPress={() => songs.length > 0 && player.shuffle(songs)}>
              <Shuffle size={22} color={colors.text} />
            </MobileIconButton>
            <MobileIconButton
              testID="album-like"
              label={allLiked ? t("shell.playlists.unlike") : t("shell.playlists.like")}
              onPress={() => songs.length > 0 && editor.toggleLikeAll(songIds)}
            >
              <AlbumHeart on={allLiked} />
            </MobileIconButton>
            <MobileIconButton testID="album-more" label={t("shell.card.more")} onPress={openMenu}>
              <Ellipsis size={22} color={colors.text} />
            </MobileIconButton>
          </View>
          {error ? <ErrorText>{error}</ErrorText> : null}
          {tracks.error ? <ErrorText>{tracks.error}</ErrorText> : null}
        </View>
      }
      ListEmptyComponent={tracks.loading ? <ActivityIndicator color={colors.accent} /> : <Body muted>{t("parrot.album.noSongs")}</Body>}
      renderItem={guardRenderItem("song-row", ({ item: row }) => {
        if (row.kind === "missing") {
          return <MissingSongRow number={row.listed.number} title={row.listed.title} durationMs={row.listed.durationMs} />;
        }
        const { track: item, index } = row;
        return (
          <SongListRow
            lead={item.number || ""}
            title={item.title}
            names={
              item.artistName && item.artistName !== artistName
                ? [
                    {
                      text: item.artistName,
                      testID: "song-artist-link",
                      onPress: item.artistId ? () => navigation.navigate("Artist", { artistId: item.artistId!, name: item.artistName }) : undefined,
                    },
                  ]
                : undefined
            }
            durationMs={item.durationMs}
            playing={now?.trackId === item.id ? { animated: now.playing } : null}
            starting={starting === item.id}
            disabled={starting !== null}
            unavailable={reach ? !reach.song(item.id) : false}
            accessibilityLabel={t(now?.trackId === item.id && now.playing ? "parrot.album.pause" : "parrot.album.play", { title: item.title })}
            onPress={() => void play(songs, index, { title, cover })}
            onMore={() => editor.openSong({ id: item.id, title: item.title }, undefined, {
                onPlayNext: () => queue([item], "next", albumInfo),
                onAddToQueue: () => queue([item], "end", albumInfo),
                ...songRowLinks(item, navigation, "album"),
              })}
            moreLabel={t("shell.song.more", { title: item.title })}
            kept={songKeptMark(kept, item.id, t)}
          />
        );
      })}
    />
    <PageBackButton onPress={() => navigation.goBack()} />
    <SongSortSheet
      visible={sorting}
      onClose={() => setSorting(false)}
      testID="album-sort"
      own={{ id: "own", label: t("shell.library.sortTrackOrder") }}
      sorted={sorted}
      onSort={setSorted}
      songFields={pageSort.songFields}
    />
    </ParrotSky>
  );
};

/** The album's heart: filled green when every song is liked (PAR-PL-04). */
const AlbumHeart = ({ on }: { on: boolean }) =>
  on ? <Heart size={22} color={colors.accent} fill={colors.accent} /> : <Heart size={22} color={colors.text} />;

const styles = StyleSheet.create({
  actions: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginTop: spacing.sm },
  play: { width: 56, height: 56, borderRadius: 28, backgroundColor: colors.accent, alignItems: "center", justifyContent: "center" },
});

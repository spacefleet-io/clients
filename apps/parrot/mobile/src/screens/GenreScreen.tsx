// One genre's page (PAR-LIB-07), opened from a Genres tile, a subgenre chip or the search card's Genres group: the
// breadcrumb rooted at "Genres" (each step but the last opens its page), the collage, the GENRE kicker, the name and
// its counts, Play and Shuffle, its direct subgenres the library holds as chips (A–Z), then its albums in a row and
// its songs. The page holds everything under it: a genre with several parents sits under each. Names stay in English.
import React, { useMemo } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { ChevronRight, Play, Shuffle } from "lucide-react-native";
import { useTranslation } from "@space/mobile-shell/i18n";
import { MobileIconButton, MobileRailScroll } from "@space/mobile-shell/components";
import { useAppRefreshScroll } from "@space/mobile-shell/pull-to-refresh";
import { guardRenderItem } from "@space/mobile-shell/render-boundary";
import { buildParrotGenreLibrary, parrotCoverThumbKey, PARROT_GENRE_COLLAGE } from "@space/parrot-core";
import { useSession } from "../state/session";
import { useQuery } from "../state/useQuery";
import { usePlay } from "../state/usePlay";
import { useNowPlaying } from "../state/usePlayerState";
import { usePlaylistEditor } from "../state/playlistEditor";
import { listAlbums, listSongs } from "../lib/library";
import { useGenreIndex } from "../lib/genres";
import { colors, spacing } from "../theme";
import { ParrotArt } from "./art";
import { AlbumTile } from "./AlbumGrid";
import { GenreCollage, genreCoverKeys, useCountText } from "./genres";
import { SongListRow, songKeptMark, songRowLinks, songRowNames } from "./SongListRow";
import { useKept, useOfflineReach } from "./kept";
import { Body, ErrorText } from "./ui";
import { PageBackButton, usePageBottom, usePageTop } from "./pageBack";
import { fixedRowHeight, useFixedRowLayout } from "./listLayout";
import { ParrotSky } from "./sky";
import type { RootStack } from "./routes";
import { SubjectGoneBack } from "./subjectGone";

const COLLAGE_SIZE = 168;
const ALBUM_SIZE = 140;

export const GenreScreen = ({ route, navigation }: NativeStackScreenProps<RootStack, "Genre">) => {
  const { path } = route.params;
  const { t } = useTranslation();
  const countText = useCountText();
  const { library } = useSession();
  const version = library.status === "ready" ? library.version : -1;
  const albums = useQuery(() => (version < 0 ? Promise.resolve(null) : listAlbums()), [version]);
  const songs = useQuery(() => (version < 0 ? Promise.resolve(null) : listSongs()), [version]);
  const index = useGenreIndex();
  const page = useMemo(
    () => (albums.data && songs.data ? buildParrotGenreLibrary(albums.data, songs.data, index).page(path) : null),
    [albums.data, songs.data, index, path]
  );
  // UX-CRASH-02: a path that no longer leads anywhere (its music deleted, its tags edited) says so and goes back to
  // where it was opened from. Only once the library is read: not while it loads, nor after a failed read.
  const read = albums.answered && songs.answered;
  const gone = !!albums.data && !!songs.data && !page;
  const songById = useMemo(() => new Map((songs.data ?? []).map((song) => [song.id, song])), [songs.data]);
  const albumById = useMemo(() => new Map((albums.data ?? []).map((album) => [album.id, album])), [albums.data]);
  const covers = useMemo(() => genreCoverKeys(albums.data ?? []), [albums.data]);
  const list = useMemo(() => (page?.songIds ?? []).flatMap((id) => songById.get(id) ?? []), [page, songById]);
  const pageAlbums = useMemo(() => (page?.albumIds ?? []).flatMap((id) => albumById.get(id) ?? []), [page, albumById]);
  const { play, queue, starting, error } = usePlay();
  const now = useNowPlaying();
  const editor = usePlaylistEditor();
  const kept = useKept();
  const reach = useOfflineReach();
  const skyScroll = useAppRefreshScroll();
  const top = usePageTop();
  const bottom = usePageBottom();
  const { fontScale } = useWindowDimensions();
  const rowHeight = fixedRowHeight({ picture: 40, padY: spacing.md, fontSizes: [16, 13], fontScale });
  const { list: rows, onHeaderLayout } = useFixedRowLayout({ rowHeight, paddingTop: top });
  const name = page ? (page.name ?? t("shell.genre.other")) : "";
  const crumbs = page
    ? [{ label: t("shell.library.genres"), path: [] as string[] }, ...page.crumbs.map((crumb, i) => ({ label: crumb ?? t("shell.genre.other"), path: page.path.slice(0, i + 1) }))]
    : [];
  // "Genres" goes back to the tab (still on Genres); another step opens its page in place of this one.
  const openCrumb = (to: string[]) => (to.length === 0 ? navigation.popTo("Main") : navigation.replace("Genre", { path: to }));
  const shuffle = () => list.length > 0 && void play(list, Math.floor(Math.random() * list.length), undefined, { shuffle: true });
  return (
    <ParrotSky>
      <SubjectGoneBack gone={gone} kind="genre" textKey="notify.screen.genreGone" />
      <FlatList
        testID="genre-page"
        contentContainerStyle={[styles.list, { paddingTop: top, paddingBottom: spacing.xl + bottom }]}
        data={list}
        keyExtractor={(song, i) => `${song.id}:${i}`}
        {...rows}
        {...skyScroll}
        ListHeaderComponent={
          <View onLayout={onHeaderLayout} style={page ? styles.header : undefined}>
            {page ? (
            <>
              <View style={styles.crumbs} accessibilityRole="toolbar" accessibilityLabel={t("shell.library.genres")} testID="genre-breadcrumb">
                {crumbs.map((crumb, i) => {
                  const last = i === crumbs.length - 1;
                  return (
                    <View key={crumb.path.join("/") || "*"} style={styles.crumbStep}>
                      {i > 0 ? <ChevronRight size={14} color={colors.textMuted} /> : null}
                      {last ? (
                        <Text style={[styles.crumb, styles.crumbCurrent]} testID="genre-crumb-current" numberOfLines={1}>
                          {crumb.label}
                        </Text>
                      ) : (
                        <Pressable accessibilityRole="link" hitSlop={8} onPress={() => openCrumb(crumb.path)} testID="genre-crumb">
                          <Text style={styles.crumb} numberOfLines={1}>
                            {crumb.label}
                          </Text>
                        </Pressable>
                      )}
                    </View>
                  );
                })}
              </View>
              <View style={styles.hero}>
                <GenreCollage id={page.id} name={name} size={COLLAGE_SIZE} covers={page.albumIds.flatMap((id) => covers.get(id) ?? []).slice(0, PARROT_GENRE_COLLAGE)} />
                <Text style={styles.kicker}>{t("shell.genre.kicker")}</Text>
                <Text style={styles.title} accessibilityRole="header" numberOfLines={2} testID="genre-title">
                  {name}
                </Text>
                <Text style={styles.detail} testID="genre-detail">
                  {`${countText("album", page.albumIds.length)} · ${countText("song", page.songIds.length)}`}
                </Text>
                <View style={styles.actions}>
                  <MobileIconButton testID="genre-play" label={t("shell.card.play")} disabled={list.length === 0} onPress={() => list.length > 0 && void play(list, 0)} style={styles.playButton}>
                    <Play size={22} color={colors.accentText} fill={colors.accentText} />
                  </MobileIconButton>
                  <MobileIconButton testID="genre-shuffle" label={t("shell.card.shuffle")} disabled={list.length === 0} onPress={shuffle}>
                    <Shuffle size={22} color={colors.text} />
                  </MobileIconButton>
                </View>
              </View>
              {error ? <ErrorText>{error}</ErrorText> : null}
              {page.chips.length > 0 ? (
                <View style={styles.chips} accessibilityLabel={t("shell.genre.subgenres")} testID="genre-chips">
                  {page.chips.map((chip) => (
                    <Pressable
                      key={chip.id}
                      accessibilityRole="button"
                      onPress={() => navigation.push("Genre", { path: [...page.path, chip.id] })}
                      style={({ pressed }) => [styles.chip, pressed && styles.pressed]}
                      testID="genre-chip"
                    >
                      <Text style={styles.chipText}>{chip.name ?? t("shell.genre.other")}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
              {pageAlbums.length > 0 ? (
                <View testID="genre-albums" style={styles.section}>
                  <Text style={styles.heading}>{t("shell.library.albums")}</Text>
                  <MobileRailScroll contentContainerStyle={styles.albumRow}>
                    {pageAlbums.map((album) => (
                      <AlbumTile
                        key={album.id}
                        album={album}
                        size={ALBUM_SIZE}
                        unavailable={reach ? !reach.album(album.id) : false}
                        playing={now?.albumId === album.id ? { animated: now.playing } : null}
                        onPress={() =>
                          navigation.navigate("Album", {
                            albumId: album.id,
                            title: album.title,
                            artistName: album.artistName,
                            cover: { coverObjectKey: album.coverObjectKey ?? null, coverThumbObjectKey: album.coverThumbObjectKey ?? null },
                          })
                        }
                      />
                    ))}
                  </MobileRailScroll>
                </View>
              ) : null}
              {list.length > 0 ? (
                <Text style={[styles.heading, styles.section]} testID="genre-songs">
                  {t("shell.library.songs")}
                </Text>
              ) : null}
            </>
            ) : null}
          </View>
        }
        ListEmptyComponent={page ? undefined : read ? <Body muted>{t("shell.genre.empty")}</Body> : <ActivityIndicator color={colors.accent} />}
        renderItem={guardRenderItem("song-row", ({ item, index: at }) => (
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
            onPress={() => void play(list, at)}
            onMore={() => editor.openSong({ id: item.id, title: item.title }, undefined, { onPlayNext: () => queue([item], "next"), onAddToQueue: () => queue([item], "end"), ...songRowLinks(item, navigation) })}
            moreLabel={t("shell.song.more", { title: item.title })}
            kept={songKeptMark(kept, item.id, t)}
          />
        ))}
      />
      <PageBackButton onPress={() => navigation.goBack()} />
    </ParrotSky>
  );
};

const styles = StyleSheet.create({
  // No `gap`: rows sit apart by the long list's separator (listLayout.tsx).
  list: { paddingHorizontal: spacing.lg },
  header: { paddingBottom: spacing.xs },
  crumbs: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 4, marginBottom: spacing.md },
  crumbStep: { flexDirection: "row", alignItems: "center", gap: 4 },
  crumb: { color: colors.textMuted, fontSize: 13.5, fontWeight: "600" },
  crumbCurrent: { color: colors.text },
  hero: { alignItems: "center", marginBottom: spacing.md },
  kicker: { color: colors.accent, fontSize: 11.5, fontWeight: "800", letterSpacing: 1.4, textTransform: "uppercase", marginTop: spacing.md },
  title: { color: colors.text, fontSize: 30, lineHeight: 34, fontWeight: "800", textAlign: "center", marginTop: 4 },
  detail: { color: colors.textMuted, fontSize: 13.5, marginTop: 2 },
  actions: { flexDirection: "row", gap: spacing.md, marginTop: spacing.md },
  playButton: { backgroundColor: colors.accent },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginBottom: spacing.md },
  chip: { height: 32, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, paddingHorizontal: 14, justifyContent: "center" },
  chipText: { color: colors.text, fontSize: 13, fontWeight: "600" },
  pressed: { opacity: 0.7 },
  section: { marginTop: spacing.sm, marginBottom: spacing.sm },
  heading: { color: colors.textMuted, fontSize: 11, fontWeight: "800", letterSpacing: 1.4, textTransform: "uppercase", marginBottom: spacing.sm },
  albumRow: { gap: spacing.md },
});

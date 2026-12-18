// The Playlists tab: "Liked songs" first, then the others by name, under a "New playlist" row (PAR-PL-02, PAR-NAV-02),
// with no page title: the tab bar names the page (PAR-NAV-04). Under it, All playlists / By tag (PAR-PL-06): All
// playlists shows each playlist's tags as stamps and, once a tag exists, a Tags button at the line's end that picks
// tags to filter by (a playlist shows when it carries every picked tag; the button says how many are picked). By tag
// shows one tile per tag with its count and ▶, which plays its playlists; a tile opens its playlists.
// A long press on a playlist opens its sheet: Edit tags (every playlist), then Rename and Delete as its page offers
// them (not for Liked songs). By tag with no tag yet offers "New tag", which opens the tags sheet.
// A new playlist opens at once, ready for songs. While the phone is offline, a playlist with no song on it is greyed
// out and does not open (PAR-OFFL-04).
import React from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { Heart, ListMusic, Pencil, Play, Plus, Tag, Tags, Trash2 } from "lucide-react-native";
import { useTranslation } from "@space/mobile-shell/i18n";
import { SkyCover, useSkyScroll } from "@space/mobile-shell/components";
import { UNAVAILABLE_LOOK } from "@space/mobile-shell/theme";
import { guardRenderItem } from "@space/mobile-shell/render-boundary";
import { useSession } from "../state/session";
import { usePlaylistEditor } from "../state/playlistEditor";
import { TagStamps, usePlaylistTags, type PlaylistsMode } from "../state/playlistTags";
import { usePlay } from "../state/usePlay";
import { useQuery } from "../state/useQuery";
import { listPlaylists, listSongs } from "../lib/library";
import { filterPlaylistsByTags, isSmartPlaylist, playlistTags, tagsAtoZ, tagSongIds, type ParrotPlaylist, type ParrotTag } from "@space/parrot-core";
import { shellCountKey } from "@space/parrot-core/shell-strings";
import { isLikedPlaylist } from "../lib/playlists";
import { colors, spacing } from "../theme";
import { useOfflineReach } from "./kept";
import { Body } from "./ui";
import type { RootStack } from "./routes";

/** A playlist's name as shown: "Liked songs" in the app's language, the others as the user named them. */
export const usePlaylistName = () => {
  const { t } = useTranslation();
  return (playlist: Pick<ParrotPlaylist, "id" | "name">) => (isLikedPlaylist(playlist.id) ? t("shell.playlists.liked") : playlist.name);
};

type Row = { kind: "playlist"; playlist: ParrotPlaylist } | { kind: "tag"; tag: ParrotTag };

export const PlaylistsView = () => {
  const { t, i18n } = useTranslation();
  const navigation = useNavigation<NativeStackNavigationProp<RootStack>>();
  const { library, localChanges, reloadLibrary } = useSession();
  const version = library.status === "ready" ? library.version : -1;
  // A change shows at once: written into the open library, read again here before the server has it (PAR-PL-03).
  const playlists = useQuery(() => (library.status === "ready" ? listPlaylists() : Promise.resolve([])), [version, localChanges]);
  const nameOf = usePlaylistName();
  const skyScroll = useSkyScroll();
  const editor = usePlaylistEditor();
  const tags = usePlaylistTags();
  const { play } = usePlay();
  const reach = useOfflineReach();
  const all = playlists.data ?? [];
  const onlyLiked = all.length <= 1;
  const byTag = tags.mode === "byTag";
  const shown = byTag ? [] : filterPlaylistsByTags(all, tags.tags, tags.picked);
  const rows: Row[] = byTag
    ? tagsAtoZ(tags.tags).flatMap((group) => group.tags.map((tag) => ({ kind: "tag" as const, tag })))
    : shown.map((playlist) => ({ kind: "playlist" as const, playlist }));
  const playlistCount = (n: number) => t(`shell.${shellCountKey(i18n.language, "playlist", n)}`, { n });
  /** ▶ on a tag: its playlists in this page's order, each song once (PAR-PL-06). */
  const playTag = async (tag: ParrotTag) => {
    const ids = tagSongIds(all, tag);
    const songs = new Map((await listSongs()).map((song) => [song.id, song]));
    const tracks = ids.flatMap((id) => songs.get(id) ?? []);
    console.info("[parrot] play tag", JSON.stringify({ tag: tag.id, songs: ids.length, found: tracks.length }));
    if (tracks.length > 0) await play(tracks, 0);
  };
  const modeOption = (value: PlaylistsMode, label: string, testID: string) => (
    <Pressable
      testID={testID}
      accessibilityRole="radio"
      accessibilityState={{ selected: tags.mode === value, checked: tags.mode === value }}
      onPress={() => tags.setMode(value)}
      style={[styles.modeOption, tags.mode === value && styles.modeOptionOn]}
    >
      <Text style={[styles.modeText, tags.mode === value && styles.modeTextOn]}>{label}</Text>
    </Pressable>
  );
  const noMatch = !byTag && tags.picked.length > 0 && shown.length === 0 && !playlists.loading;
  return (
    <FlatList<Row>
      contentContainerStyle={styles.list}
      data={rows}
      keyExtractor={(row) => (row.kind === "tag" ? `tag:${row.tag.id}` : row.playlist.id)}
      onRefresh={() => void reloadLibrary()}
      refreshing={false}
      {...skyScroll}
      ListHeaderComponent={
        <View>
          <Pressable
            testID="playlist-new"
            accessibilityRole="button"
            accessibilityLabel={t("shell.playlists.new")}
            onPress={() => editor.newPlaylist((playlistId, name) => navigation.navigate("Playlist", { playlistId, name }))}
            style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}
          >
            <View style={[styles.art, styles.newArt]}>
              <Plus size={24} color={colors.accent} />
            </View>
            <Text style={styles.name}>{t("shell.playlists.new")}</Text>
          </Pressable>
          <View style={styles.modeLine}>
            <View style={styles.mode} testID="playlists-mode" accessibilityRole="radiogroup">
              {modeOption("all", t("shell.playlists.all"), "playlists-mode-all")}
              {modeOption("byTag", t("shell.playlists.byTag"), "playlists-mode-by-tag")}
            </View>
            {!byTag && tags.tags.length > 0 ? (
              <Pressable
                testID="playlists-tags-button"
                accessibilityRole="button"
                onPress={tags.openFilter}
                style={({ pressed }) => [styles.tagsButton, tags.picked.length > 0 && styles.tagsButtonOn, pressed && { opacity: 0.7 }]}
              >
                <Tags size={16} color={tags.picked.length > 0 ? colors.accentText : colors.accent} />
                <Text style={[styles.tagsButtonText, tags.picked.length > 0 && { color: colors.accentText }]}>
                  {tags.picked.length > 0 ? t("shell.playlists.tagsPicked", { count: tags.picked.length }) : t("shell.playlists.tags")}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      }
      ListEmptyComponent={
        playlists.loading ? (
          <ActivityIndicator color={colors.accent} />
        ) : noMatch ? (
          <View style={styles.footer} testID="playlists-no-tag-match">
            <Body muted>{t("shell.playlists.noTagMatch")}</Body>
            <Pressable testID="playlists-clear-tags" accessibilityRole="button" onPress={tags.clear} style={styles.clear}>
              <Text style={styles.clearText}>{t("shell.playlists.clearTags")}</Text>
            </Pressable>
          </View>
        ) : byTag ? (
          <View style={styles.footer} testID="playlists-no-tags">
            <Body muted>{t("shell.playlists.noTags")}</Body>
            <Pressable testID="playlists-new-tag" accessibilityRole="button" onPress={tags.openFilter} style={styles.clear}>
              <Text style={styles.clearText}>{t("shell.playlists.newTag")}</Text>
            </Pressable>
          </View>
        ) : undefined
      }
      ListFooterComponent={!playlists.loading && !byTag && tags.picked.length === 0 && onlyLiked ? <Body muted>{t("shell.playlists.empty")}</Body> : undefined}
      ListFooterComponentStyle={styles.footer}
      renderItem={guardRenderItem("playlist-row", ({ item: row }) => {
        if (row.kind === "tag") {
          const { tag } = row;
          const count = playlistCount(tag.playlistIds.length);
          return (
            <View style={styles.row} testID="tag-tile">
              <Pressable
                testID="tag-tile-open"
                accessibilityRole="button"
                accessibilityLabel={`${tag.name}, ${count}`}
                onPress={() => tags.openTag(tag.id)}
                style={({ pressed }) => [styles.rowContent, pressed && { opacity: 0.7 }]}
              >
                <SkyCover style={styles.art}>
                  <Tags size={24} color={colors.accent} />
                </SkyCover>
                <View style={{ flex: 1 }}>
                  <Text style={styles.name} numberOfLines={1}>
                    {tag.name}
                  </Text>
                  <Text style={styles.count} testID="tag-tile-count">
                    {count}
                  </Text>
                </View>
              </Pressable>
              <Pressable
                testID="tag-tile-play"
                accessibilityRole="button"
                accessibilityLabel={t("shell.playlists.playTag", { name: tag.name })}
                hitSlop={8}
                onPress={() => void playTag(tag)}
                style={({ pressed }) => [styles.play, pressed && { opacity: 0.7 }]}
              >
                <Play size={20} color={colors.accentText} fill={colors.accentText} />
              </Pressable>
            </View>
          );
        }
        const item = row.playlist;
        const liked = isLikedPlaylist(item.id);
        const name = nameOf(item);
        // PAR-PL-07: a playlist that keeps filters says it updates itself.
        const smart = isSmartPlaylist(item);
        const count = t("parrot.library.songs", { count: item.trackCount });
        const unavailable = reach ? !reach.playlist(item.trackIds) : false;
        const stamps = playlistTags(tags.tags, item.id).map((tag) => tag.name);
        return (
          <Pressable
            testID={liked ? "playlist-liked" : "playlist-row"}
            accessibilityRole="button"
            accessibilityLabel={[name, count, ...(smart ? [t("shell.playlists.updatesItself")] : []), ...stamps].join(", ")}
            accessibilityState={{ disabled: unavailable }}
            disabled={unavailable}
            onPress={() => navigation.navigate("Playlist", { playlistId: item.id, name })}
            onLongPress={() =>
              editor.openActions(
                name,
                [
                  { id: "edit-tags", label: t("shell.playlists.editTags"), icon: Tag, onSelect: () => tags.openPicker({ id: item.id, name }), testID: "playlist-edit-tags" },
                  ...(liked
                    ? []
                    : [
                        { id: "rename", label: t("shell.playlists.renameMenu"), icon: Pencil, onSelect: () => editor.renamePlaylist(item), testID: "playlist-menu-rename" },
                        { id: "delete", label: t("shell.playlists.deleteMenu"), icon: Trash2, destructive: true, onSelect: () => editor.deletePlaylist(item), testID: "playlist-menu-delete" },
                      ]),
                ],
                "playlist-row-menu",
              )
            }
            style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}
          >
            <View testID="playlist-row-content" style={[styles.rowContent, unavailable && UNAVAILABLE_LOOK]}>
            <SkyCover style={[styles.art, liked && styles.likedArt]}>
              {liked ? <Heart size={24} color={colors.accentText} fill={colors.accentText} /> : <ListMusic size={24} color={colors.accent} />}
            </SkyCover>
            <View style={{ flex: 1 }}>
              <Text style={styles.name} numberOfLines={1}>
                {name}
              </Text>
              <Text style={styles.count}>{count}</Text>
              {smart ? (
                <Text testID="playlist-row-smart" style={styles.count}>
                  {t("shell.playlists.updatesItself")}
                </Text>
              ) : null}
              <TagStamps names={stamps} />
            </View>
            </View>
          </Pressable>
        );
      })}
    />
  );
};

const styles = StyleSheet.create({
  list: { paddingTop: spacing.md, paddingBottom: spacing.xl, gap: spacing.xs },
  footer: { paddingHorizontal: spacing.lg, paddingTop: spacing.lg },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, minHeight: 68 },
  rowContent: { flex: 1, flexDirection: "row", alignItems: "center", gap: spacing.md },
  art: { width: 52, height: 52, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: colors.surfaceRaised },
  likedArt: { backgroundColor: colors.accent },
  newArt: { backgroundColor: "transparent", borderWidth: 1.5, borderStyle: "dashed", borderColor: colors.border },
  name: { color: colors.text, fontSize: 16, fontWeight: "700" },
  count: { color: colors.textMuted, fontSize: 13 },
  modeLine: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  mode: { flexDirection: "row", borderRadius: 20, backgroundColor: colors.surfaceRaised, padding: 3 },
  modeOption: { minHeight: 34, paddingHorizontal: spacing.md, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  modeOptionOn: { backgroundColor: colors.bg },
  modeText: { color: colors.textMuted, fontSize: 14, fontWeight: "700" },
  modeTextOn: { color: colors.text },
  tagsButton: { flexDirection: "row", alignItems: "center", gap: spacing.xs, minHeight: 36, paddingHorizontal: spacing.md, borderRadius: 18, borderWidth: 1, borderColor: colors.border },
  tagsButtonOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  tagsButtonText: { color: colors.text, fontSize: 14, fontWeight: "700" },
  play: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: colors.accent },
  clear: { alignSelf: "flex-start", marginTop: spacing.sm, minHeight: 40, paddingHorizontal: spacing.lg, borderRadius: 20, borderWidth: 1, borderColor: colors.border, justifyContent: "center" },
  clearText: { color: colors.text, fontSize: 14, fontWeight: "700" },
});

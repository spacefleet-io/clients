// The artist page's Songs tab on the phone (PAR-LIB-10): every song by the artist, with the song count on the left and a
// Sort button on the right above the list, naming the order shown. It opens the same Sort sheet as the album and
// playlist screens (PAR-LIB-08), the artist's own order first: "Album order", oldest album first, then disc and track,
// the default and the way back. A tapped song plays the order shown. The pick lives in the page, so it stays while the
// tabs switch, and is not remembered: the page opens in album order each time.
import React, { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { ArrowUpDown } from "lucide-react-native";
import type { ParrotSmartPlaylistSort } from "@space/parrot-core";
import { colors } from "../../theme";
import { SongSortSheet, songSortLabel, usePageSongSort } from "../SongSortSheet";
import { SongRows } from "./pieces";
import type { ArtistPage } from "./useArtistPage";

export const ArtistSongs = ({ page, sorted, onSort }: { page: ArtistPage; sorted: ParrotSmartPlaylistSort | null; onSort: (sorted: ParrotSmartPlaylistSort | null) => void }) => {
  const { t } = page;
  const [sorting, setSorting] = useState(false);
  const pageSort = usePageSongSort(sorted, sorting || sorted !== null);
  const list = pageSort.sort(page.songs, (song) => song.id, (song) => song);
  const ownLabel = t("shell.library.sortAlbumOrder");
  const label = songSortLabel(sorted, ownLabel, pageSort.songFields, t);
  return (
    <View style={styles.songs} testID="artist-songs">
      <View style={styles.bar}>
        <Text style={styles.count} numberOfLines={1} testID="artist-songs-count">
          {t("parrot.library.songs", { count: page.songs.length })}
        </Text>
        <Pressable
          testID="artist-sort-button"
          accessibilityRole="button"
          accessibilityLabel={`${t("shell.library.sort")}, ${label}`}
          onPress={() => setSorting(true)}
          style={({ pressed }) => [styles.sortButton, pressed && { opacity: 0.6 }]}
        >
          <ArrowUpDown size={15} color={colors.text} />
          <Text style={styles.sortLabel} numberOfLines={1}>
            {label}
          </Text>
        </Pressable>
      </View>
      <SongRows list={list} page={page} />
      <SongSortSheet
        visible={sorting}
        onClose={() => setSorting(false)}
        testID="artist-sort"
        own={{ id: "own", label: ownLabel }}
        sorted={sorted}
        onSort={onSort}
        songFields={pageSort.songFields}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  songs: { paddingHorizontal: 16, marginBottom: 22 },
  bar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 6, paddingHorizontal: 4 },
  count: { flexShrink: 1, color: colors.textMuted, fontSize: 13, fontWeight: "600" },
  sortButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: colors.surfaceRaised,
    flexShrink: 1,
  },
  sortLabel: { color: colors.text, fontSize: 13, fontWeight: "700", flexShrink: 1 },
});

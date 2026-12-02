// The artist page's Songs tab on the phone (PAR-LIB-10): every song by the artist, with the song count on the left and a
// Sort button on the right above the list, naming the order shown. It opens the same Sort sheet as the album and
// playlist screens (PAR-LIB-08), the artist's own order first: "Album order", oldest album first, then disc and track,
// the default and the way back. A tapped song plays the order shown. The pick lives in the page, so it stays while the
// tabs switch, and is not remembered: the page opens in album order each time.
//
// The rows themselves are the page's long list (PAR-PERF-01, ArtistScreen): an artist can hold thousands of songs, so the
// page draws only the rows near the screen. This file gives that list its songs in the order shown, the bar above them
// and the Sort sheet.
import React, { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { ArrowUpDown } from "lucide-react-native";
import type { ParrotSmartPlaylistSort, ParrotSongFieldDef } from "@space/parrot-core";
import { colors } from "../../theme";
import { SongSortSheet, songSortLabel, usePageSongSort } from "../SongSortSheet";
import type { ArtistPage, ArtistSong } from "./useArtistPage";

/** The Songs tab's state: every song of the artist in the order picked (album order until then) and its Sort sheet. */
export type ArtistSongs = { list: ArtistSong[]; sorting: boolean; setSorting: (sorting: boolean) => void; songFields: readonly ParrotSongFieldDef[] };

export const useArtistSongs = (page: ArtistPage, sorted: ParrotSmartPlaylistSort | null): ArtistSongs => {
  const [sorting, setSorting] = useState(false);
  const pageSort = usePageSongSort(sorted, sorting || sorted !== null);
  return { list: pageSort.sort(page.songs, (song) => song.id, (song) => song), sorting, setSorting, songFields: pageSort.songFields };
};

/** Above the songs: their count on the left, the Sort button naming the order shown on the right. */
export const ArtistSongsBar = ({ page, songs, sorted }: { page: ArtistPage; songs: ArtistSongs; sorted: ParrotSmartPlaylistSort | null }) => {
  const { t } = page;
  const label = songSortLabel(sorted, t("shell.library.sortAlbumOrder"), songs.songFields, t);
  return (
    <View style={styles.bar} testID="artist-songs">
      <Text style={styles.count} numberOfLines={1} testID="artist-songs-count">
        {t("parrot.library.songs", { count: page.songs.length })}
      </Text>
      <Pressable
        testID="artist-sort-button"
        accessibilityRole="button"
        accessibilityLabel={`${t("shell.library.sort")}, ${label}`}
        onPress={() => songs.setSorting(true)}
        style={({ pressed }) => [styles.sortButton, pressed && { opacity: 0.6 }]}
      >
        <ArrowUpDown size={15} color={colors.text} />
        <Text style={styles.sortLabel} numberOfLines={1}>
          {label}
        </Text>
      </Pressable>
    </View>
  );
};

/** The Songs tab's Sort sheet, the artist's own order first. */
export const ArtistSongsSort = ({ page, songs, sorted, onSort }: { page: ArtistPage; songs: ArtistSongs; sorted: ParrotSmartPlaylistSort | null; onSort: (sorted: ParrotSmartPlaylistSort | null) => void }) => (
  <SongSortSheet
    visible={songs.sorting}
    onClose={() => songs.setSorting(false)}
    testID="artist-sort"
    own={{ id: "own", label: page.t("shell.library.sortAlbumOrder") }}
    sorted={sorted}
    onSort={onSort}
    songFields={songs.songFields}
  />
);

const styles = StyleSheet.create({
  bar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 6, marginHorizontal: 16, paddingHorizontal: 4 },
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

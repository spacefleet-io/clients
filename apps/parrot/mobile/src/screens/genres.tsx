// The library's Genres tab on the phone (PAR-LIB-07): one tile per family the library holds music of, in the fixed
// family order with Other last, each with its cover collage and album count, two to a row like the Albums grid. A tap
// opens the family's page (`GenreScreen`). The tree comes from `buildParrotGenreLibrary` (@space/parrot-core), the same
// one the desktop and the web player draw.
import React, { useMemo, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useTranslation } from "@space/mobile-shell/i18n";
import { SkyCover } from "@space/mobile-shell/components";
import { useAppRefreshScroll } from "@space/mobile-shell/pull-to-refresh";
import { guardRenderItem } from "@space/mobile-shell/render-boundary";
import { parrotCoverThumbKey, PARROT_GENRE_COLLAGE, type ParrotCoverKeys, type ParrotGenreLibrary } from "@space/parrot-core";
import { shellCountKey } from "@space/parrot-core/shell-strings";
import { formatCount } from "@space/shared/format";
import { colors, spacing } from "../theme";
import { ParrotArt } from "./art";
import { Body } from "./ui";
import type { RootStack } from "./routes";

type CoverAlbum = { id: string } & Partial<ParrotCoverKeys>;

/** Album id → its small cover's key, for the collages. */
export const genreCoverKeys = (albums: readonly CoverAlbum[]) => {
  const keys = new Map<string, string>();
  for (const album of albums) {
    const key = parrotCoverThumbKey({ coverObjectKey: album.coverObjectKey ?? null, coverThumbObjectKey: album.coverThumbObjectKey ?? null });
    if (key) keys.set(album.id, key);
  }
  return keys;
};

/** "12 albums" in the app's language. */
export const useCountText = () => {
  const { t, i18n } = useTranslation();
  return (kind: "album" | "song", n: number) => t(`shell.${shellCountKey(i18n.language, kind, n)}`, { n: formatCount(n, i18n.language) });
};

/**
 * A genre's picture: four album covers in a 2×2 grid when it has four, else the first cover, else the drawn picture
 * of its name (as the desktop's and the web player's collages).
 */
export const GenreCollage = ({ id, name, covers, size }: { id: string; name: string; covers: readonly string[]; size: number }) => {
  if (covers.length >= PARROT_GENRE_COLLAGE) {
    const half = size / 2;
    return (
      <View testID="genre-collage" style={[styles.collage, { width: size, height: size }]}>
        {covers.slice(0, PARROT_GENRE_COLLAGE).map((key, i) => (
          <View key={`${i}:${key}`} testID="genre-collage-cover">
            <ParrotArt seed={`genre:${id}:${i}`} size={half} radius={0} coverKey={key} />
          </View>
        ))}
      </View>
    );
  }
  return (
    <View testID="genre-collage">
      <ParrotArt seed={`genre:${id}`} size={size} radius={14} label={covers.length > 0 ? undefined : name} coverKey={covers[0] ?? null} />
    </View>
  );
};

/** The Genres tab: the family tiles, or the empty line while no album or song carries a genre. */
export const GenresView = ({ genres, albums, loading }: { genres: ParrotGenreLibrary | null; albums: readonly CoverAlbum[]; loading: boolean }) => {
  const { t } = useTranslation();
  const navigation = useNavigation<NativeStackNavigationProp<RootStack>>();
  const countText = useCountText();
  const skyScroll = useAppRefreshScroll();
  const [width, setWidth] = useState(0);
  const tile = Math.max(0, Math.floor((width - spacing.lg * 3) / 2));
  const covers = useMemo(() => genreCoverKeys(albums), [albums]);
  const tiles = genres?.tiles ?? [];
  return (
    <View style={styles.fill} onLayout={(event) => setWidth(event.nativeEvent.layout.width)} testID="library-genres">
      <FlatList
        {...skyScroll}
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg }}
        columnWrapperStyle={{ gap: spacing.lg }}
        numColumns={2}
        data={tiles}
        keyExtractor={(item) => item.id}
        ListEmptyComponent={
          loading ? undefined : (
            <View testID="genres-empty">
              <Body muted>{t("shell.genre.empty")}</Body>
            </View>
          )
        }
        renderItem={guardRenderItem("genre-tile", ({ item }) => {
          const name = item.name ?? t("shell.genre.other");
          const count = countText("album", item.albumIds.length);
          return (
            <SkyCover>
              <Pressable
                testID="library-genre"
                accessibilityRole="button"
                accessibilityLabel={`${name}, ${count}`}
                onPress={() => navigation.navigate("Genre", { path: [item.id] })}
                style={({ pressed }) => [{ width: tile }, pressed && styles.pressed]}
              >
                <GenreCollage id={item.id} name={name} size={tile} covers={item.coverAlbumIds.map((albumId) => covers.get(albumId)).filter((key): key is string => Boolean(key))} />
                <Text style={styles.title} numberOfLines={1} testID="genre-tile-name">
                  {name}
                </Text>
                <Text style={styles.meta} numberOfLines={1} testID="library-genre-count">
                  {count}
                </Text>
              </Pressable>
            </SkyCover>
          );
        }, { width: tile, height: tile, margin: 0 })}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  fill: { flex: 1 },
  collage: { flexDirection: "row", flexWrap: "wrap", borderRadius: 14, overflow: "hidden" },
  pressed: { opacity: 0.7 },
  title: { color: colors.text, fontSize: 14, fontWeight: "700", marginTop: spacing.sm },
  meta: { color: colors.textMuted, fontSize: 12, marginTop: 2 },
});

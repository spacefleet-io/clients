import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useNavigation, useRoute } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { SafeAreaView } from "react-native-safe-area-context";
import { ArrowLeft } from "lucide-react-native";
import { MobileEmptyState, MobileIconButton } from "@space/mobile-shell/components";
import { useTranslation } from "@space/mobile-shell/i18n";
import { scopeLogger } from "@space/mobile-shell/logger";
import { useSubjectGone } from "@space/mobile-shell/screen-watchdog";
import { useLibraryActions, useLibraryData, useLibraryStatus } from "../store/library";
import { RootStackParamList } from "../navigation/AppNavigator";
import { PosterGrid } from "../components/PosterGrid";
import { usePullToRefresh } from "@space/mobile-shell/pull-to-refresh";
import { theme } from "../theme/theme";

type Nav = NativeStackNavigationProp<RootStackParamList>;

const EMPTY_STATE_IMAGE = require("../assets/empty-state.webp");

const log = scopeLogger("playlist");

export const PlaylistDetailScreen = () => {
  const { t } = useTranslation();
  const navigation = useNavigation<Nav>();
  const route = useRoute();
  const { playlistId, title } = route.params as { playlistId: string; title: string };
  const { media, playlists } = useLibraryData();
  const { refresh } = useLibraryStatus();
  const { listPlaylistItems } = useLibraryActions();
  const [itemIds, setItemIds] = useState<ReadonlySet<string> | null>(null);
  const pull = usePullToRefresh(refresh);

  useEffect(() => {
    let current = true;
    listPlaylistItems(playlistId).then(
      (ids) => {
        if (current) setItemIds(new Set(ids));
      },
      (error: unknown) => {
        // A failed read used to leave the spinner up forever: show the playlist as empty (pull to refresh retries).
        log.error("playlist.items_failed", { error: error instanceof Error ? error.message : String(error) });
        if (current) setItemIds(new Set());
      },
    );
    return () => {
      current = false;
    };
  }, [listPlaylistItems, playlistId, media]);

  // UX-CRASH-02: a playlist deleted on another device (a sync drops it from the list) leaves the page with a notice
  // instead of showing it as an empty playlist. Gone means it was listed and no longer is: before the first list load
  // (or for a playlist opened from a link while the list is still empty) nothing is judged.
  const seen = useRef(false);
  const listed = playlists.some((playlist) => playlist.id === playlistId);
  if (listed) seen.current = true;
  const gone = seen.current && !listed;
  useSubjectGone({
    gone,
    kind: "playlist",
    textKey: "notify.screen.playlistGone",
    leave: () => {
      if (navigation.canGoBack()) navigation.goBack();
      else navigation.reset({ index: 0, routes: [{ name: "Main" }] });
    },
  });

  const visible = useMemo(
    () => (itemIds ? media.filter((item) => itemIds.has(item.id)) : []),
    [itemIds, media],
  );
  const openMedia = useCallback(
    (mediaId: string) => navigation.navigate("MediaDetails", { mediaId }),
    [navigation],
  );
  const goBack = useCallback(() => navigation.goBack(), [navigation]);

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <MobileIconButton label={t("playlists.detail.back")} onPress={goBack}>
          <ArrowLeft size={22} color={theme.colors.text} />
        </MobileIconButton>
        <Text style={styles.title} numberOfLines={1} accessibilityRole="header" testID="playlist-detail-title">
          {title}
        </Text>
      </View>
      <View style={styles.grid}>
        <PosterGrid
          items={visible}
          onOpenMedia={openMedia}
          pull={pull}
          loading={itemIds === null}
          containerPadding={32}
          empty={
            <MobileEmptyState
              title={t("playlists.detail.emptyTitle")}
              subtitle={t("playlists.detail.emptySubtitle")}
              imageSource={EMPTY_STATE_IMAGE}
            />
          }
        />
      </View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, paddingHorizontal: 16 },
  header: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 4 },
  title: { flex: 1, fontSize: 22, fontWeight: "800", color: theme.colors.text, fontFamily: theme.font.family.display },
  grid: { flex: 1, paddingTop: 8 },
});

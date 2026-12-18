// Home (PAR-HOME-01, PAR-HOME-02): the desktop's Home on the phone, with no page title: the tab bar names the page
// (PAR-NAV-04). "Jump back in" with the last listening session here: the song that was playing, its album and artist
// as links, its album's cover, the wave with the part heard and Resume, which puts the whole last queue back. Then
// "Recently played", "Recently added" and "Your artists" as rows that scroll sideways. What it picks is `homeJump`,
// `homeView` and `homeRecentlyAdded` from @space/parrot-core, the same on every surface; the history and the last queue
// are this phone's own.
import React, { useMemo } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { Pause, Play } from "lucide-react-native";
import { showsPause } from "@space/mobile-audio-playback";
import { useTranslation } from "@space/mobile-shell/i18n";
import { MobileHomeRail, MobileLibraryLoading, SkyCover } from "@space/mobile-shell/components";
import { useAppRefreshScroll } from "@space/mobile-shell/pull-to-refresh";
import { libraryContent } from "@space/shared/libraryContent";
import {
  formatDuration,
  homeAlbumDetail,
  homeAlbumStart,
  homeJump,
  homeRecentlyAdded,
  homeView,
  parrotArtistPictureThumbKey,
  parrotCoverThumbKey,
  type HistoryAlbum,
  type ParrotAlbumSort,
  type RestoredQueue,
} from "@space/parrot-core";
import { scopeLogger } from "@space/mobile-shell/logger";
import { UNAVAILABLE_LOOK } from "@space/mobile-shell/theme";
import { useSession } from "../state/session";
import { useQuery } from "../state/useQuery";
import { usePlay } from "../state/usePlay";
import { usePlayerState } from "../state/usePlayerState";
import { nowPlayingOf } from "../lib/nowPlaying";
import { useListeningHistory, useSavedQueue } from "../state/history";
import { listAlbums, listArtists, listSongs } from "../lib/library";
import { resumeSavedQueue } from "../lib/resumeQueue";
import { musicUserPause } from "../lib/streamSlot";
import { PARROT_MASCOT } from "../brand";
import { colors, spacing } from "../theme";
import { HomeWave, ParrotArt } from "./art";
import { AlbumTile } from "./AlbumGrid";
import { EmptyLibrary } from "./EmptyLibrary";
import { useOfflineReach } from "./kept";
import { ErrorText } from "./ui";
import type { RootStack } from "./routes";

const TILE = 140;
const idOf = (x: { id: string }) => x.id;
const log = scopeLogger("home");

/** Which library list a row's "See all" opens. */
export type HomeSeeAll = "albums" | "artists";

export const HomeScreen = ({ onSeeAll }: { onSeeAll: (view: HomeSeeAll, sort?: ParrotAlbumSort) => void }) => {
  const { t } = useTranslation();
  const navigation = useNavigation<NativeStackNavigationProp<RootStack>>();
  const { library } = useSession();
  const version = library.status === "ready" ? library.version : -1;
  const data = useQuery(async () => {
    const [albums, artists, songs] = await Promise.all([listAlbums(), listArtists(), listSongs()]);
    return { albums, artists, songs };
  }, [version]);
  const history = useListeningHistory();
  const savedQueue = useSavedQueue();
  const { play, starting, error } = usePlay();
  // Polled each second: Home's card names where the song stands while it plays or sits paused (PAR-HOME-01).
  const player = usePlayerState(1000);
  const now = nowPlayingOf(player);
  const skyScroll = useAppRefreshScroll();
  // Home's rows come from the library and the history only: worked out again when those change, never on the player's
  // poll each second (a 100,000-song library would sort its artists and albums every second and freeze, PAR-PERF-01).
  const rows = library.status === "ready" ? data.data : null;
  const view = useMemo(() => homeView(history, rows?.albums ?? [], rows?.artists ?? [], rows?.songs ?? []), [history, rows]);
  const added = useMemo(() => homeRecentlyAdded(rows?.albums ?? []), [rows]);
  // Offline, what is not kept on the phone is greyed out and does not open or play, as in the library (PAR-OFFL-04).
  const reach = useOfflineReach();

  if (library.status === "missing") return <EmptyLibrary />;
  if (library.status === "error") {
    return (
      <View style={styles.fill}>
        <LibraryTabHint error={library.error} onOpenLibrary={() => onSeeAll("albums")} />
      </View>
    );
  }
  // The empty library only once the albums of the library open now are read (UX-WAIT-04): the render where the library
  // turns ready still holds the answer of the run before (none), so `answered` decides, not `loading`.
  const { albums, artists, songs } = rows ?? { albums: [], artists: [], songs: [] };
  const content = libraryContent({ itemCount: albums.length, settled: library.status === "ready" && data.answered });
  if (content === "loading") return <MobileLibraryLoading app="parrot" source={PARROT_MASCOT} label={t("parrot.library.loading")} />;
  if (content === "empty") return <EmptyLibrary />;
  type Song = (typeof songs)[number];
  const playAlbum = (albumId: string, entry: HistoryAlbum | null) => {
    const start = homeAlbumStart(songs, albumId, entry, false);
    if (start.tracks.length === 0) return;
    console.info("[parrot-home] play album", { albumId, index: start.index, first: start.tracks[start.index]?.title, startMs: start.startMs });
    const album = albums.find((row) => row.id === albumId);
    void play(start.tracks, start.index, album ? { title: album.title, cover: album } : undefined, { shuffle: false, startPositionMs: start.startMs });
  };
  // Resume puts the last queue back (PAR-HOME-01): its songs, its order, the songs before for Previous, its song where
  // it stopped, shuffle and repeat.
  const resumeQueue = (restored: RestoredQueue<Song>) => {
    void resumeSavedQueue(play, restored);
  };
  // The last session: the song playing or paused now (a paused one yields to a session saved later on another device),
  // else the last queue saved, else the history's last album.
  const jump = homeJump(view, savedQueue, songs, now && player ? { ...now, positionMs: player.positionMs, playing: showsPause(player) } : null);
  const session = jump?.kind === "session" ? jump : null;
  const button = session?.button ?? null;
  const cardAlbum = jump?.kind === "start" ? jump.album : session ? (albums.find((album) => album.id === session.track.albumId) ?? null) : null;
  const waveTrack = session?.track;
  // The card greys out offline when what it would play is not kept: the session's song, or the album "Start listening"
  // starts. Music playing now still pauses and plays from the card.
  const cardUnavailable =
    reach !== null && !button?.live && (session ? !reach.song(session.track.id) : jump?.kind === "start" ? !reach.album(jump.album.id) : false);
  const cardAlbumOpens = cardAlbum !== null && (reach === null || reach.album(cardAlbum.id));
  const cardArtistId = session?.track.artistId && (reach === null || reach.artist(session.track.artistId)) ? session.track.artistId : null;
  const openAlbum = (album: (typeof albums)[number]) =>
    navigation.navigate("Album", {
      albumId: album.id,
      title: album.title,
      artistName: album.artistName,
      cover: { coverObjectKey: album.coverObjectKey ?? null, coverThumbObjectKey: album.coverThumbObjectKey ?? null },
    });
  const onPrimary = () => {
    log.info("jump_press", { kind: jump?.kind ?? null, button: button?.kind ?? null, live: button?.live ?? false, restored: Boolean(session?.restored) });
    if (button?.live) return void (button.kind === "pause" ? musicUserPause.pause() : musicUserPause.play());
    if (session?.restored) return resumeQueue(session.restored);
    if (session) return playAlbum(session.track.albumId, session.entry);
    if (jump?.kind === "start") playAlbum(jump.album.id, null);
  };
  // The album tile of "Recently played" / "Albums" and "Recently added".
  const renderAlbum = (item: (typeof albums)[number]) => (
    <SkyCover>
      <AlbumTile
        album={item}
        size={TILE}
        playing={now?.albumId === item.id ? { animated: now.playing } : null}
        unavailable={reach ? !reach.album(item.id) : false}
        onPress={() => openAlbum(item)}
      />
    </SkyCover>
  );
  const renderArtist = (item: (typeof view.artists)[number]) => {
    const unavailable = reach ? !reach.artist(item.id) : false;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={item.name}
        accessibilityState={{ disabled: unavailable }}
        disabled={unavailable}
        onPress={() => navigation.navigate("Artist", { artistId: item.id, name: item.name })}
        style={({ pressed }) => [styles.artist, pressed && { opacity: 0.7 }]}
      >
        <View testID="artist-tile-content" style={[styles.artistContent, unavailable && UNAVAILABLE_LOOK]}>
          <SkyCover>
            <ParrotArt seed={item.id} size={96} radius={48} coverKey={parrotArtistPictureThumbKey(item)} />
          </SkyCover>
          <Text style={styles.artistName} numberOfLines={1}>
            {item.name}
          </Text>
        </View>
      </Pressable>
    );
  };
  // Every Home row is the shell's titled rail (UX-PHONE-01): its swipe scrolls the row, not the tab pager (UX-PHONE-09).
  const albumRail = (title: string, rowAlbums: typeof albums, testID: string, onPress: () => void) => (
    <MobileHomeRail
      {...shelf}
      title={title}
      items={rowAlbums}
      keyOf={idOf}
      renderItem={renderAlbum}
      itemWidth={TILE}
      itemHeight={TILE}
      boundaryName="album-tile"
      seeAll={{ label: t("shell.home.seeAll"), onPress }}
      testID={testID}
    />
  );

  return (
    <ScrollView contentContainerStyle={styles.scroll} {...skyScroll}>
      {error ? <ErrorText>{error}</ErrorText> : null}
      {jump ? (
        <SkyCover style={styles.jump} testID="home-jump">
          <View testID="home-jump-content" style={[styles.jumpContent, cardUnavailable && UNAVAILABLE_LOOK]}>
            <ParrotArt
              seed={cardAlbum?.id ?? session?.track.albumId ?? ""}
              size={96}
              radius={12}
              coverKey={
                cardAlbum
                  ? parrotCoverThumbKey(cardAlbum)
                  : session
                    ? parrotCoverThumbKey({ coverObjectKey: session.track.coverObjectKey ?? null, coverThumbObjectKey: session.track.coverThumbObjectKey ?? null })
                    : null
              }
              playing={now !== null && now.trackId === session?.track.id}
            />
            <View style={styles.jumpText}>
              <Text style={styles.kicker}>{(session ? t("shell.home.jumpBackIn") : t("shell.home.startListening")).toUpperCase()}</Text>
              <Text style={styles.jumpTitle} numberOfLines={2} testID="home-jump-title">
                {session ? session.track.title : jump.kind === "start" ? jump.album.title : ""}
              </Text>
              {session ? (
                <Text style={styles.meta} numberOfLines={1} testID="home-jump-detail">
                  <Text
                    testID="home-jump-album"
                    accessibilityRole={cardAlbumOpens ? "link" : undefined}
                    style={cardAlbumOpens ? styles.link : undefined}
                    onPress={cardAlbumOpens ? () => openAlbum(cardAlbum) : undefined}
                  >
                    {cardAlbum?.title ?? session.track.albumTitle}
                  </Text>
                  {" · "}
                  <Text
                    testID="home-jump-artist"
                    accessibilityRole={cardArtistId ? "link" : undefined}
                    style={cardArtistId ? styles.link : undefined}
                    onPress={cardArtistId ? () => navigation.navigate("Artist", { artistId: cardArtistId, name: session.track.artistName }) : undefined}
                  >
                    {session.track.artistName || t("shell.library.unknownArtist")}
                  </Text>
                </Text>
              ) : jump.kind === "start" ? (
                <Text style={styles.meta} numberOfLines={1} testID="home-jump-detail">
                  {homeAlbumDetail(jump.album, t("shell.library.unknownArtist"), t("parrot.library.songs", { count: jump.album.trackCount }))}
                </Text>
              ) : null}
              <View style={styles.jumpActions}>
                <Pressable
                  testID="home-resume"
                  accessibilityRole="button"
                  accessibilityState={{ disabled: cardUnavailable }}
                  disabled={starting !== null || cardUnavailable}
                  onPress={onPrimary}
                  style={({ pressed }) => [styles.primary, pressed && { opacity: 0.7 }]}
                >
                  {button?.kind === "pause" ? (
                    <Pause size={16} color={colors.accentText} fill={colors.accentText} />
                  ) : (
                    <Play size={16} color={colors.accentText} fill={colors.accentText} />
                  )}
                  <Text style={styles.primaryText}>
                    {button?.kind === "pause"
                      ? t("player.controls.pause")
                      : button?.kind === "resume"
                        ? t("shell.home.resume", { time: formatDuration(button.positionMs) })
                        : t("player.controls.play")}
                  </Text>
                </Pressable>
              </View>
              <HomeWave
                seed={waveTrack?.id ?? cardAlbum?.id ?? ""}
                progress={waveTrack?.durationMs && button ? Math.min(1, button.positionMs / waveTrack.durationMs) : 0}
              />
            </View>
          </View>
        </SkyCover>
      ) : null}

      {albumRail(view.played ? t("shell.home.recentlyPlayed") : t("parrot.library.view.albums"), view.albums, "home-albums", () => onSeeAll("albums"))}

      {added.length > 0 ? albumRail(t("shell.home.recentlyAdded"), added, "home-added", () => onSeeAll("albums", "recent")) : null}

      {view.artists.length > 0 ? (
        <MobileHomeRail
          {...shelf}
          title={t("shell.home.yourArtists")}
          items={view.artists}
          keyOf={idOf}
          renderItem={renderArtist}
          itemWidth={96}
          boundaryName="artist-tile"
          seeAll={{ label: t("shell.home.seeAll"), onPress: () => onSeeAll("artists") }}
          testID="home-artists"
        />
      ) : null}
    </ScrollView>
  );
};

/** The library failed to open: the Library tab says why and offers to try again. */
const LibraryTabHint = ({ error, onOpenLibrary }: { error: string | null; onOpenLibrary: () => void }) => {
  const { t } = useTranslation();
  return (
    <Pressable accessibilityRole="button" onPress={onOpenLibrary} style={{ padding: spacing.lg }}>
      <Text style={styles.meta}>{t("parrot.library.openFailed", { error })}</Text>
    </Pressable>
  );
};

const styles = StyleSheet.create({
  fill: { flex: 1 },
  scroll: { paddingTop: spacing.md, paddingBottom: spacing.xl },
  jump: {
    marginHorizontal: spacing.lg,
    padding: spacing.md,
    borderRadius: 18,
    backgroundColor: "rgba(22, 27, 38, 0.92)",
    borderColor: colors.border,
    borderWidth: StyleSheet.hairlineWidth,
  },
  jumpContent: { flexDirection: "row", gap: spacing.md },
  jumpText: { flex: 1, gap: 2 },
  kicker: { color: colors.accent, fontSize: 11, fontWeight: "700", letterSpacing: 1.2 },
  jumpTitle: { color: colors.text, fontSize: 18, fontWeight: "800" },
  meta: { color: colors.textMuted, fontSize: 13 },
  jumpActions: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.sm, flexWrap: "wrap" },
  primary: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: colors.accent,
    borderRadius: 999,
    paddingHorizontal: spacing.md,
    minHeight: 36,
  },
  primaryText: { color: colors.accentText, fontWeight: "700", fontSize: 13 },
  link: { color: colors.text, fontWeight: "600" },
  shelf: { marginTop: spacing.xl, gap: spacing.md },
  shelfTitle: { color: colors.text, fontSize: 20, fontWeight: "800" },
  seeAll: { color: colors.accent, fontSize: 13, fontWeight: "600" },
  artist: { width: 96 },
  artistContent: { alignItems: "center", gap: spacing.sm },
  artistName: { color: colors.text, fontSize: 13, fontWeight: "600", textAlign: "center" },
});

/** Parrot's look of a Home row: inset to the page edge, roomier gaps, its larger heading and accent "See all". */
const shelf = {
  style: styles.shelf,
  inset: spacing.lg,
  gap: spacing.lg,
  followSky: true,
  titleStyle: styles.shelfTitle,
  seeAllStyle: styles.seeAll,
} as const;

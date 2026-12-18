// TV Home (PAR-TV-03, draft `1a-home-topbar`): under the top bar, the "Jump back in" card with the last listening
// session on this TV, as on the phone and desktop (PAR-HOME-01): the song that was playing as the title, its album and
// artist under it as links the remote can focus (they open the album and the artist pages), its album's cover, Resume
// at the time the song was left at (or Play, or Pause while it plays), which puts the whole last queue back, and the
// song's wave with the played part in green. No Shuffle: the card resumes the session, it does not start a new one.
// Nothing played on this TV yet: "Start listening" with the library's first album. Then the "Recently played" row of
// album cards, the "Recently added" row (the library's newest albums, right under "Recently played") and the "Your
// artists" row of round photos, each with "See all". What it picks is `homeJump`, `homeView` and `homeRecentlyAdded`
// from @space/parrot-core, the same on every surface; "Recently added"'s "See all" opens the albums newest added first.
import React from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { Pause, Play } from "lucide-react-native";
import { showsPause } from "@space/mobile-audio-playback";
import { MobileLibraryLoading, SkyCover, useSkyScroll } from "@space/mobile-shell/components";
import { useTranslation } from "@space/mobile-shell/i18n";
import { scopeLogger } from "@space/mobile-shell/logger";
import { TvPillButton } from "@space/mobile-shell/tv/TvPillButton";
import { TvFocusable } from "@space/mobile-shell/tv/TvFocusable";
import { TvBody, TvEyebrow, TvTitle } from "@space/mobile-shell/tv/TvText";
import { TV_COLOR, TV_SPACE, TV_TYPE } from "@space/mobile-shell/tv/tokens";
import { tvHomeCardWidth } from "@space/mobile-shell/tv/layout";
import { useTvScale, useTvStyles } from "@space/mobile-shell/tv/tvScale";
import { libraryContent } from "@space/shared/libraryContent";
import {
  formatDuration,
  homeAlbumDetail,
  homeAlbumStart,
  homeJump,
  homeRecentlyAdded,
  homeView,
  parrotCoverThumbKey,
  type HistoryAlbum,
  type ParrotAlbumSort,
} from "@space/parrot-core";
import { PARROT_MASCOT } from "../brand";
import { listAlbums, listArtists, listSongs } from "../lib/library";
import { nowPlayingOf } from "../lib/nowPlaying";
import { resumeSavedQueue } from "../lib/resumeQueue";
import { musicUserPause } from "../lib/streamSlot";
import { ParrotArt } from "../screens/art";
import { useListeningHistory, useSavedQueue } from "../state/history";
import { useSession } from "../state/session";
import { usePlayerState } from "../state/usePlayerState";
import { useQuery } from "../state/useQuery";
import { TvCardRow } from "@space/mobile-shell/tv/TvCardRow";
import { TvAlbumCard, TvArtistCard, TvWave, tvCardHeight } from "./TvMusicParts";
import { useTvPages, useTvPlay } from "./tvPages";

const log = scopeLogger("parrot.tv.home");

/** Draft `.artist` 150 px wide with a 52 px gap, `.hero .cover` 220 px. */
const ARTIST_WIDTH = 75;
const ARTIST_GAP = 26;
const HERO_COVER = 110;

/** What the library says while it is not open: still loading, missing, failed or empty. */
export const TvLibraryState = ({ kind, error }: { kind: "loading" | "empty" | "missing" | "error"; error?: string | null }) => {
  const { t } = useTranslation();
  const styles = useTvStyles(baseStyles);
  if (kind === "loading") return <MobileLibraryLoading app="parrot" source={PARROT_MASCOT} label={t("parrot.library.loading")} />;
  return (
    <View style={styles.state} testID={`tv-library-${kind}`}>
      <TvBody muted>{kind === "error" ? t("parrot.library.openFailed", { error: error ?? "" }) : t("parrot.library.noAlbums")}</TvBody>
    </View>
  );
};

export const TvHomeSection = ({ onSeeAll }: { onSeeAll: (albumSort?: ParrotAlbumSort) => void }) => {
  const { t } = useTranslation();
  const { library } = useSession();
  const version = library.status === "ready" ? library.version : -1;
  const data = useQuery(async () => {
    const [albums, artists, songs] = await Promise.all([listAlbums(), listArtists(), listSongs()]);
    return { albums, artists, songs };
  }, [version]);
  const history = useListeningHistory();
  const savedQueue = useSavedQueue();
  const { push } = useTvPages();
  const { play, starting } = useTvPlay();
  const player = usePlayerState(1000);
  const now = nowPlayingOf(player);
  const scale = useTvScale();
  const styles = useTvStyles(baseStyles);
  const skyScroll = useSkyScroll();

  if (library.status === "missing") return <TvLibraryState kind="missing" />;
  if (library.status === "error") return <TvLibraryState kind="error" error={library.error} />;
  const { albums, artists, songs } = (library.status === "ready" ? data.data : null) ?? { albums: [], artists: [], songs: [] };
  const content = libraryContent({ itemCount: albums.length, settled: library.status === "ready" && data.answered });
  if (content === "loading") return <TvLibraryState kind="loading" />;
  if (content === "empty") return <TvLibraryState kind="empty" />;

  const view = homeView(history, albums, artists, songs);
  const added = homeRecentlyAdded(albums);
  // The last session: the song playing or paused now (a paused one yields to a session saved later on another device),
  // else the last queue saved, else the history's last album.
  const jump = homeJump(view, savedQueue, songs, now && player ? { ...now, positionMs: player.positionMs, playing: showsPause(player) } : null);
  const session = jump?.kind === "session" ? jump : null;
  const button = session?.button ?? null;
  const cardAlbum = jump?.kind === "start" ? jump.album : session ? (albums.find((album) => album.id === session.track.albumId) ?? null) : null;
  const waveTrack = session?.track;
  const playAlbum = (albumId: string, entry: HistoryAlbum | null) => {
    const start = homeAlbumStart(songs, albumId, entry, false);
    if (start.tracks.length === 0) return;
    log.info("play_album", { albumId, index: start.index, startMs: start.startMs });
    const album = albums.find((row) => row.id === albumId);
    void play(start.tracks, start.index, album ? { title: album.title, cover: album } : undefined, { shuffle: false, startPositionMs: start.startMs });
  };
  const onPrimary = () => {
    log.info("jump_press", { kind: jump?.kind ?? null, button: button?.kind ?? null, live: button?.live ?? false, restored: Boolean(session?.restored) });
    if (button?.live) return void (button.kind === "pause" ? musicUserPause.pause() : musicUserPause.play());
    // Resume puts the last queue back (PAR-HOME-01): its songs, its order, the songs before for Previous, its song
    // where it stopped, shuffle and repeat.
    if (session?.restored) return void resumeSavedQueue(play, session.restored);
    if (session) return playAlbum(session.track.albumId, session.entry);
    if (jump?.kind === "start") playAlbum(jump.album.id, null);
  };
  const openAlbum = (albumId: string) => push({ kind: "album", albumId });
  const artistId = session?.track.artistId ?? null;
  const cardWidth = tvHomeCardWidth(scale);

  return (
    <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false} {...skyScroll}>
      {jump ? (
        <SkyCover style={styles.hero} testID="tv-home-jump">
          <ParrotArt
            seed={cardAlbum?.id ?? session?.track.albumId ?? ""}
            size={HERO_COVER * scale}
            radius={8 * scale}
            coverKey={
              cardAlbum
                ? parrotCoverThumbKey(cardAlbum)
                : session
                  ? parrotCoverThumbKey({ coverObjectKey: session.track.coverObjectKey ?? null, coverThumbObjectKey: session.track.coverThumbObjectKey ?? null })
                  : null
            }
            playing={now !== null && now.trackId === session?.track.id}
          />
          <View style={styles.heroText}>
            <TvEyebrow>{session ? t("shell.home.jumpBackIn") : t("shell.home.startListening")}</TvEyebrow>
            <TvTitle size="hero" numberOfLines={1} style={styles.heroTitle} testID="tv-home-jump-title">
              {session ? session.track.title : jump.kind === "start" ? jump.album.title : ""}
            </TvTitle>
            {session ? (
              <View style={styles.heroLinks} testID="tv-home-jump-detail">
                <TvFocusable
                  testID="tv-home-jump-album"
                  accessibilityRole="link"
                  disabled={!cardAlbum}
                  onPress={() => cardAlbum && openAlbum(cardAlbum.id)}
                  style={styles.heroLink}
                >
                  <TvBody muted numberOfLines={1}>
                    {cardAlbum?.title ?? session.track.albumTitle}
                  </TvBody>
                </TvFocusable>
                <TvBody muted>·</TvBody>
                <TvFocusable
                  testID="tv-home-jump-artist"
                  accessibilityRole={artistId ? "link" : undefined}
                  disabled={!artistId}
                  onPress={() => artistId && push({ kind: "artist", artistId, name: session.track.artistName })}
                  style={styles.heroLink}
                >
                  <TvBody muted numberOfLines={1}>
                    {session.track.artistName || t("shell.library.unknownArtist")}
                  </TvBody>
                </TvFocusable>
              </View>
            ) : jump.kind === "start" ? (
              <TvBody muted numberOfLines={1} testID="tv-home-jump-detail">
                {homeAlbumDetail(jump.album, t("shell.library.unknownArtist"), t("parrot.library.songs", { count: jump.album.trackCount }))}
              </TvBody>
            ) : null}
            <View style={styles.heroActions}>
              <TvPillButton
                testID="tv-home-resume"
                variant="primary"
                hasTVPreferredFocus
                disabled={starting !== null}
                icon={button?.kind === "pause" ? Pause : Play}
                filledIcon
                label={
                  button?.kind === "pause"
                    ? t("player.controls.pause")
                    : button?.kind === "resume"
                      ? t("shell.home.resume", { time: formatDuration(button.positionMs) })
                      : t("player.controls.play")
                }
                onPress={onPrimary}
              />
            </View>
          </View>
          <TvWave
            style={styles.heroWave}
            seed={waveTrack?.id ?? cardAlbum?.id ?? ""}
            progress={waveTrack?.durationMs && button ? Math.min(1, button.positionMs / waveTrack.durationMs) : 0}
            height={28}
            bars={72}
          />
        </SkyCover>
      ) : null}

      <TvCardRow
        testID="tv-home-albums"
        title={view.played ? t("shell.home.recentlyPlayed") : t("parrot.library.view.albums")}
        items={view.albums}
        keyOf={(album) => album.id}
        cardWidth={cardWidth}
        cardHeight={tvCardHeight(cardWidth, scale)}
        gap={TV_SPACE.posterGap}
        seeAll={{ label: t("shell.home.seeAll"), onPress: () => onSeeAll() }}
        renderCard={(album, _index, onFocus) => (
          <TvAlbumCard album={album} width={cardWidth} playing={now?.albumId === album.id ? { animated: now.playing } : null} onOpen={openAlbum} onFocus={onFocus} />
        )}
      />

      {added.length > 0 ? (
        <TvCardRow
          testID="tv-home-added"
          title={t("shell.home.recentlyAdded")}
          items={added}
          keyOf={(album) => album.id}
          cardWidth={cardWidth}
          cardHeight={tvCardHeight(cardWidth, scale)}
          gap={TV_SPACE.posterGap}
          seeAll={{ label: t("shell.home.seeAll"), onPress: () => onSeeAll("recent") }}
          renderCard={(album, _index, onFocus) => (
            <TvAlbumCard album={album} width={cardWidth} playing={now?.albumId === album.id ? { animated: now.playing } : null} onOpen={openAlbum} onFocus={onFocus} />
          )}
        />
      ) : null}

      {view.artists.length > 0 ? (
        <TvCardRow
          testID="tv-home-artists"
          title={t("shell.home.yourArtists")}
          items={view.artists}
          keyOf={(artist) => artist.id}
          cardWidth={ARTIST_WIDTH * scale}
          cardHeight={tvCardHeight(ARTIST_WIDTH * scale, scale)}
          gap={ARTIST_GAP}
          seeAll={{ label: t("shell.home.seeAll"), onPress: () => onSeeAll() }}
          renderCard={(artist, _index, onFocus) => (
            <TvArtistCard artist={artist} width={ARTIST_WIDTH * scale} onOpen={(row) => push({ kind: "artist", artistId: row.id, name: row.name })} onFocus={onFocus} />
          )}
        />
      ) : null}
    </ScrollView>
  );
};

/** Sizes in design dp: draft px halved (UX-TV-13 scales them with the TV). */
const baseStyles = StyleSheet.create({
  scroll: { paddingBottom: 24, gap: 6 },
  state: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: TV_SPACE.screenX },
  // Draft `.hero`: margin 34px 72px, padding 30px 40px, radius 24, gap 48.
  hero: {
    flexDirection: "row",
    alignItems: "center",
    gap: 24,
    marginTop: 14,
    marginHorizontal: TV_SPACE.screenX,
    paddingVertical: 15,
    paddingHorizontal: 20,
    borderRadius: 12,
    backgroundColor: TV_COLOR.cardOnSky,
    borderWidth: 0.75,
    borderColor: TV_COLOR.borderSoft,
  },
  heroText: { flex: 1, gap: 3 },
  // The album and the artist under the song: each its own remote focus target (PAR-TV-03), like the phone's links.
  heroLinks: { flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 },
  heroLink: { flexShrink: 1, borderRadius: 6, paddingHorizontal: 4, paddingVertical: 2 },
  heroTitle: { ...TV_TYPE.hero },
  heroActions: { flexDirection: "row", gap: 11, marginTop: 12 },
  heroWave: { width: 230 },
});

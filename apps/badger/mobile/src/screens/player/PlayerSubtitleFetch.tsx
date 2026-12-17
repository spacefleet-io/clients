import React, { memo, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, BackHandler, StyleSheet, View } from "react-native";
import { useTranslation } from "@space/mobile-shell/i18n";
import type { MediaDetails } from "@space/shared/libraryTypes";
import { SubtitleFetchPanel } from "../../components/SubtitleFetchPanel";
import { useLibraryActions } from "../../store/library";
import { metadataClient } from "../../lib/metadata/runtime";
import { useNetworkOnline } from "../../lib/networkListener";
import { subtitleFetchPhoneInput, type FetchedSubtitleTrack } from "../../lib/subtitleFetchStore";
import { theme } from "../../theme/theme";

/** How long the "added" panel stays before playback resumes (PLAY-SUBGET-02, same as the computer app). */
export const PLAYER_SUBTITLE_ADDED_MS = 1500;

/**
 * "Get more subtitles…" inside the phone player (PLAY-SUBGET-02): the shared flow drawn over the paused video. The title
 * is read again on open, so a subtitle fetched earlier in this playback is listed as already there (PLAY-SUBGET-18).
 * `onClose` gets the stored track, or null when the user left (Back, or the panel's Back) before the track reached the
 * library: nothing is switched on then. Back on the "added" panel skips the wait, like Escape on the computer.
 * A fetched subtitle replaced by another version (PLAY-SUBGET-18) comes with `replacesId`, the old track's id, so the
 * player puts the new one in its place.
 */
export const PlayerSubtitleFetch = memo(
  ({
    mediaId,
    episodeId,
    onClose,
  }: {
    mediaId: string;
    episodeId: string | null;
    onClose: (added: FetchedSubtitleTrack | null, replacesId?: string | null) => void;
  }) => {
    const online = useNetworkOnline();
    const { i18n } = useTranslation();
    const language = i18n.language;
    const {
      getMediaDetails,
      uploadSubtitleContent,
      addSubtitleTrack,
      setTrackPrefs,
      writeSetting,
      removeSubtitleTrack,
      subtitleObjectInUse,
      deleteStoredObjects,
    } = useLibraryActions();
    const [media, setMedia] = useState<MediaDetails | null>(null);
    /**
     * Set once the track is in the library (the save can no longer be abandoned); switched on when the panel closes,
     * in place of `replacesId` when it replaced a fetched one.
     */
    const stored = useRef<{ track: FetchedSubtitleTrack; replacesId: string | null } | null>(null);
    const onCloseRef = useRef(onClose);
    onCloseRef.current = onClose;
    const close = () => onCloseRef.current(stored.current?.track ?? null, stored.current?.replacesId ?? null);

    useEffect(() => {
      let cancelled = false;
      void getMediaDetails(mediaId, { chunks: false }).then((data) => {
        if (cancelled) return;
        console.info("subtitle_fetch.player.open", JSON.stringify({ mediaId, episodeId, found: Boolean(data), online }));
        if (data) setMedia(data);
        else onCloseRef.current(null);
      });
      return () => {
        cancelled = true;
      };
      // Read once per open; `online` is only logged.
    }, [mediaId, episodeId]);

    // Android Back closes the panel (and resumes) before it can close the player: the later listener runs first.
    useEffect(() => {
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        console.info("subtitle_fetch.player.back", JSON.stringify({ added: Boolean(stored.current), replaces: stored.current?.replacesId ?? null }));
        close();
        return true;
      });
      return () => sub.remove();
    }, []);

    const input = useMemo(
      () =>
        media
          ? subtitleFetchPhoneInput({
              media,
              episodeId,
              uiLanguage: language,
              client: metadataClient,
              actions: {
                uploadSubtitleContent,
                addSubtitleTrack,
                setTrackPrefs,
                writeSetting,
                removeSubtitleTrack,
                subtitleObjectInUse,
                deleteStoredObjects,
              },
              onTrackAdded: (track, replacesId) => {
                stored.current = { track, replacesId };
              },
            })
          : null,
      [
        addSubtitleTrack,
        deleteStoredObjects,
        episodeId,
        language,
        media,
        removeSubtitleTrack,
        setTrackPrefs,
        subtitleObjectInUse,
        uploadSubtitleContent,
        writeSetting,
      ],
    );

    return (
      <View testID="player-subtitle-fetch" style={styles.backdrop}>
        <View style={styles.card}>
          {input ? (
            <SubtitleFetchPanel
              input={input}
              offline={!online}
              autoCloseAfterAddedMs={PLAYER_SUBTITLE_ADDED_MS}
              onClose={close}
            />
          ) : (
            <ActivityIndicator color={theme.colors.text} />
          )}
        </View>
      </View>
    );
  },
);
PlayerSubtitleFetch.displayName = "PlayerSubtitleFetch";

const styles = StyleSheet.create({
  backdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(0,0,0,0.6)",
    alignItems: "center",
    justifyContent: "center",
    padding: 16,
  },
  card: {
    width: "100%",
    maxWidth: 480,
    maxHeight: "90%",
    backgroundColor: theme.colors.surfaceRaised,
    borderRadius: 16,
    padding: 18,
  },
});

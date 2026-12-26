import React, { forwardRef, useEffect, useRef, useState, type RefObject } from "react";
import { BackHandler, Platform, StyleSheet, TVFocusGuideView, type ScrollViewInstance, type StyleProp, type ViewStyle } from "react-native";
import { Captions } from "lucide-react-native";
import { useTranslation } from "@space/mobile-shell/i18n";
import type { TvViewInstance } from "@space/mobile-shell/tv/tvViewInstance";
import type { MediaDetails } from "@space/shared/libraryTypes";
import { subtitleFetchCopy } from "@space/shared/subtitleFetch";
import { SubtitleFetchOverlay } from "../../../components/SubtitleFetchOverlay";
import { useNetworkOnline } from "../../../lib/networkListener";
import { useSubtitleFetchInput } from "../../../lib/useSubtitleFetchInput";
import { useLibraryActions } from "../../../store/library";
import { TvPillButton } from "../../ui";

type TvGetSubtitlesButtonProps = {
  onPress: () => void;
  testID: string;
  /** The scroll view this button ends. */
  scrollRef: RefObject<ScrollViewInstance | null>;
  style?: StyleProp<ViewStyle>;
};

/** "Get subtitles" on the TV title page (PLAY-SUBGET-01); greyed with the reason while offline (PLAY-SUBGET-12). */
export const TvGetSubtitlesButton = forwardRef<TvViewInstance, TvGetSubtitlesButtonProps>(
  ({ onPress, testID, scrollRef, style }, ref) => {
    const { i18n } = useTranslation();
    const online = useNetworkOnline();
    const copy = subtitleFetchCopy(i18n.language);
    const focused = useRef(false);
    // Android scrolls only until the focused view just fits, which leaves the focus ring cut by the screen's edge.
    const showWhole = () => {
      if (focused.current && Platform.OS === "android") scrollRef.current?.scrollToEnd({ animated: true });
    };
    return (
      <TvPillButton
        ref={ref}
        icon={Captions}
        label={online ? copy.title : `${copy.title} · ${copy.offline}`}
        disabled={!online}
        focusable={online}
        accessibilityState={{ disabled: !online }}
        onPress={onPress}
        onFocus={() => {
          focused.current = true;
          showWhole();
        }}
        onBlur={() => {
          focused.current = false;
        }}
        // A subtitle just fetched can take a new line above the button and push it down after it got the focus back.
        onLayout={showWhole}
        style={style}
        testID={testID}
      />
    );
  },
);
TvGetSubtitlesButton.displayName = "TvGetSubtitlesButton";

/**
 * "Get subtitles" over the TV title page (PLAY-SUBGET-01): the flow shared with the phone and the player, for a movie
 * (`episodeId` null) or one episode. The title is read again on open, so a subtitle fetched a moment ago is listed as
 * already there (PLAY-SUBGET-18). The focus stays inside the card; Back closes it and abandons a running save.
 */
export const TvSubtitleFetch = ({ mediaId, episodeId, onClose }: { mediaId: string; episodeId: string | null; onClose: () => void }) => {
  const online = useNetworkOnline();
  const { getMediaDetails } = useLibraryActions();
  const [media, setMedia] = useState<MediaDetails | null>(null);
  const input = useSubtitleFetchInput(media, episodeId);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    let cancelled = false;
    const opened = (data: MediaDetails | null, error?: unknown) => {
      if (cancelled) return;
      console.info(
        "subtitle_fetch.tv_details.open",
        JSON.stringify({ mediaId, episodeId, found: data !== null, online, ...(error ? { error: String(error) } : {}) }),
      );
      if (data) setMedia(data);
      else onCloseRef.current();
    };
    getMediaDetails(mediaId, { chunks: false }).then(opened, (error: unknown) => opened(null, error));
    return () => {
      cancelled = true;
    };
    // Read once per open; `online` is only logged.
  }, [mediaId, episodeId]);

  // The later listener runs first, so Back closes this card before the episode's panel or the page.
  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      console.info("subtitle_fetch.tv_details.back", JSON.stringify({ mediaId, episodeId }));
      onCloseRef.current();
      return true;
    });
    return () => subscription.remove();
  }, [mediaId, episodeId]);

  return (
    <TVFocusGuideView style={StyleSheet.absoluteFill} autoFocus trapFocusUp trapFocusDown trapFocusLeft trapFocusRight>
      <SubtitleFetchOverlay testID="tv-details-subtitle-fetch" input={input} offline={!online} onClose={onClose} />
    </TVFocusGuideView>
  );
};

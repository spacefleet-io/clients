import { useMemo, useRef } from "react";
import { useTranslation } from "@space/mobile-shell/i18n";
import type { MediaDetails } from "@space/shared/libraryTypes";
import type { SubtitleFetchFlowInput } from "@space/shared/subtitleFetchFlow";
import { useLibraryActions } from "../store/library";
import { metadataClient } from "./metadata/runtime";
import { subtitleFetchPhoneInput, type FetchedSubtitleTrack } from "./subtitleFetchStore";

/**
 * The "Get subtitles" flow's input for a film (`episodeId` null) or one episode, wired to this app's library and metadata
 * service: the same on the phone's title page, the TV's title page and the player. Null until the title is read, or when
 * there is nothing to search by.
 */
export const useSubtitleFetchInput = (
  media: MediaDetails | null,
  episodeId: string | null,
  onTrackAdded?: (track: FetchedSubtitleTrack, replacesId: string | null) => void,
): SubtitleFetchFlowInput | null => {
  const { i18n } = useTranslation();
  const uiLanguage = i18n.language;
  const { uploadSubtitleContent, addSubtitleTrack, setTrackPrefs, writeSetting, removeSubtitleTrack, subtitleObjectInUse, deleteStoredObjects } =
    useLibraryActions();
  const onTrackAddedRef = useRef(onTrackAdded);
  onTrackAddedRef.current = onTrackAdded;
  return useMemo(
    () =>
      media
        ? subtitleFetchPhoneInput({
            media,
            episodeId,
            uiLanguage,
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
            onTrackAdded: (track, replacesId) => onTrackAddedRef.current?.(track, replacesId),
          })
        : null,
    [
      addSubtitleTrack,
      deleteStoredObjects,
      episodeId,
      media,
      removeSubtitleTrack,
      setTrackPrefs,
      subtitleObjectInUse,
      uiLanguage,
      uploadSubtitleContent,
      writeSetting,
    ],
  );
};

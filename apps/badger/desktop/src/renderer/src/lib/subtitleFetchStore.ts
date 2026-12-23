import type { MediaDetails } from "@space/shared/libraryTypes";
import { findMediaPlacementId } from "@space/shared/mediaPlacement";
import { storeSubtitleFile, type StoredSubtitleFile, type StoreFetchedSubtitleDeps } from "@space/shared/subtitleFetch";
import { subtitleTimingKey } from "@space/shared/subtitleRetime";
import { subtitlePickPatch, type TrackPrefsPatch } from "@space/shared/trackPrefs";
import { detectSubtitleFileLanguage } from "@space/ingest-core/subtitleLanguageDetection";
import { metadataClient } from "@/lib/metadataTickets";
import type { AddSubtitleTrack } from "@/lib/playbackTypes";

/**
 * How the computer app stores a fetched subtitle (PLAY-SUBGET-01, -02): downloaded through the metadata service,
 * encrypted into the vault on the media's silo like an added subtitle file, added as a track, remembered as the
 * film's or show's subtitle. Shared by the "Get subtitles" dialog and the player's "Get more subtitles…" row.
 * `video` is the episode's or film's frame rate and length, which a file made for another speed is retimed to
 * (PLAY-SUBGET-26); the frame rate the stored file's timing follows is kept as a synced setting (`setSharedSetting`).
 */
export const subtitleFetchStoreDeps = (params: {
  media: MediaDetails;
  episodeId: string | null;
  token: string | null;
  addSubtitleTrack: AddSubtitleTrack;
  setTrackPrefs: (mediaId: string, patch: TrackPrefsPatch) => Promise<void>;
  video: StoreFetchedSubtitleDeps["video"];
  setSharedSetting: (key: string, value: string) => Promise<void>;
}): StoreFetchedSubtitleDeps => {
  const { media, episodeId, token, addSubtitleTrack, setTrackPrefs, video, setSharedSetting } = params;
  return {
    video,
    writeTiming: (objectKey, value) => setSharedSetting(subtitleTimingKey(objectKey), value),
    download: (fileId) => metadataClient.subtitleFile(fileId),
    upload: async (content, format) => {
      if (!token) throw new Error("AUTH_REQUIRED");
      // Per-media silo placement (#145), like an added subtitle file.
      const placementId = findMediaPlacementId(media, episodeId);
      const uploaded = await window.sf?.uploadSubtitleContent?.({ token, content, format, placementId });
      if (!uploaded?.key) throw new Error("subtitle_upload_failed");
      return uploaded.key;
    },
    addTrack: (track) =>
      addSubtitleTrack(media.id, episodeId, track.language, track.label, track.objectKey, track.format, track.source, track.pieces),
    rememberChoice: async (choice) => {
      const patch = subtitlePickPatch(choice);
      if (patch) await setTrackPrefs(media.id, patch);
    },
  };
};

/**
 * "Add a subtitle file…" in the player (PLAY-SUBGET-23): the picked file stored like a fetched subtitle, source
 * "added-file", named by the ingest's language detection (franc) in the app's language, else by the file name.
 * Rejects with `UnreadableSubtitleFileError` before storing anything.
 */
export const storeDesktopSubtitleFile = (
  file: { name: string; content: string },
  params: Omit<Parameters<typeof subtitleFetchStoreDeps>[0], "video"> & { uiLanguage: string }
): Promise<StoredSubtitleFile> =>
  storeSubtitleFile(file, {
    // A file the user picked is stored as it is; it carries no frame rate to retime from.
    ...subtitleFetchStoreDeps({ ...params, video: null }),
    uiLanguage: params.uiLanguage,
    takenLabels: params.media.subtitleTracks
      .filter((track) => (track.episodeId ?? null) === params.episodeId)
      .map((track) => track.label),
    detectLanguage: async (text) => (await detectSubtitleFileLanguage(text))?.language ?? null,
  });

import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@space/ui";
import { SubtitleFetchFlow } from "@space/ui/badger/subtitle-fetch";
import type { MediaDetails } from "@space/shared/libraryTypes";
import {
  replaceFetchedSubtitle,
  storeFetchedSubtitle,
  subtitleFetchCopy,
  subtitleFetchNeedsTitle,
  subtitleFetchTarget,
  subtitleFetchVideo,
  subtitleTitleMatches,
  type SubtitleFetchEntry,
  type SubtitleTitleMatch,
} from "@space/shared/subtitleFetch";
import type { SubtitleFetchFlowInput } from "@space/shared/subtitleFetchFlow";
import { deleteStorageObjects } from "@/api";
import { useAuth } from "@/auth";
import { useLibraryActions } from "@/lib/libraryContext";
import { metadataClient } from "@/lib/metadataTickets";
import { subtitleFetchStoreDeps } from "@/lib/subtitleFetchStore";
import { rendererLogger } from "@/logger";

const log = rendererLogger.child({ scope: "subtitle-fetch-dialog" });

type SubtitleFetchDialogProps = {
  media: MediaDetails;
  /** The episode to get subtitles for; null for a film. */
  episodeId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  offline: boolean;
  /** The subtitle was stored (the player selects it and resumes, PLAY-SUBGET-02). */
  onAdded?: (entry: SubtitleFetchEntry) => void;
  /** Close by itself this long after "added" (the player); omit to wait for Done (the subtitles tab). */
  autoCloseAfterAddedMs?: number;
};

/**
 * "Get subtitles" on the computer app (PLAY-SUBGET-01, -02): the shared flow in a dialog, searching and downloading
 * through the metadata service (PLAY-SUBGET-03) and storing like an added subtitle file, encrypted in the vault.
 * Without a catalog id the user names the film or show first; its match is searched, the media's identification stays
 * as is (PLAY-SUBGET-24). A fetched subtitle is replaced by its next version from the list, once confirmed: the old
 * track is removed and its stored file deleted when nothing else names it (PLAY-SUBGET-18).
 */
export default function SubtitleFetchDialog({
  media,
  episodeId,
  open,
  onOpenChange,
  offline,
  onAdded,
  autoCloseAfterAddedMs,
}: SubtitleFetchDialogProps) {
  const { i18n } = useTranslation();
  const { token } = useAuth();
  const { addSubtitleTrack, setTrackPrefs, setSharedSetting, removeSubtitleTrackNow, getMediaObjectKeys } = useLibraryActions();
  const uiLanguage = i18n.language || "en";
  const copy = subtitleFetchCopy(uiLanguage);
  const target = useMemo(() => subtitleFetchTarget(media, episodeId), [media, episodeId]);
  const needsTitle = useMemo(() => (target ? null : subtitleFetchNeedsTitle(media, episodeId)), [target, media, episodeId]);
  // The file name and the subtitles the media has don't depend on the catalog id: read with a stand-in one when it has none.
  const listing = useMemo(
    () => target ?? (needsTitle ? subtitleFetchTarget(media, episodeId, 0) : null),
    [target, needsTitle, media, episodeId]
  );
  const findTitle = useMemo(
    () =>
      needsTitle
        ? {
            query: needsTitle.query,
            find: async (query: string) => subtitleTitleMatches((await metadataClient.search(needsTitle.type, query)).results),
          }
        : undefined,
    [needsTitle]
  );

  const search = useCallback(
    async (match?: SubtitleTitleMatch) => {
      const searched = match ? subtitleFetchTarget(media, episodeId, match.catalogId) : target;
      if (!searched) return { reachable: true, subtitles: [] };
      return metadataClient.subtitles(searched.request);
    },
    [target, media, episodeId]
  );

  const store = useCallback(
    (entry: SubtitleFetchEntry, report: (stage: "downloading" | "saving") => void) =>
      storeFetchedSubtitle(
        entry,
        report,
        // Retimed to the episode's or film's speed when made for another (PLAY-SUBGET-26).
        subtitleFetchStoreDeps({ media, episodeId, token, addSubtitleTrack, setTrackPrefs, video: subtitleFetchVideo(listing), setSharedSetting })
      ),
    [addSubtitleTrack, episodeId, listing, media, setSharedSetting, setTrackPrefs, token]
  );

  const replace = useCallback<SubtitleFetchFlowInput["replace"]>(
    (track, file, report, signal) =>
      replaceFetchedSubtitle(
        track,
        file,
        report,
        {
          ...subtitleFetchStoreDeps({ media, episodeId, token, addSubtitleTrack, setTrackPrefs, video: subtitleFetchVideo(listing), setSharedSetting }),
          // Resolves only once the library has removed it, before the old file is deleted.
          removeTrack: removeSubtitleTrackNow,
          objectInUse: async (key) => (await getMediaObjectKeys(media.id)).includes(key),
          deleteObject: async (key) => {
            if (!token) throw new Error("NO_TOKEN");
            await deleteStorageObjects(token, [key]);
            log.info({ mediaId: media.id, episodeId, trackId: track.id, key }, "replace subtitle: old file deleted");
          },
          onDeleteFailed: (key, error) =>
            log.warn({ mediaId: media.id, episodeId, trackId: track.id, key, error: String(error) }, "replace subtitle: old file kept"),
        },
        signal
      ),
    [addSubtitleTrack, episodeId, getMediaObjectKeys, listing, media, removeSubtitleTrackNow, setSharedSetting, setTrackPrefs, token]
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md" data-testid="subtitle-fetch-dialog">
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
        </DialogHeader>
        {open ? (
          <SubtitleFetchFlow
            uiLanguage={uiLanguage}
            libraryFileName={listing?.libraryFileName ?? null}
            libraryFrameRate={listing?.libraryFrameRate ?? null}
            existingTracks={listing?.existingTracks ?? []}
            offline={offline}
            findTitle={findTitle}
            search={search}
            store={store}
            replace={replace}
            onAdded={onAdded}
            onClose={() => onOpenChange(false)}
            autoCloseAfterAddedMs={autoCloseAfterAddedMs}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

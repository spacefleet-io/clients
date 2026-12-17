import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useLocalizedOverview } from "@space/metadata-client/react";
import { useTranslation } from "@space/mobile-shell/i18n";
import type { MediaDetails } from "@space/shared/libraryTypes";
import { defaultSeason } from "./defaultSeason";
import { libraryRevision } from "./libraryRevision";
import { scopeLogger } from "@space/mobile-shell/logger";
import { useSubjectGone } from "@space/mobile-shell/screen-watchdog";
import { playEpisode, uploadedEpisodeKeys, uploadedSeasonNumbers } from "./playback/episodeSelection";
import { getAppSettings } from "./appSettings";
import { warmPlayStart } from "./playback/playStartWarm";
import type { EpisodeResume } from "@space/shared/playbackResume";
import { fetchOverview } from "./metadata/runtime";
import { useLocalizedShowDetails } from "./useLocalizedShowDetails";
import { useAuth } from "../store/auth";
import { useLibraryActions, useLibraryStatus } from "../store/library";

const log = scopeLogger("details");

/** The screen's navigation, reduced to what the hook uses: the page regaining focus (the player popped), and the way
 * back when the title is gone (UX-CRASH-02). */
type DetailsNavigation = {
  addListener: (event: "focus" | "blur", listener: () => void) => () => void;
  canGoBack: () => boolean;
  goBack: () => void;
  reset: (state: { index: number; routes: Array<{ name: "Main" }> }) => void;
};

export type MediaDetailsState = {
  /** The title as stored, except a show's episode names and synopses: in the interface language, else English, else
   * the stored ones (LIB-LANG-01). */
  details: MediaDetails | null;
  /** The synopsis in the interface language, else English, else the stored one (LIB-LANG-01). */
  overview: string | null;
  loading: boolean;
  /** The read threw or found nothing: the page shows "could not load" with Retry, never a blank sheet. */
  failed: boolean;
  /** The read answered and the title is not in the library (deleted, or removed by a sync while open): the page says
   * so and goes back (UX-CRASH-02). A read that threw is `failed` only. */
  missing: boolean;
  retry: () => void;
  /** Reads the title again quietly (no "loading", the season tab stays), e.g. after the page deleted a season's files. */
  refresh: () => void;
  /** Per-episode progress (synced `episode_resume_v1`, from any device), refreshed when the player hands the page back.
   * Play's target on a show comes from it (`playEpisode`). */
  episodeResume: Record<string, EpisodeResume>;
  activeSeason: number;
  setActiveSeason: Dispatch<SetStateAction<number>>;
};

/**
 * The details page's data for the phone sheet and the TV page: the title, Play's target and the progress per episode.
 * Read once on open (the progress starts with the details read, #934), and again each time
 * the page regains focus after the library changed (#957): coming back from the player, Play must offer the episode
 * just watched and the progress must be the new one (TV-DETAILS-RESUME-001). A failed read is `failed`, with `retry`.
 * A title that is not there (any read, quiet ones included) shows "no longer in your library" and leaves the page:
 * back to the previous screen, else Home (UX-CRASH-02).
 */
export const useMediaDetailsState = (mediaId: string, navigation: DetailsNavigation, surface: "phone" | "tv"): MediaDetailsState => {
  const { token } = useAuth();
  const { getMediaDetails, getEpisodeResumeMap, getTrackPrefs } = useLibraryActions();
  const { awaitDatasetReady, datasetStatus } = useLibraryStatus();

  const [details, setDetails] = useState<MediaDetails | null>(null);
  const { i18n } = useTranslation();
  const overview = useLocalizedOverview(details, i18n.language, token ? fetchOverview : null);
  const shownDetails = useLocalizedShowDetails(details);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [missing, setMissing] = useState(false);
  // UX-CRASH-02 is judged only while this page is the one on screen: after the viewer's own delete the page pops, and a
  // re-read landing during that pop must not show "gone" and pop a second time.
  const [focused, setFocused] = useState(true);
  const [attempt, setAttempt] = useState(0);
  // Bumped by `refresh`: a quiet re-read after a change made on this page (same attempt, so the season tab stays).
  const [reads, setReads] = useState(0);
  const [episodeResume, setEpisodeResume] = useState<Record<string, EpisodeResume>>({});
  const [activeSeason, setActiveSeason] = useState(1);

  // The library revision of the last read: a focus with no library change since reads nothing.
  const readRevision = useRef(-1);
  // The title and attempt whose outcome is on screen: its details, or "could not load". A re-read for the same pair (a
  // background sync handed out new readers or flipped the metadata dataset) refreshes in place: no "loading", no blank
  // sheet, the page stays as it is until the new read lands. Retry bumps the attempt, so it always shows loading.
  const settled = useRef<{ mediaId: string; attempt: number; shown: boolean } | null>(null);
  const unchangedSinceRead = useCallback(() => {
    const revision = libraryRevision();
    if (revision === readRevision.current) {
      log.debug("focus.unchanged", { surface, mediaId, revision });
      return true;
    }
    readRevision.current = revision;
    return false;
  }, [mediaId, surface]);

  useEffect(() => {
    let mounted = true;
    const run = async () => {
      const before = settled.current;
      const quiet = before?.mediaId === mediaId && before.attempt === attempt;
      // A sync keeps the season tab the viewer is on; a title that appears (first read, or after "could not load") gets its default.
      const keepSeason = quiet && before.shown;
      if (!quiet) {
        setLoading(true);
        setFailed(false);
        setMissing(false);
      }
      try {
        if (!datasetStatus.metadata) await awaitDatasetReady("metadata");
        readRevision.current = libraryRevision();
        const [data, resumeMap] = await Promise.all([
          getMediaDetails(mediaId, { chunks: false }),
          getEpisodeResumeMap(mediaId).catch(() => null),
        ]);
        if (!mounted) return;
        setDetails(data);
        setFailed(data === null);
        setMissing(data === null);
        if (data === null) log.info("title.missing", { surface, quiet });
        settled.current = { mediaId, attempt, shown: data !== null };
        if (data?.type === "tv") {
          if (resumeMap) setEpisodeResume(resumeMap);
          const resumeEpisode = playEpisode(data, resumeMap ?? {}, uploadedEpisodeKeys(data), getAppSettings().showPlayRule);
          log.info("play_target", { surface, mediaId, episodeId: resumeEpisode?.id ?? null, saved: Object.keys(resumeMap ?? {}).length });
          if (!keepSeason) {
            const withFiles = uploadedSeasonNumbers(uploadedEpisodeKeys(data));
            const season = defaultSeason(
              data.seasons.map((item) => item.seasonNumber),
              resumeEpisode?.seasonNumber ?? null,
              withFiles,
            );
            log.info("default_season", { surface, mediaId, season, resumeSeason: resumeEpisode?.seasonNumber ?? null, seasonsWithFiles: [...withFiles] });
            setActiveSeason(season);
          }
        }
        if (data) {
          const playTarget = playEpisode(data, resumeMap ?? {}, uploadedEpisodeKeys(data), getAppSettings().showPlayRule);
          warmPlayStart({ token, mediaId, details: data, episodeId: playTarget?.id ?? null, readTrackPrefs: getTrackPrefs });
        }
        log.info(quiet ? "refreshed" : "loaded", {
          surface,
          mediaId,
          attempt,
          found: data !== null,
          type: data?.type ?? null,
          files: data?.files.length ?? 0,
          formats: data?.formats.length ?? 0,
          trailers: data?.trailers?.length ?? 0,
          cast: data?.cast.length ?? 0,
        });
      } catch (error) {
        if (!mounted) return;
        if (quiet) {
          // The page stays as it is (the last good read, or "could not load"): the next sync retries.
          log.warn("refresh.failed", { surface, mediaId, attempt, reason: "sync", error: error instanceof Error ? error.message : String(error) });
        } else {
          log.error("load.failed", { surface, mediaId, attempt, error: error instanceof Error ? error.message : String(error) });
          setDetails(null);
          setFailed(true);
          settled.current = { mediaId, attempt, shown: false };
        }
      }
      if (mounted) setLoading(false);
    };
    void run();
    return () => {
      mounted = false;
    };
  }, [attempt, awaitDatasetReady, datasetStatus.metadata, getEpisodeResumeMap, getMediaDetails, getTrackPrefs, mediaId, reads, surface, token]);

  const isShow = details?.type === "tv";
  const isMovie = details?.type === "movie";
  useEffect(() => {
    if (!isShow && !isMovie) return undefined;
    let cancelled = false;
    const unsubscribe = navigation.addListener("focus", () => {
      if (unchangedSinceRead()) return;
      if (isShow) {
        void getEpisodeResumeMap(mediaId)
          .then((map) => {
            if (cancelled) return;
            log.info("refreshed", { surface, mediaId, type: "tv", episodes: Object.keys(map).length });
            setEpisodeResume(map);
          })
          .catch((error) => log.warn("refresh.failed", { surface, mediaId, error: String(error) }));
        return;
      }
      // A movie's progress lives on the title itself: read it again.
      void getMediaDetails(mediaId, { chunks: false })
        .then((data) => {
          if (cancelled) return;
          if (!data) {
            // Deleted while the player or another page was on top: not a failed read, the title is gone (UX-CRASH-02).
            log.info("title.missing", { surface, quiet: true, on: "focus" });
            setMissing(true);
            return;
          }
          log.info("refreshed", { surface, mediaId, type: "movie", progressPct: data.progressPct });
          setDetails(data);
        })
        .catch((error) => log.warn("refresh.failed", { surface, mediaId, error: String(error) }));
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [getEpisodeResumeMap, getMediaDetails, isMovie, isShow, mediaId, navigation, surface, unchangedSinceRead]);

  const retry = useCallback(() => {
    log.info("retry", { surface, mediaId });
    setAttempt((n) => n + 1);
  }, [mediaId, surface]);

  const refresh = useCallback(() => {
    log.info("refresh", { surface, mediaId });
    setReads((n) => n + 1);
  }, [mediaId, surface]);

  useEffect(() => {
    const offFocus = navigation.addListener("focus", () => setFocused(true));
    const offBlur = navigation.addListener("blur", () => {
      log.debug("blur", { surface, mediaId });
      setFocused(false);
    });
    return () => {
      offFocus();
      offBlur();
    };
  }, [mediaId, navigation, surface]);

  useSubjectGone({
    gone: missing && focused,
    kind: "title",
    textKey: "notify.screen.titleGone",
    leave: () => {
      const back = navigation.canGoBack();
      log.info("title.missing_leave", { surface, to: back ? "previous" : "home" });
      if (back) navigation.goBack();
      else navigation.reset({ index: 0, routes: [{ name: "Main" }] });
    },
  });

  return { details: shownDetails, overview, loading, failed, missing, retry, refresh, episodeResume, activeSeason, setActiveSeason };
};

import type { MediaDetails, MediaRow } from "@space/shared/libraryTypes";
import type { EpisodeResume } from "@space/shared/playbackResume";
import { playEpisode, uploadedEpisodeKeys } from "../../lib/playback/episodeSelection";
import { getAppSettings } from "../../lib/appSettings";
import type { RootStackParamList } from "../../navigation/AppNavigator";

type PlayerParams = RootStackParamList["Player"];

/**
 * The player route for Home's Resume / Start over (UX-TV-05): a film plays itself; a show plays the episode its Play
 * button would (`pickShowPlayEpisode` on the synced resume points), so the card and the title page agree.
 */
export const continuePlayerParams = async (
  item: MediaRow,
  startAt: "resume" | "startOver",
  getMediaDetails: (mediaId: string, options?: { chunks?: boolean }) => Promise<MediaDetails | null>,
  getEpisodeResumeMap: (mediaId: string) => Promise<Record<string, EpisodeResume>>,
): Promise<PlayerParams> => {
  const base = { mediaId: item.id, backdropPath: item.backdropPath, posterPath: item.posterPath, startAt };
  if (item.type !== "tv") return { ...base, episodeId: null };
  const [details, resume] = await Promise.all([
    getMediaDetails(item.id, { chunks: false }),
    getEpisodeResumeMap(item.id).catch((error: unknown) => {
      console.warn("continue.resume_map.failed", JSON.stringify({ mediaId: item.id, error: String(error) }));
      return {};
    }),
  ]);
  const target = playEpisode(details, resume, uploadedEpisodeKeys(details), getAppSettings().showPlayRule);
  console.info("continue.target", JSON.stringify({ mediaId: item.id, startAt, episodeId: target?.id ?? null, saved: Object.keys(resume).length }));
  return { ...base, episodeId: target?.id ?? null };
};

import type { MediaDetails, MediaEpisode } from "@space/shared/libraryTypes";
import type { EpisodeResume } from "@space/shared/playbackResume";
import { pickShowPlayEpisode, type ShowPlayRule } from "@space/shared/showPlayEpisode";

/** Key of an episode in the set returned by `uploadedEpisodeKeys`. */
export const episodeFileKey = (seasonNumber: number, episodeNumber: number): string => `${seasonNumber}-${episodeNumber}`;

/** `season-episode` keys of the episodes of a show that have a file (a show lists episodes it has no file for). */
export const uploadedEpisodeKeys = (details: MediaDetails | null): Set<string> => {
  if (!details || details.type !== "tv") return new Set<string>();
  return new Set(
    details.files
      .filter((file) => typeof file.season === "number" && typeof file.episode === "number")
      .map((file) => episodeFileKey(file.season as number, file.episode as number)),
  );
};

/** Seasons with at least one episode file. */
export const uploadedSeasonNumbers = (keys: ReadonlySet<string>): Set<number> => {
  const seasons = new Set<number>();
  keys.forEach((key) => {
    const [season] = key.split("-");
    seasons.add(Number(season));
  });
  return seasons;
};

/**
 * The episode a show's Play button starts (`pickShowPlayEpisode`, PLAY-RESUME-03) under the profile's `rule`, from the
 * synced resume points (`episode_resume_v1`), the same on every device: a save on the computer moves the phone's and
 * the TV's pick too.
 */
export const playEpisode = (
  details: MediaDetails | null,
  resume: Readonly<Record<string, EpisodeResume>>,
  keys: ReadonlySet<string>,
  rule: ShowPlayRule,
): MediaEpisode | null => {
  if (!details || details.type !== "tv") return null;
  const episodes = [...details.episodes].sort((a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber);
  return pickShowPlayEpisode(episodes, {
    hasFile: (episode) => keys.has(episodeFileKey(episode.seasonNumber, episode.episodeNumber)),
    saveOf: (episode) => {
      const saved = resume[episode.id];
      if (!saved) return null;
      const at = saved.updatedAt ? Date.parse(saved.updatedAt) : Number.NaN;
      return {
        progressPct: saved.progressPct,
        positionSeconds: saved.positionSeconds,
        durationSeconds: saved.durationSeconds,
        seq: saved.seq ?? null,
        savedAtMs: Number.isFinite(at) ? at : null,
        writer: saved.writer ?? null,
      };
    },
    rule,
  });
};

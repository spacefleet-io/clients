import { getProgressBand, type ProgressBand } from "./progressBand";

/**
 * A show episode's synced resume point (`episode_resume_v1:<episodeId>`), as every Badger app reads it. The same
 * row on every device, so the pick below is the same on the computer, the phone, the TV and the web.
 */
export type ShowEpisodeSave = {
  progressPct: number;
  positionSeconds?: number | null;
  durationSeconds?: number | null;
  /** From the episode's skip markers, when known: past it the episode counts as watched. */
  creditsStartSeconds?: number | null;
  /** When the save was written (ms since epoch), on any device; null or 0 when unknown. */
  savedAtMs: number | null;
};

/**
 * How a show's main Play picks its episode (LIB-DETAIL-01). The one place the rule is chosen for every Badger app:
 * - `earliest-unfinished`: the first episode with a file not yet watched, in show order; recency is ignored.
 * - `latest-part-watched`: the episode left part-watched most recently (by its synced save), else the first
 *   episode with a file not yet watched.
 * Both fall back to the first episode with a file once everything is watched.
 */
export type ShowPlayRule = "earliest-unfinished" | "latest-part-watched";
// Chris 2026-05-25 (66d80ac5a, Plex On Deck / Jellyfin Next Up); the one line to change if the pick ever changes.
export const SHOW_PLAY_RULE: ShowPlayRule = "earliest-unfinished";

/** A save's band (credits-aware): under 2 % is a ghost touch ("not-started"), never part-watched. */
export const showEpisodeBand = (save: ShowEpisodeSave | null | undefined): ProgressBand =>
  save
    ? getProgressBand(save.progressPct, {
        positionSeconds: save.positionSeconds ?? null,
        durationSeconds: save.durationSeconds ?? null,
        creditsStartSeconds: save.creditsStartSeconds ?? null,
      })
    : "not-started";

const savedAt = (save: ShowEpisodeSave | null | undefined): number => {
  const at = save?.savedAtMs;
  return typeof at === "number" && Number.isFinite(at) ? at : 0;
};

/**
 * Which episode a show's main Play starts (LIB-DETAIL-01), one helper for every Badger app, fed by the synced resume
 * points so it does not depend on the device. Episodes are in season / episode order.
 */
export const pickShowPlayEpisode = <E extends { id: string }>(
  episodes: readonly E[],
  options: {
    hasFile: (episode: E) => boolean;
    /** The episode's synced resume point; null or undefined when never started. */
    saveOf: (episode: E) => ShowEpisodeSave | null | undefined;
    /** Tests only; apps use `SHOW_PLAY_RULE`. */
    rule?: ShowPlayRule;
  }
): E | null => {
  const rule = options.rule ?? SHOW_PLAY_RULE;
  const withFile = episodes.filter(options.hasFile);
  const firstUnwatched = withFile.find((episode) => showEpisodeBand(options.saveOf(episode)) !== "watched");
  if (rule === "latest-part-watched") {
    let latest: E | null = null;
    let latestAt = -Infinity;
    for (const episode of episodes) {
      const save = options.saveOf(episode);
      if (showEpisodeBand(save) !== "in-progress") continue;
      // A tie (or two saves without a time) keeps show order; a save without a time loses to any dated save.
      if (savedAt(save) > latestAt) {
        latest = episode;
        latestAt = savedAt(save);
      }
    }
    if (latest) return latest;
  }
  return firstUnwatched ?? withFile[0] ?? null;
};

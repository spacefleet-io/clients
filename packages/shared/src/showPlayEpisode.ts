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
  /** The save's place in the show's save order (`seq`, PLAY-RESUME-03); null on a save written before the counter. */
  seq?: number | null;
  /** When the save was written (ms since epoch) by the writing device's clock; null or 0 when unknown. */
  savedAtMs: number | null;
  /** The writing app's id (`writer`), the last tie-break. */
  writer?: string | null;
};

/**
 * How a show's main Play picks its episode (LIB-DETAIL-01), the profile's "Play button" setting (ACCT-SQUAD-03):
 * - `continue` ("Continue where I left off", the default): the episode played most recently, by the synced save order
 *   (`compareShowEpisodeSaves`). Unfinished: resume it. Watched: the next episode with a file after it in show order.
 *   Nothing played: the first episode with a file.
 * - `show-order` ("In show order"): the first episode with a file not yet watched, in show order; recency is ignored.
 * Both fall back to the first episode with a file not yet watched, then to the first episode with a file.
 */
export const SHOW_PLAY_RULES = ["continue", "show-order"] as const;
export type ShowPlayRule = (typeof SHOW_PLAY_RULES)[number];
// Chris 2026-12-04 (chat, "A for play behaviour"): Netflix-style by default; "In show order" is the other choice.
export const DEFAULT_SHOW_PLAY_RULE: ShowPlayRule = "continue";

export const isShowPlayRule = (value: unknown): value is ShowPlayRule =>
  typeof value === "string" && (SHOW_PLAY_RULES as readonly string[]).includes(value);

/** A save's band (credits-aware): under 2 % is a ghost touch ("not-started"), never played. */
export const showEpisodeBand = (save: ShowEpisodeSave | null | undefined): ProgressBand =>
  save
    ? getProgressBand(save.progressPct, {
        positionSeconds: save.positionSeconds ?? null,
        durationSeconds: save.durationSeconds ?? null,
        creditsStartSeconds: save.creditsStartSeconds ?? null,
      })
    : "not-started";

const finite = (value: number | null | undefined): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);

/**
 * PLAY-RESUME-03: which of two saves came later, without trusting any device clock first. The higher `seq` (a save
 * made after the device had synced the other one always has the higher one); for two saves with the same `seq`,
 * made offline at the same time on two devices, the later `savedAtMs`, then the larger `writer`. A save without `seq`
 * (written before the counter) loses to any save with one. Positive when `a` is later.
 */
export const compareShowEpisodeSaves = (a: ShowEpisodeSave, b: ShowEpisodeSave): number =>
  finite(a.seq) - finite(b.seq) ||
  finite(a.savedAtMs) - finite(b.savedAtMs) ||
  ((a.writer ?? "") > (b.writer ?? "") ? 1 : (a.writer ?? "") < (b.writer ?? "") ? -1 : 0);

/**
 * Which episode a show's main Play starts (LIB-DETAIL-01), one helper for every Badger app, fed by the synced resume
 * points so it does not depend on the device. Episodes are every episode of the show in season / episode order,
 * with or without a file on this device (an episode watched elsewhere still moves Play on).
 */
export const pickShowPlayEpisode = <E extends { id: string }>(
  episodes: readonly E[],
  options: {
    hasFile: (episode: E) => boolean;
    /** The episode's synced resume point; null or undefined when never started. */
    saveOf: (episode: E) => ShowEpisodeSave | null | undefined;
    /** The profile's setting (`profileShowPlayRule`). */
    rule: ShowPlayRule;
  }
): E | null => {
  const withFile = episodes.filter(options.hasFile);
  if (options.rule === "continue") {
    let latest = -1;
    let latestSave: ShowEpisodeSave | null = null;
    episodes.forEach((episode, index) => {
      const save = options.saveOf(episode);
      if (!save || showEpisodeBand(save) === "not-started") return;
      if (!latestSave || compareShowEpisodeSaves(save, latestSave) > 0) {
        latest = index;
        latestSave = save;
      }
    });
    if (latestSave) {
      const last = episodes[latest];
      if (showEpisodeBand(latestSave) === "in-progress" && options.hasFile(last)) return last;
      const next = episodes.slice(latest + 1).find(options.hasFile);
      if (showEpisodeBand(latestSave) === "watched" && next) return next;
    }
  }
  return withFile.find((episode) => showEpisodeBand(options.saveOf(episode)) !== "watched") ?? withFile[0] ?? null;
};

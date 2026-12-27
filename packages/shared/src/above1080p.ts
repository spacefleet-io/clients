/**
 * ACCT-PLAN-09: Free, Mini and Starter do not offer videos above 1080p, so an account moves down to one of them only once
 * its library holds none. Only the device can read the library: the app checks, and the server is never told about quality.
 * Portable: no DOM, no node:*.
 */
import { libraryQualityBucket } from "./libraryFacets";
import { PLAN_ORDER, isPlanId } from "./storagePlans";

/** One title with a version above 1080p. `episodes` lists a show's episodes concerned; it is empty for a film. */
export type Above1080pTitle = { id: string; title: string; episodes: Array<{ season: number; episode: number }> };

/** One stored video file with a version above 1080p, as the library names it. */
export type Above1080pFile = { mediaId: string; title: string; season: number | null; episode: number | null };

/** Follows the stored quality label, the one the app shows on the version ("4K", "2K", or the older "2160p", "1440p"). */
export const isAbove1080p = (quality: string | null | undefined): boolean => {
  const bucket = libraryQualityBucket(quality);
  return bucket === "4k" || bucket === "2k";
};

const byTitle = (a: Above1080pTitle, b: Above1080pTitle) => a.title.localeCompare(b.title);

/** One entry per title, by title, each episode once and in order. */
export const groupAbove1080p = (files: Iterable<Above1080pFile>): Above1080pTitle[] => {
  const titles = new Map<string, Above1080pTitle>();
  for (const { mediaId, title, season, episode } of files) {
    let entry = titles.get(mediaId);
    if (!entry) titles.set(mediaId, (entry = { id: mediaId, title, episodes: [] }));
    if (season === null || episode === null) continue;
    if (!entry.episodes.some((known) => known.season === season && known.episode === episode)) {
      entry.episodes.push({ season, episode });
    }
  }
  for (const { episodes } of titles.values()) episodes.sort((a, b) => a.season - b.season || a.episode - b.episode);
  return [...titles.values()].sort(byTitle);
};

/** The same list under the titles the app shows: the ones in the user's language or edited by them. */
export const above1080pWithShownTitles = (
  titles: ReadonlyArray<Above1080pTitle>,
  shown: ReadonlyArray<{ id: string; title: string }>
): Above1080pTitle[] => {
  const names = new Map(shown.map(({ id, title }) => [id, title]));
  return titles.map((entry) => ({ ...entry, title: names.get(entry.id) ?? entry.title })).sort(byTitle);
};

/** True for a move down to a plan without videos above 1080p. A move up, a renewal or a period switch is never checked. */
export const needsAbove1080pCheck = (currentPlan: string, targetPlan: string): boolean => {
  if (!isPlanId(currentPlan) || !isPlanId(targetPlan)) return false;
  const target = PLAN_ORDER.indexOf(targetPlan);
  return target <= PLAN_ORDER.indexOf("tier1") && target < PLAN_ORDER.indexOf(currentPlan);
};

/**
 * INGS-QUAL-06: Free, Mini and Starter take no video above 1080p; Standard takes them and offers a 1080p version beside
 * the original. Which files of an import that concerns, which of them get a 1080p version, and how long making those
 * versions takes on this computer. Pure: no React, no bridge.
 */
import { scheduleReencodes } from "@space/ingest-core/reencodeSchedule";
import { isPictureAbove1080p } from "@space/shared/above1080p";
import type { EditionFileHint } from "@/components/fileIngestionEditionPlan";

/** The 1080p version this computer would make of a file, measured on short pieces of it. */
export type Version1080p =
  | { status: "estimating" }
  | {
      status: "ready";
      durationSeconds: number;
      sizeBytes: number;
      /** Speed of one encode while 1, 2, … of them run at once. */
      videoSpeeds: number[];
      audioSpeed: number | null;
    }
  | { status: "failed" };

type VideoCandidate = {
  id: string;
  probe?: { video: { width: number | null; height: number | null } | null } | null;
  version1080p?: Version1080p;
};

/** The files dropped for one film or episode. */
type Above1080pSlot = {
  candidates: ReadonlyArray<VideoCandidate>;
  selected: ReadonlyArray<{ candidate: { id: string }; quality: string }>;
  /** Files the user already chose not to import (INGS-EDIT-04). */
  skipped: ReadonlySet<string>;
  hints?: ReadonlyMap<string, EditionFileHint>;
  /** Qualities the stored editions this drop joins already have. */
  targetQualities: readonly string[];
};

export const isCandidateAbove1080p = (candidate: VideoCandidate): boolean =>
  isPictureAbove1080p(candidate.probe?.video?.width, candidate.probe?.video?.height);

/**
 * The files above 1080p of one film or episode, for a plan that does not take them: `capped` go up as a 1080p version,
 * `leftOut` do not go up at all, because their edition gets or already has a 1080p version (one per edition).
 */
export const splitAbove1080p = (slot: Above1080pSlot): { capped: string[]; leftOut: string[] } => {
  const above = new Set(
    slot.candidates.filter((candidate) => !slot.skipped.has(candidate.id) && isCandidateAbove1080p(candidate)).map(({ id }) => id),
  );
  if (above.size === 0) return { capped: [], leftOut: [] };
  const editionOf = (id: string) => slot.hints?.get(id)?.editionId ?? "";
  const editionsWith1080p = new Set(
    slot.selected
      .filter((entry) => !above.has(entry.candidate.id) && entry.quality === "1080p")
      .map((entry) => editionOf(entry.candidate.id)),
  );
  const capped = new Set<string>();
  for (const { candidate, quality } of slot.selected) {
    if (!above.has(candidate.id)) continue;
    const edition = editionOf(candidate.id);
    const hint = slot.hints?.get(candidate.id);
    // A file already named "1080p" had its own question against the stored version (Keep mine or Replace).
    const stored = quality !== "1080p" && Boolean(hint?.editionId && !hint.newEdition) && slot.targetQualities.includes("1080p");
    if (stored || editionsWith1080p.has(edition)) continue;
    editionsWith1080p.add(edition);
    capped.add(candidate.id);
  }
  return { capped: [...capped], leftOut: [...above].filter((id) => !capped.has(id)) };
};

/**
 * The files above 1080p of one film or episode whose edition would have no 1080p version, on a plan that takes the
 * originals: one per edition. A file named "1080p" itself already counts as that version.
 */
export const missing1080pVersions = (slot: Above1080pSlot): string[] => {
  const named1080p = new Set(slot.selected.filter((entry) => entry.quality === "1080p").map((entry) => entry.candidate.id));
  return splitAbove1080p(slot).capped.filter((id) => !named1080p.has(id));
};

/** "4K", "2K", or "2K/4K" when the import holds both. A size up to 5 % short of 4K counts as it (INGS-NAME-04). */
export const above1080pResolution = (candidates: ReadonlyArray<VideoCandidate>): string => {
  const names = new Set(
    candidates.map(({ probe }) => (Math.max(probe?.video?.width ?? 0, probe?.video?.height ?? 0) >= 3840 * 0.95 ? "4K" : "2K")),
  );
  return [...names].sort().join("/");
};

/** Wall time to make every 1080p version, run as the import runs them; null until each one is measured. */
export const versions1080pSeconds = (candidates: ReadonlyArray<VideoCandidate>): number | null => {
  const works = candidates.flatMap(({ id, version1080p }) => (version1080p?.status === "ready" ? [{ id, ...version1080p }] : []));
  if (works.length === 0 || works.length < candidates.length) return null;
  return scheduleReencodes(works, Math.min(...works.map((work) => work.videoSpeeds.length))).totalSeconds;
};

/**
 * The desktop ready gate's best-effort watch on the playback metadata (external subtitles and chapters) sf.lua adds
 * to mpv (MPV-SHOW-01 reveals mpv without waiting for it).
 *
 * @bugfix mpv-metadata-budget-reported-as-fault (Bugsink, badger-desktop 0.1.200, 2026-12-21): the watch warned
 * as soon as the 5 s budget passed, and every warning line is a Bugsink issue and an alert (REL-LOG-06). On a busy
 * host mpv can take longer to add a long subtitle list (that run reloaded for a quality switch with 19 subtitles
 * while the computer had just stalled on its disk), which is the designed slow path, not a fault. The watch now goes
 * on past the budget: subtitles that land late log at info, and only metadata still missing after
 * `METADATA_APPLIED_FAULT_MS` warns, naming what mpv has against what was sent.
 */

import { buildGetPropertyCommand, type MpvSendRequest } from "@space/mpv-protocol";

export const METADATA_APPLIED_BUDGET_MS = 5_000;
export const METADATA_APPLIED_FAULT_MS = 30_000;

export type MetadataExpectation = { expectedExternalSubtitles: number; expectedChapters: number };
export type MetadataCounts = { externalSubtitles: number; chapters: number };
export type MetadataAppliedOutcome = "applied" | "applied-late" | "superseded" | "not-applied";

type MetadataWatchLog = {
  info: (fields: Record<string, unknown>, message: string) => void;
  warn: (fields: Record<string, unknown>, message: string) => void;
};

export type WatchMetadataAppliedOptions = {
  expected: MetadataExpectation;
  /** Polls mpv until the expectation holds or `budgetMs` passes (`waitForMetadataApplied`). */
  wait: (expected: MetadataExpectation, budgetMs: number) => Promise<boolean>;
  /** Whether this load is still the one in mpv: a closed player or a newer load (next file, another switch) is no fault. */
  active: () => boolean;
  /** What mpv lists now, for the log lines; null when it cannot be read. */
  readCounts: () => Promise<MetadataCounts | null>;
  log: MetadataWatchLog;
  /** "launch" or "loadfile" (the reload), as in the engine's other gate lines. */
  path: string;
  startedAtMs: number;
  now?: () => number;
};

export const watchMetadataApplied = async ({
  expected,
  wait,
  active,
  readCounts,
  log,
  path,
  startedAtMs,
  now = Date.now,
}: WatchMetadataAppliedOptions): Promise<MetadataAppliedOutcome> => {
  if (await wait(expected, METADATA_APPLIED_BUDGET_MS)) return "applied";
  if (!active()) {
    log.info({ path, elapsedMs: now() - startedAtMs }, "metadata watch: player closed or file replaced before its metadata was applied");
    return "superseded";
  }
  log.info(
    { path, ...expected, live: await readCounts(), budgetMs: METADATA_APPLIED_BUDGET_MS, elapsedMs: now() - startedAtMs },
    `${path} metadata not applied within budget (best-effort, mpv already shown) — still watching`,
  );
  const left = METADATA_APPLIED_FAULT_MS - (now() - startedAtMs);
  if (left > 0 && (await wait(expected, left))) {
    log.info({ path, elapsedMs: now() - startedAtMs }, `${path} metadata applied late`);
    return "applied-late";
  }
  if (!active()) {
    log.info({ path, elapsedMs: now() - startedAtMs }, "metadata watch: player closed or file replaced before its metadata was applied");
    return "superseded";
  }
  log.warn(
    { path, ...expected, live: await readCounts(), elapsedMs: now() - startedAtMs },
    `${path} metadata (subtitles or chapters) still missing in mpv ${METADATA_APPLIED_FAULT_MS / 1000} s after the ready gate`,
  );
  return "not-applied";
};

/** Reads what mpv lists now (external subtitle tracks, chapters), counted as `pollMetadataApplied` counts them. */
export const readMetadataCounts = async (
  send: MpvSendRequest,
): Promise<MetadataCounts | null> => {
  try {
    const [tracks, chapters] = await Promise.all([
      send(buildGetPropertyCommand("track-list")),
      send(buildGetPropertyCommand("chapter-list")),
    ]);
    const trackList = (tracks as { data?: unknown } | null)?.data;
    const chapterList = (chapters as { data?: unknown } | null)?.data;
    if (!Array.isArray(trackList) || !Array.isArray(chapterList)) return null;
    return {
      externalSubtitles: (trackList as Array<{ type?: string; external?: boolean }>).filter(
        (track) => track?.type === "sub" && track?.external === true,
      ).length,
      chapters: chapterList.length,
    };
  } catch {
    return null;
  }
};

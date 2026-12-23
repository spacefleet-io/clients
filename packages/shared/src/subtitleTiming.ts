/**
 * Retiming a subtitle fetched earlier when it is played (PLAY-SUBGET-26). A fetched subtitle stored before retiming
 * existed (or by an app that does not retime) still follows its file's frame rate; when that speed differs from the
 * video's, playback gets the retimed text at once, and the retimed copy replaces the stored one (same name, language,
 * format and source, like "Try another version") so every app plays it in time from then on. The frame rate a stored
 * file's timing follows is recorded per stored file (`subtitleTimingKey`), so a subtitle is never retimed twice.
 */
import {
  releaseSubtitleObjects,
  releaseUnusedObject,
  type FetchedSubtitleTrack,
  type NewSubtitleTrack,
  type ReplaceFetchedSubtitleDeps,
} from "./subtitleFetch";
import { uploadSubtitleWithPieces } from "./subtitleStore";
import type { SubtitleFetchSearchResult } from "./subtitleFetchFlow";
import {
  isKnownFrameRate,
  parseSubtitleTiming,
  retimeFetchedSubtitle,
  subtitleRetimeFactor,
  subtitleTimingValue,
  type SubtitleRetimeVideo,
} from "./subtitleRetime";
import { fetchedSubtitleFileId } from "./subtitleSource";

/** A fetched subtitle as the library stores it: the track and its stored file. */
export type StoredFetchedSubtitle = FetchedSubtitleTrack & { objectKey: string; format: string | null };

/** The frame rate of a fetched file as the subtitle search lists it; `reachable` false when the search could not run. */
export type SubtitleSearchFps = { reachable: boolean; fps: number | null };

export type StoredSubtitleTimingDeps = Pick<
  ReplaceFetchedSubtitleDeps,
  "upload" | "writeTiming" | "removeTrack" | "objectInUse" | "deleteObject" | "onDeleteFailed"
> & {
  /** The stored file's recorded timing (`subtitleTimingKey(objectKey)`), null when none. */
  readTiming: (objectKey: string) => Promise<string | null> | string | null;
  /** The file's frame rate from the film's or episode's subtitle search (`subtitleSearchFps`). */
  searchFps: (fileId: number) => Promise<SubtitleSearchFps>;
  /** Adds the retimed copy; resolves to its track id when the host knows it. */
  addTrack: (track: NewSubtitleTrack) => Promise<string | void>;
};

export type StoredSubtitleTiming = {
  /** The retimed text to play instead of the stored one; null to play the stored one as it is. */
  retimed: string | null;
  /**
   * The retimed copy once it replaced the stored one: its stored file and track id (null when the host does not
   * return one). Null when nothing was replaced, or when storing it failed (logged; checked again on a later play).
   */
  saved: Promise<{ objectKey: string; trackId: string | null } | null>;
};

/** The file's frame rate in a subtitle search's results (PLAY-SUBGET-14); a failed search is unreachable. */
export const subtitleSearchFps = async (search: () => Promise<SubtitleFetchSearchResult>, fileId: number): Promise<SubtitleSearchFps> => {
  try {
    const result = await search();
    if (!result.reachable) return { reachable: false, fps: null };
    return { reachable: true, fps: result.subtitles.find((candidate) => candidate.fileId === fileId)?.fps ?? null };
  } catch {
    return { reachable: false, fps: null };
  }
};

// One check per stored file and session: a second play (or a re-run effect) of the same file reuses the first's text
// and never swaps it again. A check that recorded nothing, or whose copy failed to store, is dropped to run again.
const checks = new Map<string, Promise<StoredSubtitleTiming>>();

const unchanged: StoredSubtitleTiming = { retimed: null, saved: Promise.resolve(null) };

const log = (outcome: string, details: Record<string, unknown>) => console.info(`[subtitle-timing] ${outcome}`, JSON.stringify(details));

/**
 * The stored fetched subtitle `track` as it should play on `video` (PLAY-SUBGET-26); `readContent` reads its stored
 * text, only when it may need retiming. Its timing follows its recorded frame rate, else its file's frame rate in the
 * subtitle search. Retimed with the same rule and guard as a new fetch (`retimeFetchedSubtitle`); a retimed copy is
 * stored in its place. Never throws: a failed step leaves the subtitle as stored. Leaves a subtitle not fetched
 * online alone; records nothing while the video's frame rate is unknown or the search is unreachable, so a later
 * play checks again.
 */
export const checkStoredSubtitleTiming = (
  track: StoredFetchedSubtitle,
  readContent: () => Promise<string>,
  video: SubtitleRetimeVideo | null,
  deps: StoredSubtitleTimingDeps
): Promise<StoredSubtitleTiming> => {
  const running = checks.get(track.objectKey);
  if (running) return running.then((first) => ({ retimed: first.retimed, saved: Promise.resolve(null) }));
  let settled = true;
  const check = run(track, readContent, video, deps, () => (settled = false)).catch((error: unknown) => {
    log("failed", { trackId: track.id, error: String(error) });
    settled = false;
    return unchanged;
  });
  checks.set(track.objectKey, check);
  void check
    .then((result) => result.saved)
    .then(() => {
      if (!settled) checks.delete(track.objectKey);
    });
  return check;
};

const run = async (
  track: StoredFetchedSubtitle,
  readContent: () => Promise<string>,
  video: SubtitleRetimeVideo | null,
  deps: StoredSubtitleTimingDeps,
  unsettled: () => void
): Promise<StoredSubtitleTiming> => {
  const fileId = fetchedSubtitleFileId(track.source);
  const base = { trackId: track.id, videoFps: video?.frameRate ?? null, format: track.format };
  if (fileId === null) {
    log("kept", { ...base, reason: "not-fetched-file" });
    return unchanged;
  }
  if (!isKnownFrameRate(video?.frameRate)) {
    unsettled();
    log("unchecked", { ...base, reason: "video-frame-rate-unknown" });
    return unchanged;
  }
  const recorded = parseSubtitleTiming(await deps.readTiming(track.objectKey));
  let fps = recorded;
  if (fps === null) {
    const found = await deps.searchFps(fileId);
    if (!found.reachable) {
      unsettled();
      log("unchecked", { ...base, reason: "search-unreachable" });
      return unchanged;
    }
    fps = isKnownFrameRate(found.fps) ? found.fps : "unknown";
  }
  const record = async () => {
    if (recorded === null) await deps.writeTiming(track.objectKey, subtitleTimingValue(fps === "unknown" ? null : fps));
  };
  if (fps === "unknown") {
    await record();
    log("kept", { ...base, recorded, reason: "subtitle-frame-rate-unknown" });
    return unchanged;
  }
  const keep = async () => {
    await record();
    log("kept", { ...base, recorded, subtitleFps: fps });
    return unchanged;
  };
  // Same speed: nothing to read.
  if (subtitleRetimeFactor(video?.frameRate, fps) === null) return keep();
  const stored = { format: track.format ?? "", content: await readContent() };
  const retimed = retimeFetchedSubtitle(stored, video, fps);
  if (retimed === stored) return keep();
  log("retimed", { ...base, recorded, subtitleFps: fps });
  const saved = replaceStored(track, retimed.content, video!.frameRate!, deps).catch((error: unknown) => {
    unsettled();
    log("copy not stored", { trackId: track.id, error: String(error) });
    return null;
  });
  return { retimed: retimed.content, saved };
};

/** Stores the retimed copy in place of `track` the way "Try another version" does: new row first, then the old one goes. */
const replaceStored = async (track: StoredFetchedSubtitle, content: string, videoFps: number, deps: StoredSubtitleTimingDeps) => {
  const format = track.format ?? "";
  const release = (key: string) => releaseUnusedObject(key, deps);
  const { objectKey, pieces } = await uploadSubtitleWithPieces(content, format, { upload: deps.upload, release });
  let trackId: string | null;
  try {
    await deps.writeTiming(objectKey, subtitleTimingValue(videoFps));
    trackId = (await deps.addTrack({ language: track.language, label: track.label, objectKey, format, source: track.source, pieces })) || null;
  } catch (error) {
    await releaseSubtitleObjects({ objectKey, pieces }, deps);
    throw error;
  }
  await deps.removeTrack(track.id);
  if (track.objectKey !== objectKey) await releaseSubtitleObjects(track, deps);
  log("copy stored", { trackId: track.id, newTrackId: trackId });
  return { objectKey, trackId };
};

/**
 * Step: extract — produces source-quality DASH segments, chunks them, and
 * encrypts each chunk with the user's master key. Resumable via on-disk
 * MediaJobStateStore (`encodingComplete` short-circuits already-finished
 * outputs; segment-uploaded flags stay scoped to the upload step).
 *
 * Output shape (`step.outputs.extractResult`): {@link ExtractResult} from
 * `./deps`. Carries `jobDir`, the full `JobState` (so the `upload` step can
 * read pending segments), and a convenience `segmentCount`.
 *
 * Honors abort: the deps layer kills the running ffmpeg child via the
 * `AbortSignal` and any partial DASH directory will be picked up on the next
 * run via `MediaJobStateStore`. We do NOT rm -rf `<jobDir>/source/` on abort —
 * the explicit resume path is the safer behavior.
 *
 * NOTE: this step does the encode + chunk + encrypt. Upload is the next step.
 * The deps adapter is responsible for skipping outputs whose `encodingComplete`
 * is already true (the existing legacy short-circuit).
 */

import type { StepHandler } from "@space/runtime-jobs-engine/engineV2";
import { defaultEditionId } from "@space/shared/mediaEditions";
import { getBadgerStepDeps, type CheckImportTracksInput } from "./deps";
import { resolveJobPlacementId } from "./placement";
import { runWithStepLog } from "./jobLog";

const requireString = (
  payload: Record<string, unknown>,
  key: string,
  errorCode: string
): string => {
  const value = payload[key];
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(errorCode);
  }
  return value;
};

type TrackOverride = { index: number; language: string; label: string };

const readTrackOverrides = (
  payload: Record<string, unknown>,
  key: "audioOverrides" | "subtitleOverrides"
): TrackOverride[] => {
  const raw = payload[key];
  if (!Array.isArray(raw)) return [];
  const result: TrackOverride[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const o = entry as Record<string, unknown>;
    if (
      typeof o.index === "number" &&
      Number.isInteger(o.index) &&
      o.index >= 0 &&
      typeof o.language === "string" &&
      typeof o.label === "string"
    ) {
      result.push({ index: o.index, language: o.language, label: o.label });
    }
  }
  return result;
};

/** INGS-DEDUP-01/02: a kept-track list (per-kind indexes); undefined when absent (every track). */
const readTrackIndexes = (
  payload: Record<string, unknown>,
  key: "audioTrackIndexes" | "subtitleTrackIndexes"
): number[] | undefined => {
  const raw = payload[key];
  if (!Array.isArray(raw)) return undefined;
  return raw.filter((value): value is number => Number.isInteger(value) && value >= 0);
};

const positiveNumber = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;

/**
 * INGS-DEDUP-01 / INGS-EDIT-09: what the dropped file is compared with — the stored tracks of its title, episode and
 * edition (none for a new edition or a title not stored yet) and the other files of its drop in that edition.
 */
const readDedupScope = (
  payload: Record<string, unknown>,
  jobMediaId: string | null
): Pick<CheckImportTracksInput, "mediaId" | "season" | "episode" | "editionId" | "siblings"> => {
  const hints = payload.hints && typeof payload.hints === "object" ? (payload.hints as Record<string, unknown>) : {};
  const season = positiveNumber(hints.season);
  const episode = positiveNumber(hints.episode);
  const mediaId = jobMediaId && jobMediaId.length > 0 ? jobMediaId : null;
  const newEdition = hints.newEdition !== undefined && hints.newEdition !== null;
  const editionId =
    mediaId === null || newEdition
      ? null
      : typeof hints.editionId === "string" && hints.editionId.length > 0
        ? hints.editionId
        : defaultEditionId(mediaId, season, episode);
  const siblings: CheckImportTracksInput["siblings"] = [];
  if (Array.isArray(payload.dedupSiblings)) {
    for (const entry of payload.dedupSiblings) {
      if (!entry || typeof entry !== "object") continue;
      const sibling = entry as Record<string, unknown>;
      const { filename, height } = sibling;
      if (typeof filename !== "string" || filename.length === 0) continue;
      siblings.push({
        filename,
        height: typeof height === "number" ? height : null,
        audioTrackIndexes: readTrackIndexes(sibling, "audioTrackIndexes"),
        subtitleTrackIndexes: readTrackIndexes(sibling, "subtitleTrackIndexes"),
      });
    }
  }
  return { mediaId, season, episode, editionId, siblings };
};

export const extractStepHandler: StepHandler = async (ctx) => {
  if (ctx.signal.aborted) throw new Error("CANCELLED");
  const deps = getBadgerStepDeps();
  const userId = requireString(
    ctx.job.payload,
    "userId",
    "STEP_EXTRACT_MISSING_USER_ID"
  );
  const filename = requireString(
    ctx.job.payload,
    "filename",
    "STEP_EXTRACT_MISSING_FILENAME"
  );
  const audioOverrides = readTrackOverrides(ctx.job.payload, "audioOverrides");
  const subtitleOverrides = readTrackOverrides(
    ctx.job.payload,
    "subtitleOverrides"
  );
  let audioTrackIndexes = readTrackIndexes(ctx.job.payload, "audioTrackIndexes");
  let subtitleTrackIndexes = readTrackIndexes(ctx.job.payload, "subtitleTrackIndexes");
  ctx.reportProgress(1, "Extracting", "extracting");
  // INGS-DEDUP-01/02: Add to library never waits for the dialog's check, so the import checks its file again and
  // stores only the tracks not found again. A failed check stores what the user ticked; it never fails the import.
  let trackDedup: { replaced: string[]; skippedAudio: number[]; skippedSubtitles: number[] } | undefined;
  if (deps.checkImportTracks) {
    try {
      const checked = await deps.checkImportTracks({
        userId,
        jobId: ctx.job.jobId,
        inputPath: filename,
        ...readDedupScope(ctx.job.payload, ctx.job.mediaId),
        audioOverrides,
        subtitleOverrides,
        audioTrackIndexes,
        subtitleTrackIndexes,
        signal: ctx.signal,
      });
      audioTrackIndexes = checked.audioTrackIndexes;
      subtitleTrackIndexes = checked.subtitleTrackIndexes;
      trackDedup = { replaced: checked.replaced, skippedAudio: checked.skippedAudio, skippedSubtitles: checked.skippedSubtitles };
    } catch (err) {
      if (ctx.signal.aborted) throw new Error("CANCELLED");
      console.warn("[import-dedup] extract check failed, storing the ticked tracks", {
        jobId: ctx.job.jobId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  const placementId = await resolveJobPlacementId(ctx.job, deps);
  const result = await runWithStepLog(ctx, "extract", (onLog) => deps.extractSource({
    userId,
    jobId: ctx.job.jobId,
    inputPath: filename,
    audioOverrides,
    subtitleOverrides,
    audioTrackIndexes,
    subtitleTrackIndexes,
    placementId,
    // INGS-SOURCE-04: set at submit when the user chose "Re-encode to fix".
    reencodeSource: ctx.job.payload.reencodeSource === true,
    // INGS-QUAL-06: set at submit when the plan stores nothing above 1080p.
    cap1080p: ctx.job.payload.cap1080p === true,
    signal: ctx.signal,
    // Legacy processMediaJob is monolithic (encode + chunk + encrypt + upload
    // all in one call), so the engine's `upload` step runs as a no-op
    // pass-through after extract returns. Without threading `stage` through,
    // the source-job badge sits on "extracting" for the entire duration —
    // including the upload tail, which is most of the wall-clock time on
    // large files. Bridge `stage="uploading"` through to a stageCode
    // transition so the renderer's badge walks `extracting → uploading`
    // mid-step. The trailing engine `upload` step still emits `uploading`
    // briefly (no-op pass-through), then `commit` emits `committing`.
    onProgress: (stage, pct) => {
      const clamped = Math.max(1, Math.min(99, pct));
      if (stage === "uploading") {
        ctx.reportProgress(clamped, "Uploading", "uploading");
      } else {
        ctx.reportProgress(clamped, "Extracting", "extracting");
      }
    },
    // Tool output (ffmpeg stderr, upload lines) goes to runtime.log as
    // `[runtime][job <id>][extract] ...` (issue #671 R9).
    onLog,
  }));
  if (ctx.signal.aborted) throw new Error("CANCELLED");
  ctx.emitOutputs({
    extractResult: {
      jobDir: result.jobDir,
      segmentCount: result.segmentCount,
      // Don't serialize the full JobState into the event log — it can be 10s of KB.
      // The commit/upload steps re-read it from MediaJobStateStore via the deps.
    },
    ...(trackDedup ? { trackDedup } : {}),
  });
  // The legacy processMediaJob runs ffmpeg encode AND chunk upload in a
  // single call; by the time it returns, both phases are done. Anchor the
  // step's terminal progress on `uploading` (rather than `extracting`) so
  // the badge doesn't snap backward to extracting after the upload-stage
  // transitions emitted above.
  ctx.reportProgress(100, "Uploaded", "uploading");
};

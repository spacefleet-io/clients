/**
 * PLAY-SUBGET-14: `media_files.frame_rate`, the frame rate of the file's video stream in frames per second (23.976,
 * 25, 29.97…), rounded to 3 decimals; NULL when unknown. The subtitle ranking prefers subtitle files timed for
 * the same frame rate. New libraries get the column from the metadata baseline DDL; an existing library gets it from
 * the registered metadata migration step (desktop metadata v5, phone metadata v6). Files stored before it existed
 * stay NULL (no backfill: the source file is no longer at hand).
 */

/** The metadata migration step: add the column when the library does not have it yet. Adds only (LIB-FMT-03). */
export const frameRateMigrationStatements = (mediaFilesColumns: ReadonlyArray<string>): string[] =>
  mediaFilesColumns.includes("frame_rate") ? [] : ["ALTER TABLE media_files ADD COLUMN frame_rate REAL;"];

/** Above this an ffprobe rate is a timebase artefact, not a real frame rate. */
const MAX_PLAUSIBLE_FPS = 300;

/** `"24000/1001"` or `"25"` → fps; null for `"0/0"`, garbage and implausible values. */
const parseRate = (value: unknown): number | null => {
  if (typeof value !== "string" || value.trim() === "") return null;
  const [num, den = "1"] = value.split("/");
  const fps = Number(num) / Number(den);
  if (!Number.isFinite(fps) || fps <= 0 || fps > MAX_PLAUSIBLE_FPS) return null;
  return Math.round(fps * 1000) / 1000;
};

/**
 * The frame rate of an ffprobe video stream, fps rounded to 3 decimals: `avg_frame_rate` (the real average), else
 * `r_frame_rate` (the lowest rate all timestamps fit, which ffprobe still reports when the average is `0/0`).
 */
export const parseFfprobeFrameRate = (
  stream: { avg_frame_rate?: unknown; r_frame_rate?: unknown } | null | undefined
): number | null => parseRate(stream?.avg_frame_rate) ?? parseRate(stream?.r_frame_rate);

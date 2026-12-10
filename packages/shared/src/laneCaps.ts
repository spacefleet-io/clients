/**
 * Host-aware ceiling for the user-tunable ingest lanes (engineV2 `source`, `format`, `upload`).
 *
 * Shared so that the engine (which clamps the caps) and the desktop app (which predicts how many
 * re-encodes run at once, INGS-SOURCE-04) apply the same rule.
 *
 * `format` (transcode): one libx264/libx265 encode already wants every core
 * it is given, so extra concurrent encodes only add context-switching and
 * memory pressure on a small machine. One encode per 4 logical cores
 * (min 1): 1 up to 7 cores — the 4-core i5 reference box — 2 at 8, 3 at 12.
 * Each encode is additionally niced and thread-capped (`@space/ffmpeg`
 * resourcePolicy), so wide hosts can still oversubscribe a little safely.
 *
 * `source` (extract): remux + analysis, lighter; one per 2 cores (min 1).
 *
 * `upload` is I/O-bound with small AES-GCM chunks and stays as configured.
 */
export const maxLaneCapsForHost = (logicalCpuCount: number): { source: number; format: number; upload: number } => {
  const cores = Number.isFinite(logicalCpuCount) ? Math.max(1, Math.trunc(logicalCpuCount)) : 1;
  return {
    source: Math.max(1, Math.floor(cores / 2)),
    format: Math.max(1, Math.floor(cores / 4)),
    upload: Number.MAX_SAFE_INTEGER,
  };
};

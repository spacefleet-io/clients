/**
 * Pure lane reservation helpers for engineV2. The legacy scheduler has its
 * own counters in `scheduler.ts`; engineV2 is intentionally net-new and
 * keeps a small, testable counter helper here. Three lanes per plan §3:
 *   - source : extract / probe / commit lane (default cap 2)
 *   - format : transcode lane (default cap 1, GPU-bound)
 *   - upload : upload lane (default cap 2)
 */

import type { IngestJobLane } from "@space/runtime-jobs";
import { maxLaneCapsForHost } from "@space/shared/laneCaps";

export interface LaneCaps {
  source: number;
  format: number;
  upload: number;
}

export interface LaneState {
  source: number;
  format: number;
  upload: number;
}

export const DEFAULT_LANE_CAPS: LaneCaps = {
  source: 2,
  format: 1,
  upload: 2,
};

/** Clamp requested caps to the host ceiling (`maxLaneCapsForHost`, `@space/shared/laneCaps`). */
export const clampLaneCapsForHost = (caps: LaneCaps, logicalCpuCount: number): LaneCaps => {
  const max = maxLaneCapsForHost(logicalCpuCount);
  return {
    source: Math.min(caps.source, max.source),
    format: Math.min(caps.format, max.format),
    upload: Math.min(caps.upload, max.upload),
  };
};

export const createLaneState = (): LaneState => ({
  source: 0,
  format: 0,
  upload: 0,
});

/**
 * Reserve a slot on the lane if capacity is available. Mutates `state`.
 * Returns `true` if the reservation succeeded, `false` if the lane is full.
 */
export function tryReserveLane(
  state: LaneState,
  lane: IngestJobLane,
  caps: LaneCaps
): boolean {
  if (state[lane] >= caps[lane]) return false;
  state[lane] += 1;
  return true;
}

/**
 * Release a slot on the lane. Mutates `state`. Clamps to 0 to defend against
 * a double-release; returns the new running count for that lane.
 */
export function releaseLane(state: LaneState, lane: IngestJobLane): number {
  state[lane] = Math.max(0, state[lane] - 1);
  return state[lane];
}

/**
 * STOR-PLACE-06: which stored pieces are leftovers, the one decision every app takes before it deletes any. The caller
 * says which pieces its library uses, and proves that library is the server's current one.
 * Portable: no DOM, no node:*.
 */
import { parseMediaPlacementIdFromObjectKey } from "./storagePlacement";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * How long a leftover waits. For a title's file (`media/<placement>/…`) it counts from the newest piece of that upload:
 * an upload still running, or one another device has not recorded in the library yet, protects itself. A piece deleted
 * by mistake here is a film or a song that no longer plays.
 */
export const LEFTOVER_GRACE_MS = 7 * DAY_MS;

/**
 * An upload whose pieces were last seen on the server longer ago than this checks or stores them again before the
 * library records them: a job paused, or a computer asleep, for more than the grace may have had its pieces cleaned by
 * another device.
 */
export const UPLOAD_RECHECK_AFTER_MS = DAY_MS / 2;

/** The library's own files: never judged here. */
const LIBRARY_KEY = /^(?:shards\/[^/]+\/)?library\//;

/** One stored piece of the app, as the server records it. `updatedAt` is its last upload. */
export type StoredPiece = { key: string; updatedAt: string | null };

export type StorageLeftovers = {
  /** Pieces to delete. */
  leftovers: string[];
  /** Pieces nothing uses, kept for now: too recent, or their upload cannot be judged. */
  protectedCount: number;
};

export const findStorageLeftovers = (input: {
  stored: ReadonlyArray<StoredPiece>;
  inUse: ReadonlySet<string>;
  now: number;
  /** Uploads whose pieces are all kept: the library names them without saying which pieces they have. */
  keptPlacements?: ReadonlySet<string>;
  /** The wait of a piece that belongs to no upload; `LEFTOVER_GRACE_MS` when absent. */
  unplacedGraceMs?: (key: string) => number;
}): StorageLeftovers => {
  const { inUse, now } = input;
  const newestByPlacement = new Map<string, number>();
  const candidates: { key: string; placementId: string | null; at: number }[] = [];
  for (const piece of input.stored) {
    if (LIBRARY_KEY.test(piece.key)) continue;
    const placementId = parseMediaPlacementIdFromObjectKey(piece.key);
    const parsed = piece.updatedAt ? Date.parse(piece.updatedAt) : NaN;
    // An unknown upload time never ages.
    const at = Number.isFinite(parsed) ? parsed : Infinity;
    if (placementId) newestByPlacement.set(placementId, Math.max(at, newestByPlacement.get(placementId) ?? -Infinity));
    if (!inUse.has(piece.key)) candidates.push({ key: piece.key, placementId, at });
  }
  const leftovers = candidates
    .filter(({ key, placementId, at }) => {
      if (!placementId) return now - at > (input.unplacedGraceMs?.(key) ?? LEFTOVER_GRACE_MS);
      if (input.keptPlacements?.has(placementId)) return false;
      return now - (newestByPlacement.get(placementId) ?? Infinity) > LEFTOVER_GRACE_MS;
    })
    .map(({ key }) => key);
  return { leftovers, protectedCount: candidates.length - leftovers.length };
};

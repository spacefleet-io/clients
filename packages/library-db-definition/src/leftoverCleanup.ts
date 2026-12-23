/**
 * STOR-PLACE-06 / STOR-PLACE-08: which stored pieces belong to no title of the library any more. The one decision every
 * Badger app takes before it deletes a leftover; the caller owns the reads, the deletes, and the proof that the library
 * it passes in is the server's current one.
 * Portable: no DOM, no node:*.
 */
import type { MediaDetails } from "@space/shared";
import { parseMediaPlacementIdFromObjectKey } from "@space/shared/storagePlacement";
import { findStorageLeftovers, LEFTOVER_GRACE_MS, type StorageLeftovers, type StoredPiece } from "@space/shared/storageLeftovers";
import { titleSettingKeys } from "@space/shared/titleSets";
import { artworkKeysOfTitleSetting, collectMediaKeysInUse, type SettingRow } from "./mediaDetails";

/** How long a leftover copied picture waits. One lost by mistake is copied again (STOR-PLACE-09). */
export const PICTURE_LEFTOVER_GRACE_MS = 24 * 60 * 60 * 1000;

/** A copied picture (poster, backdrop, portrait, still). */
const PICTURE_KEY = /^(?:shards\/[^/]+\/)?assets\//;

export type LeftoverPlan = StorageLeftovers & {
  /** Pieces a title uses that the server has no record of. */
  missingKeys: string[];
};

/** A title's segment list could not be read, and nothing says which stored pieces are its own: no clean-up may run. */
export class UnreadableTitleError extends Error {
  constructor(mediaId: string, trackId: string) {
    super(`title ${mediaId}: the pieces of ${trackId} cannot be read`);
    this.name = "UnreadableTitleError";
  }
}

export type LeftoverPlanner = {
  /** Marks the pieces of one title of the library as in use. Every title must be added before `plan`. */
  addTitle: (title: MediaDetails) => void;
  plan: (settings: ReadonlyArray<SettingRow>, now: number) => LeftoverPlan;
};

/**
 * Titles are added one at a time, so a phone never holds the segment lists of the whole library at once (the largest
 * account has over 100,000 pieces).
 */
export const startLeftoverPlan = (stored: ReadonlyArray<StoredPiece>): LeftoverPlanner => {
  const storedKeys = new Set(stored.map((piece) => piece.key));
  const inUse = new Set<string>();
  const missingKeys = new Set<string>();
  const titleSettings = new Set<string>();
  const unreadablePlacements = new Set<string>();
  const use = (key: string) => (storedKeys.has(key) ? inUse : missingKeys).add(key);

  return {
    addTitle: (title) => {
      for (const key of collectMediaKeysInUse(title)) use(key);
      for (const key of titleSettingKeys(title.id)) titleSettings.add(key);
      // A failed read of the packed segment lists reads as "no segments" (`OPTIONAL_QUERIES`). Such a file still names
      // its first piece, hence its upload, whose pieces are then all kept.
      for (const track of [...title.formats, ...title.audioTracks]) {
        if (track.chunks?.length) continue;
        const placementId = track.initKey ? parseMediaPlacementIdFromObjectKey(track.initKey) : null;
        if (placementId) unreadablePlacements.add(placementId);
        else if (track.initKey || (track.totalSize ?? 0) > 0) throw new UnreadableTitleError(title.id, track.id);
      }
    },
    plan: (settings, now) => {
      for (const setting of settings) {
        if (!titleSettings.has(setting.key)) continue;
        for (const key of artworkKeysOfTitleSetting(setting.key, setting.value)) use(key);
      }
      const found = findStorageLeftovers({
        stored: stored.filter((piece) => !piece.key.startsWith("dummy_")),
        inUse,
        now,
        keptPlacements: unreadablePlacements,
        unplacedGraceMs: (key) => (PICTURE_KEY.test(key) ? PICTURE_LEFTOVER_GRACE_MS : LEFTOVER_GRACE_MS),
      });
      return { ...found, missingKeys: [...missingKeys] };
    },
  };
};

export const planLeftoverCleanup = (input: {
  stored: ReadonlyArray<StoredPiece>;
  titles: ReadonlyArray<MediaDetails>;
  settings: ReadonlyArray<SettingRow>;
  now: number;
}): LeftoverPlan => {
  const planner = startLeftoverPlan(input.stored);
  for (const title of input.titles) planner.addTitle(title);
  return planner.plan(input.settings, input.now);
};

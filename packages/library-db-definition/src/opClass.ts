/**
 * Progress-class ops are high-frequency playback state (a player saves its
 * position every ~0.5 s). The next save of the same key supersedes the
 * previous one, so they are cheap to coalesce and carry no library structure:
 * they must NOT count toward the snapshot threshold (LIB-SYNC-07) and a queue
 * holding only these may wait before uploading.
 *
 * Progress-class means `media.progress`, and `setting.set` for a playback
 * position key of any profile (`[p:<pid>:]episode_resume_v1:<episodeId>`,
 * `[p:<pid>:]media_progress_v1:<mediaId>`; see `isPlaybackProgressSettingKey`).
 */
import { isPlaybackProgressSettingKey } from "@space/shared/profileViewing";

export const isProgressClassOp = (op: { type: string; payload?: unknown }): boolean => {
  if (op.type === "media.progress") return true;
  if (op.type !== "setting.set") return false;
  const payload = op.payload;
  if (typeof payload !== "object" || payload === null || !("key" in payload)) return false;
  const key = payload.key;
  return typeof key === "string" && isPlaybackProgressSettingKey(key);
};

/**
 * LIB-SYNC-12: once the non-progress ops since the latest snapshot weigh this much (ciphertext as the server stores
 * it), a client publishes a snapshot even below its op-count threshold, because a new device downloads the whole
 * tail. 16 MiB = four 4 MiB op pages (LIB-SYNC-11). A snapshot larger than the tail it would replace is not published;
 * the client waits until the tail outgrows it.
 */
export const SNAPSHOT_TAIL_BYTES_THRESHOLD = 16 * 1024 * 1024;

/**
 * LIB-SYNC-28: the most ops (progress included) the server's change list may hold after its latest full copy before
 * a device that is in sync publishes a new full copy, whatever its own LIB-SYNC-07 count says. Progress ops never
 * count toward the op threshold, so without this backstop a device that plays all day grows the change list without
 * bound (48,091 kept ops on one account, 2026-12-10). 2000 ops is about 5.5 h of continuous playback at ~6 progress
 * saves a minute, so watching alone cannot cause a full copy more than every few hours.
 */
export const SNAPSHOT_TAIL_OPS_CAP = 2000;

/** LIB-SYNC-28: ops on the server after its latest full copy, from a meta or an op upload answer. */
export const snapshotTailOps = (server: { version: number; snapshotVersion: number }): number =>
  Math.max(0, server.version - server.snapshotVersion);

/** LIB-SYNC-28: the server's change list since its latest full copy has reached `SNAPSHOT_TAIL_OPS_CAP`. */
export const snapshotTailOpsCapReached = (server: { version: number; snapshotVersion: number }): boolean =>
  snapshotTailOps(server) >= SNAPSHOT_TAIL_OPS_CAP;

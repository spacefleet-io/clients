import { artworkDisplaySource } from "@space/library-db-definition/artworkCopy";
import { forgetCachedAsset } from "./assets";

/** A picture that never draws (a damaged stored copy) is downloaded again at most this often. */
const REREAD_EVERY_MS = 30_000;

const listeners = new Map<string, Set<() => void>>();
const reportedAt = new Map<string, number>();

/** Calls `listener` when the picture at `path` must be read again; answers how to stop. */
export const onArtworkReread = (path: string, listener: () => void) => {
  const forPath = listeners.get(path) ?? new Set();
  listeners.set(path, forPath.add(listener));
  return () => {
    forPath.delete(listener);
    if (forPath.size === 0 && listeners.get(path) === forPath) listeners.delete(path);
  };
};

/** Every tile showing this picture reads it again. */
export const rereadArtwork = (path: string, reason: "file_gone" | "draw_failed") => {
  const tiles = [...(listeners.get(path) ?? [])];
  console.info("[artwork] artwork.vault.reread", { path, reason, tiles: tiles.length });
  for (const listener of tiles) listener();
};

/** A tile could not draw its picture (file deleted by the system, or unreadable): drop the file and read it again. */
export const reportArtworkDrawFailed = (path: string | null) => {
  if (!path || artworkDisplaySource(path) !== "vault") return;
  const now = Date.now();
  if (now - (reportedAt.get(path) ?? Number.NEGATIVE_INFINITY) < REREAD_EVERY_MS) {
    console.warn("[artwork] artwork.vault.draw_failed_again", { path });
    return;
  }
  reportedAt.set(path, now);
  void forgetCachedAsset(path).then(() => rereadArtwork(path, "draw_failed"));
};

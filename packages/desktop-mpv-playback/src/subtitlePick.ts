/**
 * How the desktop applies a subtitle pick to the external mpv (PLAY-SUBORDER-01).
 *
 * sf.lua adds every sidecar of the metadata payload in payload order, and re-adds the cached list on a reload's
 * file-loaded; mpv numbers sub tracks in the order they are added. If the renderer `sub-add`s the pick while that
 * list is not in mpv yet (the track-list read landed mid-reload), the pick becomes sid 1 and sf.lua's list follows
 * it: the subtitle menu reorders and every sid shifts (windows-ultimate 66224 c038, ABR reload after picking French).
 * So a pick sf.lua is about to add is waited for, then selected by its sid; only a sidecar sf.lua does not own is
 * `sub-add`ed by the renderer.
 */

import { findExternalSubtitle, type ExternalSubtitleQuery, type MpvTrack } from "@space/mpv-protocol";

export type SubtitlePickPlan =
  /** The pick is in mpv: select it by sid. */
  | { kind: "select"; sid: number }
  /** sf.lua owns the pick but has not added its list to this file yet: wait for it, never `sub-add` it here. */
  | { kind: "await-lua" }
  /** Not in mpv and not sf.lua's to add: the renderer `sub-add`s it. */
  | { kind: "add" };

/** `luaUrls`: the sidecar paths of the latest list handed to sf.lua. */
export const planSubtitlePick = (
  tracks: ReadonlyArray<MpvTrack>,
  query: ExternalSubtitleQuery & { url: string },
  luaUrls: ReadonlySet<string>,
): SubtitlePickPlan => {
  const existing = findExternalSubtitle(tracks, query);
  if (existing && typeof existing.id === "number") return { kind: "select", sid: existing.id };
  // sf.lua adds its whole list at once; with one of its sidecars in mpv a missing pick failed to load there and the
  // renderer adds it (sf.lua does not retry a sidecar it already tried).
  if (luaUrls.has(query.url) && !tracks.some((track) => track?.type === "sub" && track.external === true)) {
    return { kind: "await-lua" };
  }
  return { kind: "add" };
};

/**
 * Re-reads the track list until the plan is no longer "await-lua". Gives up after `budgetMs` (sf.lua retries its
 * list for 10 s), when the plan becomes "add" (the renderer adds the pick then), or when `cancelled()` (a newer
 * apply took over; returns null).
 */
export const resolveSubtitlePick = async (params: {
  readTracks: () => Promise<ReadonlyArray<MpvTrack>>;
  query: ExternalSubtitleQuery & { url: string };
  luaUrls: () => ReadonlySet<string>;
  cancelled: () => boolean;
  sleep?: (ms: number) => Promise<void>;
  intervalMs?: number;
  budgetMs?: number;
  now?: () => number;
}): Promise<SubtitlePickPlan | null> => {
  const { readTracks, query, luaUrls, cancelled, intervalMs = 100, budgetMs = 10_000, now = Date.now } = params;
  const sleep = params.sleep ?? ((ms: number) => {
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, ms);
    return promise;
  });
  const start = now();
  for (;;) {
    const plan = planSubtitlePick(await readTracks(), query, luaUrls());
    if (plan.kind !== "await-lua") return plan;
    if (now() - start >= budgetMs) return { kind: "add" };
    await sleep(intervalMs);
    if (cancelled()) return null;
  }
};

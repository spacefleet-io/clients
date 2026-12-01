import { createParrotSongsView, type ParrotSongsView } from "@space/parrot-core";

let shared: ParrotSongsView | null = null;

/**
 * PAR-PERF-01: the one worker the window's song lists (the Songs tab, playlists that keep themselves up to date) are
 * sorted and filtered on, started on first use and kept for the window's life; the library goes over to it once.
 * Null where workers do not exist (component tests): the lists are then worked out in the window.
 */
export const parrotSongsView = (): ParrotSongsView | null => {
  if (typeof Worker === "undefined") return null;
  return (shared ??= createParrotSongsView(new Worker(new URL("./songsView.worker.ts", import.meta.url), { type: "module", name: "parrot-songs" })));
};

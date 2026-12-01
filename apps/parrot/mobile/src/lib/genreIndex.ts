// PAR-GENRE-01: the phone's genre index, held apart from the catalog loader (`genres.ts`) so the library can read it
// (PAR-PL-07 smart playlists match genres) without loading the lookup client.
import type { ParrotGenreIndex } from "@space/parrot-core";

let current: ParrotGenreIndex | null = null;
const listeners = new Set<() => void>();

export const setPhoneGenreIndex = (index: ParrotGenreIndex | null) => {
  current = index;
  for (const listener of [...listeners]) listener();
};

/** The genre index for anything outside React (and tests). */
export const phoneGenreIndex = (): ParrotGenreIndex | null => current;

export const subscribePhoneGenreIndex = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

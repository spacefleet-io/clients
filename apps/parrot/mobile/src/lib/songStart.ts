/**
 * What the phone knows about a song's start, shared by the player (`playback.ts`), the song lag watch
 * (`songLagPhone.ts`) and the library (`library.ts`) without them importing each other:
 * - `phoneSongStartHold` (PAR-PLAY-17): the library's storage uploads wait on it while a song waits for its first sound.
 * - `songSourceOf` (PLAY-LAG-01): where each queue entry plays from, the copy kept on the phone (`local`) or the
 *   account's storage (`stream`), so a lag report says which.
 */
import { scopeLogger } from "@space/mobile-shell/logger";
import { createSongStartHold } from "@space/parrot-core/songStartHold";
import type { SongLagSource } from "@space/parrot-core/songLag";

const log = scopeLogger("player");

export const phoneSongStartHold = createSongStartHold({ log: (line) => log.info(line) });

/** Queue keys are never reused, so old entries are only memory: past this many the oldest go. */
const KEPT_SOURCES = 2_000;
const songSources = new Map<string, SongLagSource>();

/** Records where queue entry `key` plays from (`playback.ts`, when it registers the entry). */
export const noteSongSource = (key: string, source: SongLagSource): void => {
  songSources.set(key, source);
  if (songSources.size > KEPT_SOURCES) songSources.delete(songSources.keys().next().value as string);
};

export const songSourceOf = (key: string): SongLagSource | undefined => songSources.get(key);

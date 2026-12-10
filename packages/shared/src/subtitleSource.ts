/**
 * The `source` a subtitle track carries when the user got it (fetched, or added from a file), and how to read it back
 * (PLAY-SUBGET-17, -20, -23). Kept apart from `subtitleFetch.ts` and its translation files so modules that only read a
 * track's origin (`trackPrefs.ts`, PLAY-SUBGET-19) do not load the "Get subtitles" copy: Node-run code (the Playwright
 * e2e suites that import `@space/parrot-core`) cannot import a JSON file without an import attribute.
 */
import { LEGACY_FETCHED_SUBTITLE_SOURCE } from "./legacyFormat";

/**
 * Stored on a fetched track (`source`) for the app's own use; never shown to the user (PLAY-SUBGET-17). A track fetched
 * since "Try another version" (PLAY-SUBGET-07) also names the file it holds: `fetched:<fileId>`. Tracks fetched by
 * older apps carry the legacy name (`legacyFormat.ts`), alone or with the file id, and read the same.
 */
export const FETCHED_SUBTITLE_SOURCE = "fetched";

const FETCHED_SOURCE_NAMES: Record<string, true> = { [FETCHED_SUBTITLE_SOURCE]: true, [LEGACY_FETCHED_SUBTITLE_SOURCE]: true };

/** The `source` of a track holding the subtitle file `fileId`. */
export const fetchedSubtitleSource = (fileId: number) => `${FETCHED_SUBTITLE_SOURCE}:${fileId}`;

export const isFetchedSubtitleSource = (source: string | null | undefined) =>
  FETCHED_SOURCE_NAMES[(source ?? "").replace(/:\d+$/u, "")] === true;

/** The subtitle file ID a fetched track holds; null for other tracks and for tracks fetched before it was recorded. */
export const fetchedSubtitleFileId = (source: string | null | undefined): number | null => {
  const match = /^([a-z]+):(\d+)$/u.exec(source ?? "");
  return match && FETCHED_SOURCE_NAMES[match[1]!] === true ? Number(match[2]) : null;
};

/**
 * The `source` of a subtitle the user added from a file (PLAY-SUBGET-23). Like a fetched subtitle it can be removed
 * (PLAY-SUBGET-20) but has no "Fix" (no site, no other version); subtitles that came with the video keep their own
 * sources and can never be removed.
 */
export const ADDED_SUBTITLE_FILE_SOURCE = "added-file";

/** A subtitle the user got (fetched or added from a file): it has a "Remove" button (PLAY-SUBGET-20, -23). */
export const isRemovableSubtitleSource = (source: string | null | undefined) =>
  isFetchedSubtitleSource(source) || source === ADDED_SUBTITLE_FILE_SOURCE;

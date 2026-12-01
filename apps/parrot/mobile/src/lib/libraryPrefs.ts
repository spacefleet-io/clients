/**
 * The Library's Sort and Filter picks kept on this phone (PAR-LIB-06): each tab's sort, filters, ranges and extra
 * sorts, under the computer's key and in its shape (`parrot.libraryPrefs`, `parseParrotLibraryPrefs`), in the app's
 * storage. Kept per phone like the computer's, never synced; a pick that cannot be read falls back to the default.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { parseParrotLibraryPrefs, PARROT_LIBRARY_PREFS_STORAGE_KEY, withKnownParrotSongPrefs, type ParrotLibraryPrefs, type ParrotSongFieldDef } from "@space/parrot-core";
import { scopeLogger } from "@space/mobile-shell/logger";

const log = scopeLogger("library-prefs");

/** The picks once read from the storage (and as last stored since); null until then. */
let known: ParrotLibraryPrefs | null = null;

/** The picks already read this run, so a Library opened again shows them at once; null before the first read. */
export const readLibraryPrefs = (): ParrotLibraryPrefs | null => known;

/** The picks last stored; the defaults when none are, or when the storage cannot be read. */
export const loadLibraryPrefs = async (): Promise<ParrotLibraryPrefs> => {
  if (known) return known;
  try {
    known = parseParrotLibraryPrefs(await AsyncStorage.getItem(PARROT_LIBRARY_PREFS_STORAGE_KEY));
    log.info("loaded", { albums: known.albums.sort, artists: known.artists.sort, songs: known.songs.sort, order: known.songs.order, filters: known.songs.filters });
  } catch (error) {
    log.warn("read failed, the default picks open", { error: String(error) });
    known = parseParrotLibraryPrefs(null);
  }
  return known;
};

/** Stores the picks; a failed write is logged and the picks stay on screen until the app closes. */
export const saveLibraryPrefs = async (prefs: ParrotLibraryPrefs): Promise<void> => {
  known = prefs;
  try {
    await AsyncStorage.setItem(PARROT_LIBRARY_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch (error) {
    log.warn("save failed", { error: String(error) });
  }
};

/**
 * The picks without those on a field of the user's own that `defs` (the library's fields, once read) no longer holds,
 * or null when none had to go.
 */
export const withoutGoneFieldPicks = (prefs: ParrotLibraryPrefs, defs: readonly ParrotSongFieldDef[]): ParrotLibraryPrefs | null => {
  const known = withKnownParrotSongPrefs(prefs, defs);
  if (known) log.info("dropped picks on a field no longer kept", { before: prefs.songs, after: known.songs });
  return known;
};

// PAR-PERF-01 on the phone: the Library's Songs list, sorted and filtered over the WHOLE library. A long library is
// worked out in short slices (`shownParrotSongsInSlices`) so a tap, a scroll or a key is answered while it sorts; the
// list on screen stays the previous whole list until the new one is ready, never a part of it. A short library is
// worked out at once, as before.
import { useEffect, useMemo, useState } from "react";
import {
  PARROT_SONGS_WORKER_MIN,
  shownParrotSongs,
  shownParrotSongsInSlices,
  type ParrotLibraryContext,
  type ParrotLibrarySongFacts,
  type ParrotLibraryTabPrefs,
} from "@space/parrot-core";
import type { SliceStats } from "@space/shared/slices";

// `ms` is the wait until the list shows; a sliced list also says its whole work (`work`, what one frozen task took
// before) and its longest slice (`longest`, the longest the screen's thread was held).
const logShown = (n: number, of: number, prefs: ParrotLibraryTabPrefs<"songs">, started: number, stats?: SliceStats) =>
  console.log(
    `[parrot-library] songs shown n=${n} of=${of} sort=${JSON.stringify(prefs.order ?? prefs.sort)} ms=${Math.round(performance.now() - started)}` +
      (stats ? ` sliced=1 work=${Math.round(stats.workMs)} longest=${Math.round(stats.longestSliceMs)} slices=${stats.slices}${stats.gc ? ` gc=${JSON.stringify(stats.gc)}` : ""}` : ""),
  );

/** The Songs list for `songs` (null while the library is read); null until a long library's first list is ready. */
export const useShownSongs = <S extends ParrotLibrarySongFacts>(songs: readonly S[] | null, prefs: ParrotLibraryTabPrefs<"songs">, context: ParrotLibraryContext): S[] | null => {
  const long = !!songs && songs.length >= PARROT_SONGS_WORKER_MIN;
  const atOnce = useMemo(() => {
    if (long) return null;
    const started = performance.now();
    const shown = shownParrotSongs(songs ?? [], prefs, context);
    if (songs) logShown(shown.length, songs.length, prefs, started);
    return shown;
  }, [long, songs, prefs, context]);
  const [sliced, setSliced] = useState<S[] | null>(null);
  useEffect(() => {
    if (!long) return;
    const started = performance.now();
    // A newer sort, filter or library stops this one: its list never shows.
    return shownParrotSongsInSlices(songs!, prefs, context, (shown, stats) => {
      logShown(shown.length, songs!.length, prefs, started, stats);
      setSliced(shown);
    });
  }, [long, songs, prefs, context]);
  return long ? sliced : atOnce;
};

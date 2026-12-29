/**
 * REL-LOG-06: the screen an opted-in error report says the window was on, as a route shape of fixed lowercase words
 * ("library/albums", "settings/account", "setup/library-key"): never an album, artist, playlist or genre (ids and
 * names stay out). Main adds its log trail and the computer's facts when the window's report reaches it.
 */
import { screenSegment } from "@space/error-report/report-details";

/** A page of the signed-in app (Library.tsx's route), with the library's open list for the library page itself. */
export type ReportRoute = { kind: string; tab?: string; section?: string; addProfile?: boolean };

/**
 * The route's shape: its kind, then only the fixed words that tell its pages apart (the library's list, the now-playing
 * tab, the settings section). An album, artist, playlist or genre page drops its id or path.
 */
export const libraryScreenShape = (route: ReportRoute, list: "albums" | "artists" | "songs" | "genres"): string => {
  if (route.kind === "library") return `library/${list}`;
  if (route.kind === "album" || route.kind === "artist" || route.kind === "genre") return `library/${route.kind}`;
  if (route.kind === "playlist") return "playlists/playlist";
  if (route.kind === "nowPlaying") return route.tab ? `now-playing/${route.tab}` : "now-playing";
  if (route.kind === "settings") {
    const section = `settings/${route.section ?? "general"}`;
    return route.addProfile ? `${section}/add-profile` : section;
  }
  return screenSegment(route.kind);
};

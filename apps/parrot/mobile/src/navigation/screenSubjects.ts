import type { ScreenSubjects } from "@space/mobile-shell/navigator-screen-watchdog";

/**
 * The route param naming each Parrot page's subject (UX-CRASH-03 paths `/Album/<id>`): two albums' pages are two
 * screens for "back to the previous screen". Reports carry the route name only, never this id.
 */
export const PARROT_SCREEN_SUBJECTS: ScreenSubjects = {
  Album: (params) => params.albumId,
  Artist: (params) => params.artistId,
  Playlist: (params) => params.playlistId,
  Genre: (params) => (Array.isArray(params.path) ? params.path.join(".") : undefined),
};

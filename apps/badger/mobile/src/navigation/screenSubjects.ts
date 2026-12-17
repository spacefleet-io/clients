import type { ScreenSubjects } from "@space/mobile-shell/navigator-screen-watchdog";

/**
 * The route param naming each Badger screen's subject (UX-CRASH-03 paths `/MediaDetails/<id>`): two titles' details
 * are two screens for "back to the previous screen". Reports carry the route name only, never this id.
 */
export const BADGER_SCREEN_SUBJECTS: ScreenSubjects = {
  MediaDetails: (params) => params.mediaId,
  PlaylistDetail: (params) => params.playlistId,
};

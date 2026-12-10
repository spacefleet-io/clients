/**
 * The narrow window's menu (UX-TOP-04) opens the bar's own panels — the search palette and the notifications tray —
 * through these window events, as `OPEN_JOBS_EVENT` opens the jobs panel: the panels stay mounted with their bar
 * buttons (hidden once only the burger fits), so they keep one state whichever way they were opened.
 */
export const OPEN_SEARCH_EVENT = "sf:open-search";
export const OPEN_NOTIFICATIONS_EVENT = "sf:open-notifications";

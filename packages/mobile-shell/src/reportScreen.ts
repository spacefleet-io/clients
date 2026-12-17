/**
 * The screen an opted-in error report names (REL-LOG-06) on the phone and TV apps (Badger, Parrot: REL-FAM-03): the
 * React Navigation route shape the app is on, root first (`main/library`, `pair-device`), from the route NAMES only.
 * Params (ids, titles) are never read, so the shape holds no id. Read at report time, not on every navigation.
 */
import { setReportDetail } from "@space/error-report/report-details";

/** The part of a React Navigation state the shape needs: which route is focused, and its nested navigator. */
export type ReportNavState = { index?: number; routes: ReadonlyArray<{ name: string; state?: ReportNavState }> };

const MAX_SEGMENTS = 6;

/** `PairDevice` → `pair-device`, `TVHome` → `tv-home`. */
export const routeSegment = (name: string): string =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1-$2")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** The focused route's shape, root navigator first; undefined before the navigator has a state. */
export const reportScreenShape = (state: ReportNavState | undefined): string | undefined => {
  const parts: string[] = [];
  let current = state;
  while (current && parts.length < MAX_SEGMENTS) {
    const route = current.routes[current.index ?? 0];
    if (!route) break;
    const part = routeSegment(route.name);
    if (part) parts.push(part);
    current = route.state;
  }
  return parts.length > 0 ? parts.join("/") : undefined;
};

/** Called once with the app's navigation container ref: every report then names the screen the app is on. */
export const followReportScreen = (navigation: { isReady(): boolean; getRootState(): ReportNavState | undefined }): void => {
  setReportDetail("screen", () => (navigation.isReady() ? reportScreenShape(navigation.getRootState()) : undefined));
};

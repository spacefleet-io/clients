import { resolveRouterBasename } from "./AppRouter";

/** The window's screens (`App.tsx`, `AuthenticatedApp.tsx`); their path is the screen an error report names. */
const SCREENS: Readonly<Record<string, true>> = {
  login: true,
  signup: true,
  verify: true,
  "onboarding/key": true,
  home: true,
  "media-library": true,
  "media-library/add": true,
  playlists: true,
  settings: true,
  account: true,
};

/**
 * REL-LOG-06: the screen the window shows, as a route shape for an error report (`media/details`, never the media
 * id). A path that is no known screen (a redirect not done yet, the document's own file path before the router
 * starts) is `other`, so no path ever leaves the computer.
 */
export const screenOf = (location: { protocol: string; pathname: string }): string => {
  const path = location.pathname
    .slice(resolveRouterBasename(location).length)
    .toLowerCase()
    .replace(/^\/+|\/+$/g, "");
  if (Object.hasOwn(SCREENS, path)) return path;
  if (/^media\/[^/]+$/.test(path)) return "media/details";
  return "other";
};

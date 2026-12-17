/**
 * Parrot's screens as paths, for the screen watchdog (UX-CRASH-03) in the apps that keep their route in React state
 * rather than in the address (Parrot desktop and the Parrot web player). Each app turns its own route into a
 * `ParrotScreen` and back; the watchdog only sees paths:
 *
 * `/home`, `/library/<albums|artists|songs|genres>`, `/playlists`, `/library/album/<id>`, `/library/artist/<id>`,
 * `/library/genre/<segment>/…`, `/playlists/playlist/<id>`, `/now-playing/<tab>`, `/settings[/<section>[/add-profile]]`.
 *
 * Ids and genre names are URI-encoded in the path and dropped from the shape: `parrotScreenShape` keeps fixed words only
 * ("library/album", "playlists/playlist", "settings/account"), the same words as the error reports' screen (REL-LOG-06).
 * The screen above each one on the way Home: an album, artist or genre page's is its library list, a playlist's the
 * playlists, every other screen's Home.
 */
import type { ParrotLibraryTab } from "@space/parrot-core";
import type { ParrotNowPlayingTab } from "./screens";

export type ParrotLibraryList = ParrotLibraryTab | "genres";

export type ParrotScreen =
  | { kind: "home" }
  | { kind: "library"; list: ParrotLibraryList }
  | { kind: "playlists" }
  | { kind: "album"; id: string }
  | { kind: "artist"; id: string }
  | { kind: "playlist"; id: string }
  | { kind: "genre"; path: string[] }
  | { kind: "nowPlaying"; tab: ParrotNowPlayingTab }
  | { kind: "settings"; section?: string; addProfile?: boolean };

export const PARROT_HOME_SCREEN = "/home";

const LISTS: readonly ParrotLibraryList[] = ["albums", "artists", "songs", "genres"];
const TABS: readonly ParrotNowPlayingTab[] = ["lyrics", "queue", "about"];
/** The second path segment of a page that names one item: the shape keeps the kind, never the item. */
const ITEM_PAGES: Record<string, true> = { album: true, artist: true, genre: true, playlist: true };

export const parrotScreenPath = (screen: ParrotScreen): string => {
  switch (screen.kind) {
    case "home":
      return PARROT_HOME_SCREEN;
    case "library":
      return `/library/${screen.list}`;
    case "playlists":
      return "/playlists";
    case "album":
    case "artist":
      return `/library/${screen.kind}/${encodeURIComponent(screen.id)}`;
    case "genre":
      return ["/library/genre", ...screen.path.map((part) => encodeURIComponent(part))].join("/");
    case "playlist":
      return `/playlists/playlist/${encodeURIComponent(screen.id)}`;
    case "nowPlaying":
      return `/now-playing/${screen.tab}`;
    case "settings":
      if (!screen.section) return "/settings";
      return screen.addProfile ? `/settings/${screen.section}/add-profile` : `/settings/${screen.section}`;
  }
};

/** The screen a path names; `null` for a path no Parrot screen draws. */
export const parrotScreenOfPath = (path: string): ParrotScreen | null => {
  const [first, second, ...rest] = path.replace(/^\//, "").split("/");
  if (first === "home" && second === undefined) return { kind: "home" };
  if (first === "playlists") {
    if (second === undefined) return { kind: "playlists" };
    if (second === "playlist" && rest.length === 1) return { kind: "playlist", id: decodeURIComponent(rest[0]) };
    return null;
  }
  if (first === "library") {
    if ((second === "album" || second === "artist") && rest.length === 1) return { kind: second, id: decodeURIComponent(rest[0]) };
    if (second === "genre" && rest.length > 0) return { kind: "genre", path: rest.map((part) => decodeURIComponent(part)) };
    const list = LISTS.find((value) => value === second);
    return list && rest.length === 0 ? { kind: "library", list } : null;
  }
  if (first === "now-playing") {
    const tab = TABS.find((value) => value === second);
    return tab && rest.length === 0 ? { kind: "nowPlaying", tab } : null;
  }
  if (first === "settings") {
    if (second === undefined) return { kind: "settings" };
    if (rest.length === 0) return { kind: "settings", section: second };
    return rest.length === 1 && rest[0] === "add-profile" ? { kind: "settings", section: second, addProfile: true } : null;
  }
  return null;
};

/** The path's shape: fixed words only (an album, artist, genre or playlist page drops what it names). */
export const parrotScreenShape = (path: string): string => {
  const parts = path.replace(/^\//, "").split("/");
  return (ITEM_PAGES[parts[1] ?? ""] ? parts.slice(0, 2) : parts).join("/");
};

export const parrotParentScreen = (path: string): string | null => {
  if (path === PARROT_HOME_SCREEN) return null;
  const [first, second] = path.replace(/^\//, "").split("/");
  if (first === "library" && (second === "album" || second === "artist")) return `/library/${second}s`;
  if (first === "library" && second === "genre") return "/library/genres";
  if (first === "playlists" && second === "playlist") return "/playlists";
  return PARROT_HOME_SCREEN;
};

/**
 * @test-id PARROT-MOBILE-HOME-001
 * @level unit
 * @req PAR-HOME-01[parrot]
 * @req PAR-NAV-02[parrot]
 * @req PAR-NAV-04[parrot]
 * @req UX-WAIT-02[parrot]
 * @req PAR-EMPTY-01[parrot]
 * @req UX-WAIT-04[parrot]
 * @req PAR-PERF-01[parrot]
 * @req PAR-OFFL-04[parrot]
 * @why The phone opens on Home (PAR-NAV-02) and its Home is the desktop's (PAR-HOME-01): "Jump back in" on the last
 *   listening session on this phone: the song that was playing as the title, its album and artist as links under it,
 *   Resume and the wave, no Shuffle (Chris 2026-11-30); Resume puts the whole saved queue back (its songs, its song
 *   where it stopped, shuffle and repeat), songs no longer in the library left out, and none left falls back to
 *   "Start listening". "Recently played" newest
 *   first, then right under it "Recently added" (the library's albums newest added first, Chris 2026-11-20: under
 *   "Recently played", as on Badger's Home); "Your artists" most played first; each "See all" opening the
 *   library's album list (in "Recently added" order from that row) or artist list; and,
 *   before anything is played, "Start listening" with Play over the library's albums. An empty or missing library shows
 *   the shared empty-library screen (PAR-EMPTY-01). Screens are called as functions against a mocked React Native,
 *   with translation keys standing for the texts. Home has no page title: the tab bar names the page (PAR-NAV-04).
 *   Chris, 2026-11-18: the empty library showed before the library had loaded; it waits for the album list of the
 *   open library, and until then Home shows the app's loading screen, "Loading library…" (UX-WAIT-04). Home stays
 *   mounted behind the other tabs and polls the player each second: its rows are worked out again only when the library
 *   or the history change, never on that poll (PAR-PERF-01: a 100,000-song library sorted its artists and albums every
 *   second and froze the phone). Offline, Home greys out and disables what is not kept on the phone with the library's
 *   own shared rule and look (PAR-OFFL-04): Chris's Pixel on 2026-12-11 kept every Home tile in colour in airplane mode.
 */
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { offlineReach, type ListeningHistory, type OfflineReach, type SavedQueue } from "@space/parrot-core";
import { UNAVAILABLE_LOOK } from "@space/mobile-shell/theme";

const state = vi.hoisted(() => ({
  data: null as null | { albums: unknown[]; artists: unknown[]; songs: unknown[] },
  history: { version: 1, albums: [], artistPlays: {} } as ListeningHistory,
  played: [] as unknown[],
  libraryStatus: "ready" as string,
  /** Whether the query answered for the library version open now (the real hook's `answered`). */
  answered: true,
  /** The native player's state Home polls; null = nothing queued. */
  player: null as null | Record<string, unknown>,
  toggles: [] as string[],
  /** The last queue saved on this phone (PAR-HOME-01); null = none. */
  savedQueue: null as unknown,
  /** What the phone reaches offline (PAR-OFFL-04); null = online. */
  reach: null as null | OfflineReach,
  navigated: [] as unknown[][],
  /** How many times Home worked out its rows (`homeView`, `homeRecentlyAdded`). */
  computed: { view: 0, added: 0 },
}));
const log = (step: string, detail: unknown) => console.info(`[PARROT-MOBILE-HOME-001] ${step}`, JSON.stringify(detail));

// The app-wide pull to refresh (PAR-REFRESH-01) has its own test (mobile-shell app-pull-refresh).
vi.mock("@space/mobile-shell/pull-to-refresh", () => ({ AppRefreshProvider: ({ children }: { children: unknown }) => children, useAppRefresh: () => null, useAppRefreshScroll: () => ({}) }));
vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  const useRef = <T,>(initial: T) => ({ current: initial });
  const useEffect = (fn: () => void | (() => void)) => void fn();
  const useState = <T,>(initial: T) => [initial, () => undefined];
  const useCallback = <T,>(fn: T) => fn;
  // React's memo across renders: each memo (told apart by its code) runs again only when one of its deps changed.
  const memos = new Map<string, { deps: readonly unknown[]; value: unknown }>();
  const useMemo = <T,>(fn: () => T, deps: readonly unknown[]): T => {
    const held = memos.get(fn.toString());
    if (held && held.deps.length === deps.length && held.deps.every((dep, i) => Object.is(dep, deps[i]))) return held.value as T;
    const value = fn();
    memos.set(fn.toString(), { deps, value });
    return value;
  };
  const hooks = { useRef, useEffect, useLayoutEffect: useEffect, useState, useCallback, useMemo };
  return { ...actual, default: { ...actual, ...hooks }, ...hooks };
});
vi.mock("@space/parrot-core", async () => {
  const actual = await vi.importActual<typeof import("@space/parrot-core")>("@space/parrot-core");
  return {
    ...actual,
    homeView: (...args: Parameters<typeof actual.homeView>) => (state.computed.view++, actual.homeView(...args)),
    homeRecentlyAdded: (...args: Parameters<typeof actual.homeRecentlyAdded>) => (state.computed.added++, actual.homeRecentlyAdded(...args)),
  };
});
vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  FlatList: "FlatList",
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  StyleSheet: { create: <T extends Record<string, unknown>>(styles: T) => styles, hairlineWidth: 1, absoluteFill: {} },
  Text: "Text",
  TextInput: "TextInput",
  View: "View",
}));
vi.mock("lucide-react-native", () =>
  Object.fromEntries(["House", "LibraryBig", "ListMusic", "Search", "Settings", "Pause", "Play", "Shuffle"].map((name) => [name, `Icon:${name}`]))
);
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate: (...args: unknown[]) => void state.navigated.push(args) }), useIsFocused: () => true }));
vi.mock("@space/mobile-shell/logger", () => ({
  scopeLogger: (scope: string) => ({
    info: (event: string, data?: unknown) => console.info(`[${scope}] ${event}`, JSON.stringify(data ?? {})),
    warn: (event: string, data?: unknown) => console.warn(`[${scope}] ${event}`, JSON.stringify(data ?? {})),
    error: (event: string, data?: unknown) => console.error(`[${scope}] ${event}`, JSON.stringify(data ?? {})),
    debug: () => undefined,
  }),
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
// A Home row stands in as its title, its "See all" and the list it wraps (the shell's own test covers the rail itself),
// so the rows below are found by testID and their items as FlatList data.
type RailProps = { title: string; items: unknown; seeAll?: { label: string; onPress: () => void }; testID?: string };
const { MobileHomeRail } = vi.hoisted(() => ({
  MobileHomeRail: ({ title, items, seeAll, testID }: RailProps) => ({
    type: "View",
    props: {
      testID,
      children: [
        { type: "Text", props: { children: title } },
        seeAll ? { type: "Pressable", props: { testID: `${testID}-see-all`, onPress: seeAll.onPress, children: { type: "Text", props: { children: seeAll.label } } } } : null,
        { type: "FlatList", props: { data: items } },
      ],
    },
  }),
}));
vi.mock("@space/mobile-shell/components", () => ({ SkyCover: "SkyCover", useSkyScroll: () => ({}), MobileHomeRail, MobileTabPager: "MobileTabPager", MobileShellNoticeHost: "MobileShellNoticeHost", MobileLibraryLoading: "MobileLibraryLoading" }));
vi.mock("../src/screens/addMusic/Progress", () => ({ AddMusicStatusRow: "AddMusicStatusRow" }));
vi.mock("../src/state/addMusic", () => ({ useSharedMusic: () => {} }));
vi.mock("../src/state/manage", () => ({ useManage: () => ({ notify: () => {} }) }));
vi.mock("../src/screens/EmptyLibrary", () => ({ EmptyLibrary: "EmptyLibrary" }));
vi.mock("@space/mobile-shell/render-boundary", () => ({ guardRenderItem: (_name: string, render: unknown) => render }));
vi.mock("@space/mobile-shell/i18n", () => ({
  useTranslation: () => ({
    t: (key: string, options?: { count?: number; time?: string }) =>
      options?.time !== undefined ? `${key}@${options.time}` : options?.count === undefined ? key : `${key}#${options.count}`,
    i18n: { language: "en" },
  }),
}));
vi.mock("@space/mobile-shell/tab-bar", () => ({ MobileTabBar: "MobileTabBar" }));
vi.mock("../src/screens/art", () => ({ HomeWave: "HomeWave", ParrotArt: "ParrotArt" }));
vi.mock("../src/screens/AlbumGrid", () => ({ AlbumTile: "AlbumTile" }));
vi.mock("../src/screens/ui", () => ({ ErrorText: "ErrorText" }));
vi.mock("../src/screens/sky", () => ({ ParrotSky: "ParrotSky" }));
vi.mock("../src/screens/LibraryScreen", () => ({ LibraryScreen: "LibraryScreen" }));
vi.mock("../src/screens/PlaylistsView", () => ({ PlaylistsView: "PlaylistsView" }));
vi.mock("../src/screens/SettingsScreen", () => ({ SettingsScreen: "SettingsScreen" }));
vi.mock("../src/screens/NowPlayingBar", () => ({ NowPlayingBar: "NowPlayingBar" }));
vi.mock("../src/screens/PhoneSearch", () => ({ PhoneSearch: "PhoneSearch" }));
vi.mock("../src/state/session", () => ({ useSession: () => ({ library: { status: state.libraryStatus, error: null, version: 1 } }) }));
vi.mock("../src/brand", () => ({ PARROT_MASCOT: 9 }));
vi.mock("../src/state/useQuery", () => ({ useQuery: () => ({ data: state.data, error: null, loading: !state.answered, answered: state.answered }) }));
vi.mock("../src/state/usePlay", () => ({
  usePlay: () => ({ play: async (...args: unknown[]) => (state.played.push(args), true), starting: null, error: null }),
}));
vi.mock("../src/state/usePlayerState", () => ({ usePlayerState: () => state.player, useNowPlaying: () => null }));
vi.mock("@space/mobile-audio-playback", () => ({
  AudioPlayback: {
    play: async () => void state.toggles.push("play"),
    pause: async () => void state.toggles.push("pause"),
    setRepeatMode: async (mode: string) => void state.toggles.push(`repeat:${mode}`),
  },
  showsPause: (s: { playWhenReady: boolean; suppressed: boolean; state: string }) => s.playWhenReady && !s.suppressed && s.state !== "ended",
}));
vi.mock("../src/state/history", () => ({ useListeningHistory: () => state.history, useSavedQueue: () => state.savedQueue }));
vi.mock("../src/screens/kept", () => ({ useOfflineReach: () => state.reach }));
vi.mock("../src/lib/library", () => ({ listAlbums: async () => [], listArtists: async () => [], listSongs: async () => [] }));

import { HomeScreen } from "../src/screens/HomeScreen";
import { nowPlayingTitles } from "../src/lib/nowPlaying";
import { MainScreen } from "../src/screens/MainScreen";

type Element = { type: unknown; props: Record<string, unknown> & { children?: unknown } };
const all = (node: unknown, match: (el: Element) => boolean, out: Element[] = []): Element[] => {
  if (Array.isArray(node)) node.forEach((child) => all(child, match, out));
  else if (node && typeof node === "object") {
    const element = node as Element;
    if (match(element)) out.push(element);
    all(element.props?.children, match, out);
  }
  return out;
};
const byTestId = (node: unknown, id: string) => all(node, (el) => el.props?.testID === id)[0];
const texts = (node: unknown) => all(node, (el) => el.type === "Text").map((el) => el.props.children);
// A row is the shell's Home rail: render it to reach its title, "See all" and list.
const shelf = (home: Element, id: string) => {
  const element = all(home, (el) => el.props?.testID === id)[0]!;
  return (element.type as (props: unknown) => Element)(element.props);
};

const albums = [
  { id: "alb-ht", title: "Hollow Signal", artistName: "Linnet Park", year: 2000, kind: "album", trackCount: 12, addedAt: 2 },
  { id: "alb-me", title: "Meltway", artistName: "Linnet Park", year: 2003, kind: "album", trackCount: 13, addedAt: 1 },
  { id: "alb-fm", title: "The Turning Tied", artistName: "Fern Minor", year: null, kind: "album", trackCount: 1, addedAt: 3 },
];
const artists = [
  { id: "art-fm", name: "Fern Minor", albumCount: 1, trackCount: 1 },
  { id: "art-lp", name: "Linnet Park", albumCount: 2, trackCount: 3 },
];
const songs = [
  { id: "t-nook", title: "Nook", albumId: "alb-me", albumTitle: "Meltway", artistId: "art-lp", artistName: "Linnet Park", disc: 1, number: 13, durationMs: 185_000 },
  { id: "t-fable", title: "Fable", albumId: "alb-me", albumTitle: "Meltway", artistId: "art-lp", artistName: "Linnet Park", disc: 1, number: 7, durationMs: 162_000 },
  { id: "t-end", title: "At the Gate", albumId: "alb-ht", albumTitle: "Hollow Signal", artistId: "art-lp", artistName: "Linnet Park", disc: 1, number: 8, durationMs: 216_000 },
  { id: "t-rem", title: "Remember the Harbor", albumId: "alb-fm", albumTitle: "The Turning Tied", artistId: "art-fm", artistName: "Fern Minor", disc: 1, number: 1, durationMs: 230_000 },
];
// The card's detail line: the album, " · ", then the artist (PAR-HOME-01).
const detailOf = (jump: Element) => {
  const detail = byTestId(jump, "home-jump-detail")!;
  return { album: byTestId(detail, "home-jump-album")!, artist: byTestId(detail, "home-jump-artist")!, children: [detail.props.children].flat() };
};
const flush = () => {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, 0);
  return promise;
};

describe("the phone's Home", () => {
  it("opens first: Home is the active tab and gets its rows' See all", () => {
    const main = MainScreen({ navigation: { navigate: () => undefined }, route: {} } as never) as unknown as Element;
    const bar = all(main, (el) => el.type === "MobileTabBar")[0]!;
    const pager = all(main, (el) => el.type === "MobileTabPager")[0]!;
    const home = (pager.props.children as (tabId: string) => Element)("home");
    log("main", { activeTab: bar.props.activeTab, pagerTab: pager.props.activeTab, home: home.type === HomeScreen });
    expect(bar.props.activeTab).toBe("home");
    expect(pager.props.activeTab).toBe("home");
    expect(home.type).toBe(HomeScreen);
    expect(typeof home.props.onSeeAll).toBe("function");
    expect(typeof home?.props.onSeeAll).toBe("function");
  });

  it("after two Linnet Park albums with no saved queue: Jump back in on the last song, Recently played newest first, Linnet Park first in Your artists", () => {
    state.savedQueue = null;
    state.data = { albums, artists, songs };
    state.history = {
      version: 1,
      albums: [
        { albumId: "alb-me", trackId: "t-nook", positionMs: 78_000, playedAt: 20 },
        { albumId: "alb-ht", trackId: "t-end", positionMs: 30_000, playedAt: 10 },
      ],
      artistPlays: { "art-lp": 4 },
    } as ListeningHistory;
    const seeAll: string[] = [];
    const home = HomeScreen({ onSeeAll: (view) => void seeAll.push(view) }) as unknown as Element;
    // No page title (PAR-NAV-04): the page opens on the Jump back in card.
    const firstShown = [home.props.children].flat().find((child) => child !== null && child !== undefined && child !== false) as Element;
    log("top", { first: firstShown.props.testID, headings: all(home, (el) => el.props?.accessibilityRole === "header").length });
    expect(firstShown.props.testID).toBe("home-jump");
    expect(all(home, (el) => el.props?.accessibilityRole === "header")).toHaveLength(0);
    const jump = byTestId(home, "home-jump")!;
    log("jump", texts(jump));
    expect(texts(jump)).toContain("SHELL.HOME.JUMPBACKIN");
    expect(texts(jump)).toContain("Nook");
    const detail = detailOf(jump);
    log("detail", { album: detail.album.props, artist: detail.artist.props });
    expect(detail.children[1]).toBe(" · ");
    expect(detail.album.props.children).toBe("Meltway");
    expect(detail.artist.props.children).toBe("Linnet Park");
    expect(texts(byTestId(jump, "home-resume"))).toEqual(["shell.home.resume@1:18"]);
    expect(byTestId(jump, "home-shuffle")).toBeUndefined();
    const wave = all(jump, (el) => el.type === "HomeWave")[0]!;
    log("wave", wave.props);
    expect(wave.props.progress).toBeCloseTo(78_000 / 185_000, 5);

    const recent = shelf(home, "home-albums");
    const recentList = all(recent, (el) => el.type === "FlatList")[0]!;
    log("recent", { title: texts(recent)[0], ids: (recentList.props.data as { id: string }[]).map((a) => a.id) });
    expect(texts(recent)[0]).toBe("shell.home.recentlyPlayed");
    expect((recentList.props.data as { title: string }[]).map((a) => a.title)).toEqual(["Meltway", "Hollow Signal"]);

    const yours = shelf(home, "home-artists");
    const artistList = all(yours, (el) => el.type === "FlatList")[0]!;
    log("artists", (artistList.props.data as { name: string }[]).map((a) => a.name));
    expect(texts(yours)[0]).toBe("shell.home.yourArtists");
    expect((artistList.props.data as { name: string }[])[0]?.name).toBe("Linnet Park");

    (byTestId(recent, "home-albums-see-all")!.props.onPress as () => void)();
    (byTestId(yours, "home-artists-see-all")!.props.onPress as () => void)();
    log("see-all", seeAll);
    expect(seeAll).toEqual(["albums", "artists"]);

    // Resume starts Nook at 1:18 in Meltway, in album order.
    (byTestId(jump, "home-resume")!.props.onPress as () => void)();
    const [queue, index, , options] = state.played.at(-1) as [{ title: string }[], number, unknown, { startPositionMs: number }];
    log("resume", { queue: queue.map((s) => s.title), index, options });
    expect(queue.map((s) => s.title)).toEqual(["Fable", "Nook"]);
    expect(queue[index]?.title).toBe("Nook");
    expect(options.startPositionMs).toBe(78_000);
  });

  // @req PAR-HOME-01
  it("Recently added sits right under Recently played, newest added first, before or after any play; its See all asks for Albums sorted Recently added", () => {
    state.data = { albums, artists, songs };
    for (const history of [
      { version: 1, albums: [], artistPlays: {} },
      { version: 1, albums: [{ albumId: "alb-me", trackId: "t-nook", positionMs: 78_000, playedAt: 20 }], artistPlays: { "art-lp": 1 } },
    ] as ListeningHistory[]) {
      state.history = history;
      const seeAll: unknown[][] = [];
      const home = HomeScreen({ onSeeAll: (...args) => void seeAll.push(args) }) as unknown as Element;
      const order = all(home, (el) => typeof el.props?.testID === "string" && el.props.testID.startsWith("home-") && !el.props.testID.endsWith("see-all")).map(
        (el) => el.props.testID
      );
      const added = shelf(home, "home-added");
      const list = all(added, (el) => el.type === "FlatList")[0]!;
      const titles = (list.props.data as { title: string }[]).map((a) => a.title);
      log("recently added", { played: history.albums.length, order, title: texts(added)[0], titles });
      expect(order.indexOf("home-added")).toBeGreaterThan(-1);
      expect(order.indexOf("home-added")).toBe(order.indexOf("home-albums") + 1);
      expect(texts(added)[0]).toBe("shell.home.recentlyAdded");
      expect(titles).toEqual(["The Turning Tied", "Hollow Signal", "Meltway"]);
      (byTestId(added, "home-added-see-all")!.props.onPress as () => void)();
      expect(seeAll).toEqual([["albums", "recent"]]);
    }
  });

  // @req PAR-HOME-01
  // @bugfix @regression-proof Chris 2026-11-16: the card said "Resume 0:20" while Meltway was playing.
  it("while Meltway plays the card shows Pause and pauses it; paused, Resume names where the song stands and continues it", () => {
    nowPlayingTitles.set("t-nook", { title: "Nook", artist: "Linnet Park", album: "Meltway", albumId: "alb-me" });
    state.data = { albums, artists, songs };
    state.history = { version: 1, albums: [{ albumId: "alb-me", trackId: "t-nook", positionMs: 20_000, playedAt: 20 }], artistPlays: { "art-lp": 1 } } as ListeningHistory;
    state.played = [];
    state.toggles = [];
    const base = { mediaId: "t-nook", positionMs: 92_500, durationMs: 185_000, suppressed: false, state: "ready", index: 0, count: 2 };

    state.player = { ...base, playing: true, playWhenReady: true };
    let jump = byTestId(HomeScreen({ onSeeAll: () => undefined }), "home-jump")!;
    log("playing", { texts: texts(byTestId(jump, "home-resume")), wave: all(jump, (el) => el.type === "HomeWave")[0]?.props });
    expect(texts(byTestId(jump, "home-resume"))).toEqual(["player.controls.pause"]);
    // Chris 2026-12-18: while it plays the card is headed Now playing, not Jump back in.
    expect(texts(jump)).toContain("SHELL.HOME.NOWPLAYING");
    expect(texts(jump)).not.toContain("SHELL.HOME.JUMPBACKIN");
    expect(all(jump, (el) => el.type === "HomeWave")[0]!.props.progress).toBeCloseTo(0.5);
    (byTestId(jump, "home-resume")!.props.onPress as () => void)();

    state.player = { ...base, playing: false, playWhenReady: false };
    jump = byTestId(HomeScreen({ onSeeAll: () => undefined }), "home-jump")!;
    log("paused", { texts: texts(byTestId(jump, "home-resume")), toggles: state.toggles });
    expect(texts(byTestId(jump, "home-resume"))).toEqual(["shell.home.resume@1:32"]);
    expect(texts(jump)).toContain("SHELL.HOME.JUMPBACKIN");
    (byTestId(jump, "home-resume")!.props.onPress as () => void)();

    log("presses", { toggles: state.toggles, played: state.played.length });
    expect(state.toggles).toEqual(["pause", "play"]);
    // Neither press restarts the album from the history's 0:20.
    expect(state.played).toEqual([]);
    state.player = null;
    nowPlayingTitles.clear();
  });

  it("before anything is played here: Start listening with Play on the library's first album, then its albums", () => {
    state.data = { albums, artists, songs };
    state.history = { version: 1, albums: [], artistPlays: {} };
    state.savedQueue = null;
    const home = HomeScreen({ onSeeAll: () => undefined }) as unknown as Element;
    const jump = byTestId(home, "home-jump")!;
    log("start", texts(jump));
    expect(texts(jump)).toContain("SHELL.HOME.STARTLISTENING");
    expect(texts(jump)).toContain("Hollow Signal");
    expect(byTestId(jump, "home-jump-detail")!.props.children).toBe("Linnet Park · 2000 · parrot.library.songs#12");
    expect(texts(byTestId(jump, "home-resume"))).toEqual(["player.controls.play"]);
    expect(byTestId(jump, "home-shuffle")).toBeUndefined();
    expect(texts(shelf(home, "home-albums"))[0]).toBe("parrot.library.view.albums");
  });

  // @req PAR-HOME-01
  // Chris 2026-11-30: the card shows the last listening session, not an album, and Resume puts the whole queue back:
  // the songs before the restored one stay for Previous, and with shuffle on the saved play order goes with them.
  it("with a saved queue: the song as title, its album and artist as links, and Resume puts the same queue back with its order, shuffle and repeat", async () => {
    log("phase", "saved-queue:start");
    state.data = { albums, artists, songs };
    state.history = { version: 1, albums: [], artistPlays: {} };
    state.player = null;
    state.played = [];
    state.toggles = [];
    state.navigated = [];
    // Queued Remember the Harbor, At the Gate, Nook; shuffled into At the Gate, Nook, Remember the Harbor; on Nook.
    state.savedQueue = { version: 1, songs: ["t-end", "t-nook", "t-rem"], queued: [2, 0, 1], position: 1, shuffle: true, repeat: "all", positionMs: 61_000, savedAt: 5 } satisfies SavedQueue;
    const jump = byTestId(HomeScreen({ onSeeAll: () => undefined }), "home-jump")!;
    const detail = detailOf(jump);
    log("card", { texts: texts(jump), album: detail.album.props.accessibilityRole, artist: detail.artist.props.accessibilityRole });
    expect(texts(jump)).toContain("SHELL.HOME.JUMPBACKIN");
    expect(byTestId(jump, "home-jump-title")!.props.children).toBe("Nook");
    expect(detail.album.props).toMatchObject({ accessibilityRole: "link", children: "Meltway" });
    expect(detail.artist.props).toMatchObject({ accessibilityRole: "link", children: "Linnet Park" });
    expect(byTestId(jump, "home-shuffle")).toBeUndefined();
    expect(texts(byTestId(jump, "home-resume"))).toEqual(["shell.home.resume@1:01"]);
    expect(all(jump, (el) => el.type === "HomeWave")[0]!.props).toMatchObject({ seed: "t-nook" });
    expect(all(jump, (el) => el.type === "HomeWave")[0]!.props.progress).toBeCloseTo(61_000 / 185_000, 5);

    (detail.album.props.onPress as () => void)();
    (detail.artist.props.onPress as () => void)();
    log("links", state.navigated);
    expect(state.navigated[0]).toEqual(["Album", expect.objectContaining({ albumId: "alb-me", title: "Meltway", artistName: "Linnet Park" })]);
    expect(state.navigated[1]).toEqual(["Artist", { artistId: "art-lp", name: "Linnet Park" }]);

    (byTestId(jump, "home-resume")!.props.onPress as () => void)();
    await flush();
    const [queue, index, album, options] = state.played.at(-1) as [{ title: string }[], number, unknown, { startPositionMs: number; shuffle: boolean; order?: number[] }];
    log("resume", { queue: queue.map((s) => s.title), index, options, toggles: state.toggles });
    // The whole queue in the order it was queued, on Nook, with the play order as list indices: At the Gate (1) comes
    // before Nook (2), so Previous goes back to it, and Remember the Harbor (0) after; nothing is drawn again.
    expect(queue.map((s) => s.title)).toEqual(["Remember the Harbor", "At the Gate", "Nook"]);
    expect(index).toBe(2);
    expect(album).toBeUndefined();
    expect(options).toEqual({ shuffle: true, order: [1, 2, 0], startPositionMs: 61_000 });
    expect(state.toggles).toEqual(["repeat:all"]);
    log("phase", "saved-queue:end");
  });

  // @req PAR-HOME-01
  it("songs gone from the library are left out of the restored queue; when the song playing is gone the next one plays from its start", async () => {
    log("phase", "dropped:start");
    state.data = { albums, artists, songs: songs.filter((song) => song.id !== "t-nook") };
    state.history = { version: 1, albums: [], artistPlays: {} };
    state.played = [];
    state.toggles = [];
    state.savedQueue = { version: 1, songs: ["t-end", "t-nook", "t-rem"], queued: [0, 1, 2], position: 1, shuffle: false, repeat: "off", positionMs: 61_000, savedAt: 5 } satisfies SavedQueue;
    const jump = byTestId(HomeScreen({ onSeeAll: () => undefined }), "home-jump")!;
    log("card", texts(jump));
    expect(byTestId(jump, "home-jump-title")!.props.children).toBe("Remember the Harbor");
    expect(detailOf(jump).album.props.children).toBe("The Turning Tied");
    expect(detailOf(jump).artist.props.children).toBe("Fern Minor");
    expect(texts(byTestId(jump, "home-resume"))).toEqual(["player.controls.play"]);
    (byTestId(jump, "home-resume")!.props.onPress as () => void)();
    await flush();
    const [queue, index, , options] = state.played.at(-1) as [{ title: string }[], number, unknown, { startPositionMs: number; shuffle: boolean; order?: number[] }];
    log("resume", { queue: queue.map((s) => s.title), index, options, toggles: state.toggles });
    // At the Gate stays before the song that plays, so Previous goes back to it; shuffle off sends no order.
    expect(queue.map((s) => s.title)).toEqual(["At the Gate", "Remember the Harbor"]);
    expect(index).toBe(1);
    expect(options).toEqual({ shuffle: false, startPositionMs: 0 });
    expect("order" in options && options.order !== undefined).toBe(false);
    expect(state.toggles).toEqual(["repeat:off"]);
    log("phase", "dropped:end");
  });

  // @req PAR-HOME-01
  it("a saved queue with none of its songs left in the library falls back to Start listening", () => {
    state.data = { albums, artists, songs };
    state.history = { version: 1, albums: [], artistPlays: {} };
    state.savedQueue = { version: 1, songs: ["gone-1", "gone-2"], queued: [0, 1], position: 0, shuffle: false, repeat: "off", positionMs: 9_000, savedAt: 5 } satisfies SavedQueue;
    const jump = byTestId(HomeScreen({ onSeeAll: () => undefined }), "home-jump")!;
    log("fallback", texts(jump));
    expect(texts(jump)).toContain("SHELL.HOME.STARTLISTENING");
    expect(byTestId(jump, "home-jump-title")!.props.children).toBe("Hollow Signal");
    state.savedQueue = null;
  });

  it("@req PAR-EMPTY-01 an empty or missing library shows the empty-library screen, not a one-line text", () => {
    state.data = { albums: [], artists: [], songs: [] };
    const empty = HomeScreen({ onSeeAll: () => undefined }) as unknown as Element;
    state.libraryStatus = "missing";
    const missing = HomeScreen({ onSeeAll: () => undefined }) as unknown as Element;
    state.libraryStatus = "ready";
    log("empty", { empty: empty.type, missing: missing.type });
    expect(empty.type).toBe("EmptyLibrary");
    expect(missing.type).toBe("EmptyLibrary");
  });

  it("@req UX-WAIT-04 while the library opens: the app's loading screen with \"Loading library…\", no spinner, no title", () => {
    state.libraryStatus = "loading";
    const home = HomeScreen({ onSeeAll: () => undefined }) as unknown as Element;
    state.libraryStatus = "ready";
    log("loading", { type: home.type, props: home.props, spinners: all(home, (el) => el.type === "ActivityIndicator").length });
    expect(home.type).toBe("MobileLibraryLoading");
    expect(home.props).toMatchObject({ app: "parrot", source: 9, label: "parrot.library.loading" });
    expect(all(home, (el) => el.type === "ActivityIndicator")).toHaveLength(0);
    expect(all(home, (el) => el.props?.accessibilityRole === "header")).toHaveLength(0);
  });

  it("@req UX-WAIT-04 opened but its albums not read yet: the loading screen, never the empty library", () => {
    state.answered = false;
    state.data = null;
    const unread = HomeScreen({ onSeeAll: () => undefined }) as unknown as Element;
    // The answer of the library version before (a new version just opened): not a verdict on this one either.
    state.data = { albums: [], artists: [], songs: [] };
    const stale = HomeScreen({ onSeeAll: () => undefined }) as unknown as Element;
    state.answered = true;
    const read = HomeScreen({ onSeeAll: () => undefined }) as unknown as Element;
    log("unanswered", { unread: unread.type, stale: stale.type, read: read.type });
    expect(unread.type).toBe("MobileLibraryLoading");
    expect(stale.type).toBe("MobileLibraryLoading");
    expect(read.type).toBe("EmptyLibrary");
  });

  it("@req PAR-OFFL-04 offline, Home greys out and disables what is not kept on the phone; kept tiles stay in colour", () => {
    state.data = { albums, artists, songs };
    state.history = {
      version: 1,
      albums: [
        { albumId: "alb-me", trackId: "t-nook", positionMs: 78_000, playedAt: 20 },
        { albumId: "alb-ht", trackId: "t-end", positionMs: 30_000, playedAt: 10 },
      ],
      artistPlays: { "art-lp": 4, "art-fm": 1 },
    } as ListeningHistory;
    state.savedQueue = null;
    state.player = null;
    const flat = (style: unknown): Record<string, unknown> => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
    const render = () => {
      const home = HomeScreen({ onSeeAll: () => undefined }) as unknown as Element;
      const tiles = (id: string) => {
        const rail = byTestId(home, id)!;
        const items = rail.props.items as { id: string; title: string }[];
        const renderItem = rail.props.renderItem as (item: unknown) => Element;
        const unavailable = (album: unknown) => all(renderItem(album), (el) => el.type === "AlbumTile")[0]!.props.unavailable;
        return Object.fromEntries(items.map((album) => [album.title.split(" ").at(-1)!.toLowerCase(), unavailable(album)]));
      };
      const artistRail = byTestId(home, "home-artists")!;
      const artistTiles = Object.fromEntries(
        (artistRail.props.items as { id: string; name: string }[]).map((artist) => {
          const tile = (artistRail.props.renderItem as (item: unknown) => Element)(artist);
          return [artist.name.split(" ")[0]!.toLowerCase(), { disabled: tile.props.disabled, look: flat(byTestId(tile, "artist-tile-content")!.props.style) }];
        })
      );
      const jump = byTestId(home, "home-jump")!;
      return {
        played: tiles("home-albums"),
        added: tiles("home-added"),
        artists: artistTiles,
        card: flat(byTestId(jump, "home-jump-content")!.props.style),
        resumeDisabled: byTestId(jump, "home-resume")!.props.disabled,
        albumOpens: byTestId(jump, "home-jump-album")!.props.onPress,
      };
    };

    // Only "At the Gate" (Hollow Signal, Linnet Park) is kept; the card would resume Nook, which is not.
    state.reach = offlineReach(new Set(["t-end"]), songs as never);
    const onlyHollow = render();
    log("offline-hollow", onlyHollow);
    expect(onlyHollow.played).toEqual({ meltway: true, signal: false });
    expect(onlyHollow.added).toMatchObject({ tied: true, signal: false });
    expect(onlyHollow.artists.fern).toEqual({ disabled: true, look: expect.objectContaining(UNAVAILABLE_LOOK) });
    expect(onlyHollow.artists.linnet!.disabled).toBe(false);
    expect(onlyHollow.artists.linnet!.look.opacity).toBeUndefined();
    expect(onlyHollow.card).toMatchObject(UNAVAILABLE_LOOK);
    expect(onlyHollow.resumeDisabled).toBe(true);
    expect(onlyHollow.albumOpens).toBeUndefined();

    // Nook is kept: the card stays in colour and resumes; Hollow Signal greys out.
    state.reach = offlineReach(new Set(["t-nook"]), songs as never);
    const onlyNook = render();
    log("offline-nook", onlyNook);
    expect(onlyNook.played).toEqual({ meltway: false, signal: true });
    expect(onlyNook.card.opacity).toBeUndefined();
    expect(onlyNook.resumeDisabled).toBe(false);
    expect(typeof onlyNook.albumOpens).toBe("function");

    // Online nothing greys out.
    state.reach = null;
    const online = render();
    log("online", online);
    expect(Object.values(online.played)).toEqual([false, false]);
    expect(Object.values(online.added)).toEqual([false, false, false]);
    expect(Object.values(online.artists).map((tile) => tile.disabled)).toEqual([false, false]);
    expect(online.card.opacity).toBeUndefined();
    expect(online.resumeDisabled).toBe(false);
  });

  it("@req PAR-PERF-01 the player's poll each second never works Home's rows out again; a new history or library does", () => {
    state.data = { albums, artists, songs };
    state.history = { version: 1, albums: [{ albumId: "alb-me", trackId: "t-nook", positionMs: 20_000, playedAt: 20 }], artistPlays: { "art-lp": 1 } } as ListeningHistory;
    state.savedQueue = null;
    const base = { mediaId: "t-nook", durationMs: 185_000, suppressed: false, state: "ready", index: 0, count: 2, playing: true, playWhenReady: true };
    state.player = { ...base, positionMs: 1_000 };
    HomeScreen({ onSeeAll: () => undefined });
    state.computed = { view: 0, added: 0 };
    const progress = [20_000, 40_000, 60_000, 80_000].map((positionMs) => {
      state.player = { ...base, positionMs };
      return all(byTestId(HomeScreen({ onSeeAll: () => undefined }), "home-jump"), (el) => el.type === "HomeWave")[0]!.props.progress as number;
    });
    log("polls", { computed: state.computed, progress });
    expect(state.computed).toEqual({ view: 0, added: 0 });
    expect(progress[3]).toBeGreaterThan(progress[0]!);

    state.history = { ...state.history, artistPlays: { "art-fm": 9 } };
    const artistsRow = shelf(HomeScreen({ onSeeAll: () => undefined }) as unknown as Element, "home-artists");
    state.data = { albums: [...albums], artists, songs };
    HomeScreen({ onSeeAll: () => undefined });
    log("changed", { computed: state.computed });
    expect(state.computed).toEqual({ view: 2, added: 1 });
    expect((all(artistsRow, (el) => el.type === "FlatList")[0]!.props.data as { id: string }[])[0]!.id).toBe("art-fm");
    state.player = null;
  });
});

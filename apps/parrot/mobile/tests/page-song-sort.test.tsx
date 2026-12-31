/**
 * @test-id PARROT-MOBILE-PAGE-SONG-SORT-001
 * @level unit
 * @req PAR-LIB-08[parrot]
 * @req PAR-LIB-10[parrot]
 * @req PAR-PERF-01[parrot]
 * @why Chris (2026-12-01, chat): album, artist and playlist song lists work like the Songs tab, and the phone screens get
 *   the extra sorts. The phone's album page and its playlist pages (Liked songs included) had no Sort at all; now their
 *   "…" opens a Sort sheet with the page's own order first ("Track order", "Playlist order"), the default and the way
 *   back, then the Songs tab's named sorts and its extra orders (year and length the other way, BPM and the number
 *   fields both ways). Play, Shuffle, the heart and a tapped song follow the order shown; the album's missing songs show
 *   only in track order; a song's Remove still names its place in the playlist. The library's songs (BPM, year, fields)
 *   are read only once the sheet opens. The real screens and the shared sheets are mounted against a mocked React Native.
 *   PAR-PERF-01 (Chris 2026-12-01): a playlist can hold the whole library, so its list draws only the rows near the screen,
 *   every row one height; the sort still runs over every song. An album keeps its rows' own heights and gets the window.
 * @covers apps/parrot/mobile/src/screens/SongSortSheet.tsx
 * @covers apps/parrot/mobile/src/screens/AlbumScreen.tsx
 * @covers apps/parrot/mobile/src/screens/PlaylistScreen.tsx
 */
import React from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SHELL_EN } from "@space/parrot-core/shell-strings";

const log = (phase: string, detail: unknown = {}) => console.info(`[PARROT-MOBILE-PAGE-SONG-SORT-001] phase=${phase}`, JSON.stringify(detail));

const facts = (id: string, title: string, year: number | null, bpm: number | null, energy: number | null) => ({
  id,
  albumId: `al-${id}`,
  title,
  artistName: "Juniper Skies",
  artistId: "ar-j",
  albumTitle: "Anchor",
  durationMs: 200_000,
  year,
  genre: "Lindy hop",
  lossless: false,
  hasLyrics: false,
  addedAt: 1,
  bpm,
  bpmSource: bpm === null ? null : "detected",
  fields: (energy === null ? {} : { "fd-energy": energy }) as Record<string, number>,
});
// The album "Low Orbit": tracks 1 to 3 owned, track 4 missing.
const ALBUM_FACTS = [facts("t1", "Liftoff", 2001, 128, 3), facts("t2", "Apogee", 2001, 95, 8), facts("t3", "Perigee", 2001, null, 5)];
const TRACKS = ALBUM_FACTS.map((song, index) => ({
  id: song.id,
  title: song.title,
  albumId: "al-lo",
  artistId: "ar-n",
  artistName: "Nova",
  disc: 1,
  number: index + 1,
  durationMs: song.durationMs,
}));
const TRACKLIST = [
  { disc: 1, number: 1, title: "Liftoff", durationMs: 180_000 },
  { disc: 1, number: 2, title: "Apogee", durationMs: 200_000 },
  { disc: 1, number: 3, title: "Perigee", durationMs: 210_000 },
  { disc: 1, number: 4, title: "Splashdown", durationMs: null },
];
// A playlist in its own order: Harbour, Gale, Atlas, Bloom.
const PLAYLIST = [facts("s-1", "Harbour", 1998, 128.4, 9), facts("s-2", "Gale", 2004, 95, 7), facts("s-3", "Atlas", 2012, 140, 4), facts("s-4", "Bloom", null, null, 10)];
const DEFS = [
  { id: "fd-energy", name: "Energy", kind: "number", choices: [], position: 0 },
  { id: "fd-mood", name: "Mood", kind: "choice", choices: ["Calm", "Party"], position: 1 },
];
const fake = vi.hoisted(() => ({
  actions: [] as Array<{ id: string; testID: string; onSelect: () => void }>,
  calls: [] as string[],
  factsRead: [] as boolean[],
}));

vi.mock("react-native", async () => {
  const react = await vi.importActual<typeof import("react")>("react");
  const host = (name: string) => (props: Record<string, unknown>) => react.createElement(name, props, props.children as React.ReactNode);
  return {
    ActivityIndicator: host("ActivityIndicator"),
    Alert: { alert: () => undefined },
    Keyboard: { addListener: () => ({ remove: () => undefined }) },
    Platform: { OS: "android", Version: 36 },
    FlatList: (props: {
      data: unknown[];
      renderItem: (info: { item: unknown; index: number }) => React.ReactNode;
      ListHeaderComponent?: React.ReactNode;
      initialNumToRender?: number;
      maxToRenderPerBatch?: number;
      windowSize?: number;
      getItemLayout?: unknown;
    }) =>
      react.createElement(
        "FlatList",
        // The window and the rows' places, as the screen hands them over (PAR-PERF-01).
        { testID: "page-songs", initialNumToRender: props.initialNumToRender, maxToRenderPerBatch: props.maxToRenderPerBatch, windowSize: props.windowSize, getItemLayout: props.getItemLayout },
        props.ListHeaderComponent,
        props.data.map((item, index) => react.createElement(react.Fragment, { key: index }, props.renderItem({ item, index })))
      ),
    Modal: (props: { visible: boolean; children?: React.ReactNode }) => (props.visible ? react.createElement("Modal", props, props.children) : null),
    Pressable: host("Pressable"),
    ScrollView: host("ScrollView"),
    StyleSheet: { create: <T,>(styles: T) => styles, hairlineWidth: 1, absoluteFill: {}, flatten: (style: unknown) => style },
    Text: host("Text"),
    TextInput: host("TextInput"),
    View: host("View"),
    useWindowDimensions: () => ({ width: 400, height: 800, fontScale: 1 }),
  };
});
vi.mock("react-native-svg", () => ({ default: "Svg", Defs: "Defs", LinearGradient: "LinearGradient", Rect: "Rect", Stop: "Stop" }));
vi.mock("lucide-react-native", () => {
  const icon = () => null;
  return {
    ArrowDownToLine: icon,
    ArrowUpDown: icon,
    CircleCheck: icon,
    Disc3: icon,
    Ellipsis: icon,
    Heart: icon,
    ListEnd: icon,
    ListFilter: icon,
    ListPlus: icon,
    ListStart: icon,
    MicVocal: icon,
    Pencil: icon,
    Play: icon,
    RefreshCw: icon,
    Shuffle: icon,
    Trash2: icon,
  };
});
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate: () => undefined, goBack: () => undefined }), useIsFocused: () => true }));
vi.mock("@space/mobile-shell/i18n", () => ({
  useTranslation: () => ({
    i18n: { language: "en" },
    t: (key: string, values: Record<string, unknown> = {}) => {
      const shell = SHELL_EN as Record<string, string>;
      const text = key.startsWith("shell.") ? (shell[key.slice("shell.".length)] ?? key) : key;
      return text.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? `{${name}}`));
    },
  }),
}));
vi.mock("@space/mobile-shell/bottom-sheet", async () => {
  const react = await vi.importActual<typeof import("react")>("react");
  return {
    MobileBottomSheet: (props: { visible: boolean; children?: React.ReactNode }) => (props.visible ? react.createElement("MobileBottomSheet", props, props.children) : null),
    MobileSheetScrollView: (props: { children?: React.ReactNode }) => react.createElement("ScrollView", props, props.children),
    useMobileSheetClose: () => (after?: () => void) => after?.(),
    useMobileDismissPan: () => () => ({}),
  };
});
vi.mock("@space/mobile-shell/components", async () => {
  const react = await vi.importActual<typeof import("react")>("react");
  return {
    MobileIconButton: (props: { children?: React.ReactNode }) => react.createElement("MobileIconButton", props, props.children),
    MobileKeepButton: () => null,
    useSkyScroll: () => ({}),
  };
});
vi.mock("@space/mobile-shell/render-boundary", () => ({ guardRenderItem: (_: string, render: unknown) => render }));
vi.mock("../src/theme", () => ({ colors: { textMuted: "#888", accent: "#0f0", accentText: "#000", text: "#fff", border: "#333", danger: "danger" }, spacing: { xs: 2, sm: 4, md: 8, lg: 16, xl: 24 } }));
vi.mock("../src/state/session", () => ({ useSession: () => ({ library: { status: "ready", version: 1 }, localChanges: 0 }) }));
vi.mock("../src/state/useQuery", () => ({
  // Each read answers by name; the library's songs with their fields only once the page asks for them.
  useQuery: (load: () => Promise<unknown>, deps: unknown[]) => {
    const text = String(load);
    const answer = (data: unknown) => ({ data, error: null, loading: false, answered: true });
    if (text.includes("listSongFields")) {
      fake.factsRead.push(deps[0] === true);
      const songs = new Map([...ALBUM_FACTS, ...PLAYLIST].map((song) => [song.id, song]));
      return answer(deps[0] ? { songs, defs: DEFS } : null);
    }
    if (text.includes("listAlbumTracklist")) return answer(TRACKLIST);
    if (text.includes("listAlbumTracks")) return answer(TRACKS);
    if (text.includes("listPlaylistSongs")) return answer(PLAYLIST);
    return answer(null);
  },
}));
vi.mock("../src/lib/library", () => ({
  albumHeader: async () => null,
  listAlbumTracklist: async () => null,
  listAlbumTracks: async () => [],
  listPlaylistSongs: async () => [],
  listSongFields: async () => ({ defs: [], songs: new Map() }),
  listSongs: async () => [],
}));
vi.mock("../src/lib/genres", () => ({ useGenreIndex: () => null }));
vi.mock("../src/lib/playlists", () => ({ isLikedPlaylist: (id: string) => id === "liked-songs" }));
vi.mock("../src/state/usePlay", () => ({
  usePlay: () => ({
    play: async (list: Array<{ id: string }>, index: number, _info?: unknown, options: { shuffle?: boolean } = {}) =>
      void fake.calls.push(`play:${list.map((song) => song.id).join(",")}@${index}${options.shuffle ? ":shuffle" : ""}`),
    queue: async (list: Array<{ id: string }>, where: string) => void fake.calls.push(`queue-${where}:${list.map((song) => song.id).join(",")}`),
    starting: null,
    error: null,
  }),
}));
vi.mock("../src/state/usePlayerState", () => ({ useNowPlaying: () => null }));
vi.mock("../src/state/manage", () => ({ useManage: () => ({ edit: () => undefined, remove: () => undefined }) }));
vi.mock("../src/state/playlistEditor", () => ({
  usePlaylistEditor: () => ({
    playlists: [{ id: "pl-mix", name: "Mix", trackIds: [], trackCount: 4 }],
    allLiked: () => false,
    toggleLikeAll: (ids: string[]) => void fake.calls.push(`like-all:${ids.join(",")}`),
    toggleKeep: () => undefined,
    queued: () => undefined,
    addToPlaylist: () => undefined,
    renamePlaylist: () => undefined,
    deletePlaylist: () => undefined,
    openActions: (_title: string, actions: Array<{ id: string; testID: string; onSelect: () => void }>) => void (fake.actions = actions),
    openSong: (song: { id: string }, from?: { playlistId: string; position: number }) =>
      void fake.calls.push(`song:${song.id}${from ? `:remove-from:${from.playlistId}@${from.position}` : ""}`),
    save: async () => undefined,
  }),
}));
vi.mock("../src/state/playlistTags", () => ({ PlaylistTagChips: () => null }));
vi.mock("../src/screens/art", () => ({ ParrotArt: () => null }));
vi.mock("../src/screens/equalizer", () => ({ PlayingBadge: () => null }));
vi.mock("../src/screens/kept", () => ({
  useKept: () => ({ state: () => "off", entry: () => undefined }),
  useOfflineReach: () => null,
  KeptLine: () => null,
}));
vi.mock("../src/screens/pageBack", () => ({ PageBackButton: () => null, usePageTop: () => 100, usePageBottom: () => 0 }));
vi.mock("../src/screens/sky", async () => {
  const react = await vi.importActual<typeof import("react")>("react");
  return { ParrotSky: ({ children }: { children?: React.ReactNode }) => react.createElement("Sky", {}, children) };
});
vi.mock("../src/screens/ui", async () => {
  const react = await vi.importActual<typeof import("react")>("react");
  return {
    Body: ({ children }: { children?: React.ReactNode }) => react.createElement("Body", {}, children),
    ErrorText: () => null,
    PageTitle: ({ actions }: { actions?: React.ReactNode }) => react.createElement("PageTitle", {}, actions),
    Title: ({ children }: { children?: React.ReactNode }) => react.createElement("Title", {}, children),
  };
});
vi.mock("../src/screens/SongListRow", async () => {
  const react = await vi.importActual<typeof import("react")>("react");
  return {
    SongListRow: (props: { title: string; onPress?: () => void; onMore?: () => void }) => react.createElement("SongRow", { testID: "song-row", ...props }),
    MissingSongRow: ({ title }: { title: string }) => react.createElement("MissingRow", { testID: "missing-row", title }),
    songKeptMark: () => null,
    songRowLinks: () => ({}),
    songRowNames: () => [],
  };
});

import { AlbumScreen } from "../src/screens/AlbumScreen";
import { PlaylistScreen } from "../src/screens/PlaylistScreen";
import { fixedRowHeight, LONG_LIST_WINDOW } from "../src/screens/listLayout";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let tree: ReactTestRenderer;
const mountAlbum = () => {
  const props = { route: { params: { albumId: "al-lo", title: "Low Orbit", artistName: "Nova", cover: null } }, navigation: { goBack: () => undefined, navigate: () => undefined } };
  act(() => {
    tree = create(<AlbumScreen {...(props as unknown as React.ComponentProps<typeof AlbumScreen>)} />);
  });
};
const mountPlaylist = (playlistId: string, name: string) => {
  const props = { route: { params: { playlistId, name } }, navigation: { goBack: () => undefined, navigate: () => undefined } };
  act(() => {
    tree = create(<PlaylistScreen {...(props as unknown as React.ComponentProps<typeof PlaylistScreen>)} />);
  });
};
afterEach(() => {
  act(() => tree?.unmount());
  fake.actions = [];
  fake.calls = [];
  fake.factsRead = [];
});

const byTestId = (id: string): ReactTestInstance[] => tree.root.findAll((node) => node.props.testID === id && typeof node.type === "string");
const one = (id: string) => {
  const found = byTestId(id);
  expect(found, id).toHaveLength(1);
  return found[0]!;
};
const press = (id: string) => act(() => void (one(id).props.onPress as () => void)());
const texts = (node: ReactTestInstance): string[] =>
  node.findAll((child) => String(child.type) === "Text").flatMap((child) => child.children.filter((c): c is string => typeof c === "string"));
/** The rows in the order shown: an owned song by title, a missing one as "(title)". */
const rows = () =>
  tree.root
    .findAll((node) => typeof node.type === "string" && (node.props.testID === "song-row" || node.props.testID === "missing-row"))
    .map((node) => (node.props.testID === "missing-row" ? `(${node.props.title as string})` : (node.props.title as string)));
const songRow = (title: string) => byTestId("song-row").find((node) => node.props.title === title)!;
/** The Sort sheet's pills, the marked one starred. */
const sortPills = (prefix: string) =>
  one(`${prefix}-section`)
    .findAll((node) => typeof node.type === "string" && String(node.type) === "Pressable" && typeof node.props.testID === "string" && node.props.testID.startsWith(`${prefix}-`))
    .map((node) => `${node.props.accessibilityState?.selected ? "*" : ""}${texts(node).join("")}`);
const marked = (prefix: string) => sortPills(prefix).filter((pill) => pill.startsWith("*"));
const openSort = (more: string, action: string) => {
  press(more);
  const sort = fake.actions.find((item) => item.testID === action);
  expect(sort, action).toBeTruthy();
  act(() => sort!.onSelect());
};
const EXTRA_PILLS = [
  "Title",
  "Artist",
  "Album",
  "Release year",
  "Longest first",
  "Release year (oldest first)",
  "Shortest first",
  "BPM (lowest first)",
  "BPM (highest first)",
  "Energy (lowest first)",
  "Energy (highest first)",
];

describe("PARROT-MOBILE-PAGE-SONG-SORT-001 an album's songs sort like the Songs tab on the phone (PAR-LIB-08)", () => {
  it("opens a Sort sheet from the \"…\" with Track order first and marked, then the Songs tab's sorts and extra orders", () => {
    log("start", { case: "album-sheet" });
    mountAlbum();
    expect(rows()).toEqual(["Liftoff", "Apogee", "Perigee", "(Splashdown)"]);
    expect(fake.factsRead.every((read) => !read)).toBe(true);
    expect(byTestId("album-sort-sheet")).toHaveLength(0);
    openSort("album-more", "album-menu-sort");
    log("album sheet", { pills: sortPills("album-sort"), factsRead: fake.factsRead.at(-1) });
    expect(fake.factsRead.at(-1)).toBe(true);
    expect(byTestId("album-sort-sheet").length).toBeGreaterThan(0);
    expect(sortPills("album-sort")).toEqual(["*Track order", ...EXTRA_PILLS]);
    expect(sortPills("album-sort").join(" ")).not.toContain("Mood");
    // The sheet opened alone changes nothing.
    expect(rows()).toEqual(["Liftoff", "Apogee", "Perigee", "(Splashdown)"]);
    log("done", { case: "album-sheet" });
  });

  it("sorts by BPM without the missing songs; Play, Shuffle, the heart and a tap follow it; Track order brings all back", () => {
    log("start", { case: "album-bpm" });
    mountAlbum();
    openSort("album-more", "album-menu-sort");
    press("album-sort-bpm-asc");
    log("BPM lowest first", { rows: rows(), marked: marked("album-sort") });
    expect(rows()).toEqual(["Apogee", "Liftoff", "Perigee"]);
    expect(marked("album-sort")).toEqual(["*BPM (lowest first)"]);
    press("album-sort-bpm-desc");
    expect(rows()).toEqual(["Liftoff", "Apogee", "Perigee"]);
    press("album-sort-f:fd-energy-desc");
    log("Energy highest first", { rows: rows() });
    expect(rows()).toEqual(["Apogee", "Perigee", "Liftoff"]);
    press("album-sort-done");
    expect(byTestId("album-sort-sheet")).toHaveLength(0);

    press("album-play");
    press("album-shuffle");
    press("album-like");
    act(() => void (songRow("Liftoff").props.onPress as () => void)());
    log("calls", { calls: fake.calls });
    expect(fake.calls[0]).toBe("play:t2,t3,t1@0");
    expect(fake.calls[1]).toMatch(/^play:t2,t3,t1@[012]:shuffle$/);
    expect(fake.calls[2]).toBe("like-all:t2,t3,t1");
    expect(fake.calls[3]).toBe("play:t2,t3,t1@2");

    openSort("album-more", "album-menu-sort");
    press("album-sort-own");
    log("track order", { rows: rows(), marked: marked("album-sort") });
    expect(rows()).toEqual(["Liftoff", "Apogee", "Perigee", "(Splashdown)"]);
    expect(marked("album-sort")).toEqual(["*Track order"]);
    log("done", { case: "album-bpm" });
  });

  it("puts the Play next and Add to queue of the \"…\" in the order shown", () => {
    log("start", { case: "album-queue" });
    mountAlbum();
    openSort("album-more", "album-menu-sort");
    press("album-sort-title");
    expect(rows()).toEqual(["Apogee", "Liftoff", "Perigee"]);
    press("album-more");
    for (const id of ["play-next", "add-to-queue"]) fake.actions.find((action) => action.id === id)!.onSelect();
    log("calls", { calls: fake.calls });
    expect(fake.calls).toEqual(["queue-next:t2,t1,t3", "queue-end:t2,t1,t3"]);
    log("done", { case: "album-queue" });
  });
});

describe("PARROT-MOBILE-PAGE-SONG-SORT-001 a playlist's songs sort like the Songs tab on the phone (PAR-LIB-08)", () => {
  it("sorts a playlist by BPM with Playlist order first; a tap plays the order shown and Remove names the song's own place", () => {
    log("start", { case: "playlist-bpm" });
    mountPlaylist("pl-mix", "Mix");
    expect(rows()).toEqual(["Harbour", "Gale", "Atlas", "Bloom"]);
    expect(fake.factsRead.every((read) => !read)).toBe(true);
    openSort("playlist-more", "playlist-menu-sort");
    log("playlist sheet", { pills: sortPills("playlist-sort") });
    expect(sortPills("playlist-sort")).toEqual(["*Playlist order", ...EXTRA_PILLS]);
    press("playlist-sort-bpm-asc");
    log("BPM lowest first", { rows: rows() });
    expect(rows()).toEqual(["Gale", "Harbour", "Atlas", "Bloom"]);
    expect(marked("playlist-sort")).toEqual(["*BPM (lowest first)"]);
    press("playlist-sort-year-asc");
    expect(rows()).toEqual(["Harbour", "Gale", "Atlas", "Bloom"]);
    press("playlist-sort-duration");
    press("playlist-sort-bpm-desc");
    expect(rows()).toEqual(["Atlas", "Harbour", "Gale", "Bloom"]);
    press("playlist-sort-done");

    act(() => void (songRow("Harbour").props.onPress as () => void)());
    act(() => void (songRow("Gale").props.onMore as () => void)());
    log("calls", { calls: fake.calls });
    expect(fake.calls).toEqual(["play:s-3,s-1,s-2,s-4@1", "song:s-2:remove-from:pl-mix@1"]);

    openSort("playlist-more", "playlist-menu-sort");
    press("playlist-sort-own");
    log("playlist order", { rows: rows() });
    expect(rows()).toEqual(["Harbour", "Gale", "Atlas", "Bloom"]);
    expect(marked("playlist-sort")).toEqual(["*Playlist order"]);
    log("done", { case: "playlist-bpm" });
  });

  it("sorts Liked songs from its \"…\", which holds only Sort", () => {
    log("start", { case: "liked" });
    mountPlaylist("liked-songs", "Liked songs");
    press("playlist-more");
    expect(fake.actions.map((action) => action.testID)).toEqual(["playlist-menu-sort"]);
    act(() => fake.actions[0]!.onSelect());
    press("playlist-sort-f:fd-energy-asc");
    log("Energy lowest first", { rows: rows() });
    expect(rows()).toEqual(["Atlas", "Gale", "Harbour", "Bloom"]);
    press("playlist-sort-own");
    expect(rows()).toEqual(["Harbour", "Gale", "Atlas", "Bloom"]);
    log("done", { case: "liked" });
  });
});

describe("PARROT-MOBILE-PAGE-SONG-SORT-001 long pages draw only the rows near the screen (PAR-PERF-01)", () => {
  it("a playlist hands its list the window and one height for every row, placed under the header; the sort still covers every song", () => {
    log("start", { case: "playlist-window" });
    mountPlaylist("pl-mix", "Mix");
    const list = one("page-songs");
    const place = list.props.getItemLayout as (data: unknown, index: number) => { length: number; offset: number; index: number };
    // The test theme: spacing md 8, xs 2; usePageTop() 100 less md for the title row's own padding.
    const height = fixedRowHeight({ picture: 40, padY: 8, fontSizes: [16, 13], fontScale: 1 });
    const state = { window: [list.props.initialNumToRender, list.props.maxToRenderPerBatch, list.props.windowSize], heights: byTestId("song-row").map((row) => row.props.height), height, at: [0, 1, 1000].map((i) => place(null, i)) };
    log("playlist list", state);
    expect([list.props.initialNumToRender, list.props.maxToRenderPerBatch, list.props.windowSize]).toEqual([LONG_LIST_WINDOW.initialNumToRender, LONG_LIST_WINDOW.maxToRenderPerBatch, LONG_LIST_WINDOW.windowSize]);
    expect(state.heights).toEqual([height, height, height, height]);
    expect(state.at).toEqual([
      { length: height + 2, offset: 92, index: 0 },
      { length: height + 2, offset: 92 + height + 2, index: 1 },
      { length: height + 2, offset: 92 + 1000 * (height + 2), index: 1000 },
    ]);
    openSort("playlist-more", "playlist-menu-sort");
    press("playlist-sort-bpm-desc");
    log("sorted", { rows: rows() });
    expect(rows()).toEqual(["Atlas", "Harbour", "Gale", "Bloom"]);
    expect(byTestId("song-row").map((row) => row.props.height)).toEqual([height, height, height, height]);
  });

  it("an album hands its list the window but keeps its rows' own heights: no fixed places", () => {
    log("start", { case: "album-window" });
    mountAlbum();
    const list = one("page-songs");
    const state = { window: [list.props.initialNumToRender, list.props.maxToRenderPerBatch, list.props.windowSize], getItemLayout: typeof list.props.getItemLayout, rows: rows() };
    log("album list", state);
    expect(state.window).toEqual([LONG_LIST_WINDOW.initialNumToRender, LONG_LIST_WINDOW.maxToRenderPerBatch, LONG_LIST_WINDOW.windowSize]);
    expect(state.getItemLayout).toBe("undefined");
  });
});

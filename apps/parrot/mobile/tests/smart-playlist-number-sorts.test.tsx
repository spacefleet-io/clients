/**
 * @test-id PARROT-MOBILE-SMART-PLAYLIST-NUMBER-SORTS-001
 * @level unit
 * @req PAR-LIB-08[parrot]
 * @req PAR-PL-07[parrot]
 * @why Chris (2026-12-01): "it shouldn't be just in that board, if I open an album's details the song list should work
 *   the same". On the phone the only page with a Sort is a playlist that keeps itself up to date, so its Sort sheet gains
 *   the orders the Songs tab's Sort sheet has beyond its named sorts: the other direction of year and length, BPM both
 *   ways and the user's number fields both ways, the one on marked, songs with no value last, and "Recently added"
 *   bringing back its own order. The real PlaylistScreen and the shared sheets are mounted against a mocked React
 *   Native; the playlist's songs are worked out by the real `parrotSmartPlaylistSongs` with the sort the screen asks for.
 * @covers apps/parrot/mobile/src/screens/PlaylistScreen.tsx
 * @covers apps/parrot/mobile/src/screens/LibraryFilterSheet.tsx
 */
import React from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SHELL_EN } from "@space/parrot-core/shell-strings";
import type * as ParrotCore from "@space/parrot-core";

const log = (phase: string, detail: unknown = {}) => console.info(`[PARROT-MOBILE-SMART-PLAYLIST-NUMBER-SORTS-001] phase=${phase}`, JSON.stringify(detail));

const song = (id: string, title: string, year: number | null, bpm: number | null, energy: number | null, addedAt: number) => ({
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
  addedAt,
  bpm,
  bpmSource: bpm === null ? null : "detected",
  fields: (energy === null ? {} : { "fd-energy": energy }) as Record<string, number>,
});
// Newest added first by default: Bloom, Atlas, Gale, Harbour.
const SONGS = [song("s-1", "Harbour", 1998, 128.4, 9, 1), song("s-2", "Gale", 2004, 95, 7, 2), song("s-3", "Atlas", 2012, 140, 4, 3), song("s-4", "Bloom", null, null, 10, 4)];
const DEFS = [
  { id: "fd-energy", name: "Energy", kind: "number", choices: [], position: 0 },
  { id: "fd-mood", name: "Mood", kind: "choice", choices: ["Calm", "Party"], position: 1 },
];
const FILTERS = { genre: "Lindy hop" };
const fake = vi.hoisted(() => ({ actions: [] as Array<{ testID: string; onSelect: () => void }>, asked: [] as unknown[] }));

vi.mock("react-native", async () => {
  const react = await vi.importActual<typeof import("react")>("react");
  const host = (name: string) => (props: Record<string, unknown>) => react.createElement(name, props, props.children as React.ReactNode);
  return {
    ActivityIndicator: host("ActivityIndicator"),
    Alert: { alert: () => undefined },
    Keyboard: { addListener: () => ({ remove: () => undefined }) },
    Platform: { OS: "android", Version: 36 },
    FlatList: (props: { data: unknown[]; renderItem: (info: { item: unknown; index: number }) => React.ReactNode; ListHeaderComponent?: React.ReactNode }) =>
      react.createElement(
        "FlatList",
        { testID: "playlist-songs" },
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
vi.mock("lucide-react-native", () => ({ ArrowUpDown: () => null, Ellipsis: () => null, ListFilter: () => null, Pencil: () => null, Trash2: () => null }));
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
vi.mock("@space/mobile-shell/components", () => ({ MobileIconButton: "MobileIconButton", MobileKeepButton: () => null, useSkyScroll: () => ({}) }));
vi.mock("@space/mobile-shell/render-boundary", () => ({ guardRenderItem: (_: string, render: unknown) => render }));
vi.mock("../src/theme", () => ({ colors: { textMuted: "#888", accent: "#0f0", accentText: "#000", text: "#fff", border: "#333", danger: "danger" }, spacing: { xs: 2, sm: 4, md: 8, lg: 16, xl: 24 } }));
vi.mock("../src/state/session", () => ({ useSession: () => ({ library: { status: "ready", version: 1 }, localChanges: 0 }) }));
vi.mock("../src/state/useQuery", async () => {
  const core = await vi.importActual<typeof ParrotCore>("@space/parrot-core");
  return {
    // The playlist's songs as the phone's library works them out (`listPlaylistSongs`), with the sort the screen asks for;
    // the sheets' read of the library's songs and fields.
    useQuery: (load: () => Promise<unknown>, deps: unknown[]) => {
      const text = String(load);
      if (text.includes("listPlaylistSongs")) {
        const sorted = deps[3] as ParrotCore.ParrotSmartPlaylistSort | null;
        fake.asked.push(sorted);
        const context = { likedSongIds: new Set<string>(), genreIndex: null, songFields: DEFS as ParrotCore.ParrotSongFieldDef[] };
        return { data: core.parrotSmartPlaylistSongs(SONGS, FILTERS, context, sorted), error: null, loading: false, answered: true };
      }
      if (text.includes("listSongFields")) return { data: deps[0] ? { rows: SONGS, defs: DEFS } : null, error: null, loading: false, answered: true };
      return { data: null, error: null, loading: false, answered: true };
    },
  };
});
vi.mock("../src/lib/library", () => ({ listPlaylistSongs: async () => [], listSongFields: async () => ({ defs: [], songs: new Map() }), listSongs: async () => [] }));
vi.mock("../src/lib/genres", () => ({ useGenreIndex: () => null }));
vi.mock("../src/lib/playlists", () => ({ isLikedPlaylist: () => false }));
// The page's "playlist gone" handler (UX-CRASH-02) asks where it is; it stays put here.
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ canGoBack: () => true, goBack: () => undefined }), useIsFocused: () => true }));
vi.mock("../src/state/usePlay", () => ({ usePlay: () => ({ play: async () => undefined, queue: () => undefined, starting: null, error: null }) }));
vi.mock("../src/state/usePlayerState", () => ({ useNowPlaying: () => null }));
vi.mock("../src/state/playlistEditor", () => ({
  usePlaylistEditor: () => ({
    playlists: [{ id: "pl-smart", name: "Lindy hop", trackIds: [], trackCount: 0, filters: FILTERS }],
    toggleKeep: () => undefined,
    openActions: (_title: string, actions: Array<{ testID: string; onSelect: () => void }>) => void (fake.actions = actions),
    save: async () => undefined,
  }),
}));
vi.mock("../src/state/playlistTags", () => ({ PlaylistTagChips: () => null }));
vi.mock("../src/screens/art", () => ({ ParrotArt: () => null }));
vi.mock("../src/screens/kept", () => ({ useKept: () => ({ state: () => "off", entry: () => undefined }), useOfflineReach: () => null, KeptLine: () => null }));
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
  };
});
vi.mock("../src/screens/SongListRow", async () => {
  const react = await vi.importActual<typeof import("react")>("react");
  return {
    SongListRow: ({ title }: { title: string }) => react.createElement("SongRow", { testID: "song-row", title }),
    songKeptMark: () => null,
    songRowLinks: () => ({}),
    songRowNames: () => [],
  };
});

import { PlaylistScreen } from "../src/screens/PlaylistScreen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let tree: ReactTestRenderer;
const mount = () => {
  const props = { route: { params: { playlistId: "pl-smart", name: "Lindy hop" } }, navigation: { goBack: () => undefined, navigate: () => undefined } };
  act(() => {
    tree = create(<PlaylistScreen {...(props as unknown as React.ComponentProps<typeof PlaylistScreen>)} />);
  });
};
afterEach(() => {
  act(() => tree?.unmount());
  fake.actions = [];
  fake.asked = [];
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
const titles = () => byTestId("song-row").map((row) => row.props.title as string);
/** The Sort sheet's pills, the marked one starred. */
const sortPills = () =>
  one("smart-playlist-sort-section")
    .findAll((node) => typeof node.type === "string" && String(node.type) === "Pressable" && typeof node.props.testID === "string" && node.props.testID.startsWith("smart-playlist-sort-"))
    .map((node) => `${node.props.accessibilityState?.selected ? "*" : ""}${texts(node).join("")}`);
const openSort = () => {
  act(() => void (tree.root.findAll((node) => node.props.testID === "playlist-more")[0]!.props.onPress as () => void)());
  const sort = fake.actions.find((action) => action.testID === "playlist-menu-sort");
  expect(sort, "playlist-menu-sort").toBeTruthy();
  act(() => sort!.onSelect());
};

describe("a playlist that keeps itself up to date sorts like the Songs tab on the phone (PAR-LIB-08, PAR-PL-07)", () => {
  it("offers the Songs tab's extra orders: year and length the other way, BPM and the user's number fields both ways", () => {
    mount();
    expect(titles()).toEqual(["Bloom", "Atlas", "Gale", "Harbour"]);
    openSort();
    log("sort sheet", { pills: sortPills() });
    expect(sortPills()).toEqual([
      "*Recently added",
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
    ]);
    expect(sortPills().join(" ")).not.toContain("Mood");
  });

  it("sorts by BPM both ways and by Energy, the song with no BPM last, marks the one on, and Recently added restores its order", () => {
    mount();
    openSort();
    press("smart-playlist-sort-bpm-asc");
    log("BPM lowest first", { titles: titles(), asked: fake.asked.at(-1) });
    expect(fake.asked.at(-1)).toEqual({ sort: "title", order: { field: "bpm", dir: "asc" } });
    expect(titles()).toEqual(["Gale", "Harbour", "Atlas", "Bloom"]);
    expect(sortPills().filter((pill) => pill.startsWith("*"))).toEqual(["*BPM (lowest first)"]);

    press("smart-playlist-sort-bpm-desc");
    log("BPM highest first", { titles: titles() });
    expect(titles()).toEqual(["Atlas", "Harbour", "Gale", "Bloom"]);
    expect(sortPills().filter((pill) => pill.startsWith("*"))).toEqual(["*BPM (highest first)"]);

    press("smart-playlist-sort-f:fd-energy-asc");
    expect(titles()).toEqual(["Atlas", "Gale", "Harbour", "Bloom"]);
    press("smart-playlist-sort-year-asc");
    log("year oldest first", { titles: titles() });
    expect(titles()).toEqual(["Harbour", "Gale", "Atlas", "Bloom"]);

    press("smart-playlist-sort-title");
    expect(sortPills().filter((pill) => pill.startsWith("*"))).toEqual(["*Title"]);
    press("smart-playlist-sort-recent");
    log("recently added", { titles: titles() });
    expect(titles()).toEqual(["Bloom", "Atlas", "Gale", "Harbour"]);
    expect(sortPills().filter((pill) => pill.startsWith("*"))).toEqual(["*Recently added"]);
  });
});

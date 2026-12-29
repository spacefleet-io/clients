/**
 * @test-id PARROT-MOBILE-LONG-LISTS-001
 * @level unit
 * @req PAR-PERF-01[parrot]
 * @why PAR-PERF-01 on the phone: the Library's Songs and Artists lists stay smooth with 100,000 rows. Each list knows
 *   every row's height up front (`getItemLayout`, the height following the phone's text size) and draws only a few
 *   screens around the one showing; and windowing only decides what is drawn: a new sort still orders the WHOLE
 *   library, so the song that ends the old order can come first (Chris: sort and filter apply to the whole library).
 *   The real LibraryScreen is mounted against a mocked React Native whose FlatList draws only its first batch of rows.
 * @covers apps/parrot/mobile/src/screens/LibraryScreen.tsx
 * @covers apps/parrot/mobile/src/screens/listLayout.tsx
 */
import React from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SHELL_EN } from "@space/parrot-core/shell-strings";
import type * as ParrotCore from "@space/parrot-core";
import { fixedRowHeight, LONG_LIST_WINDOW } from "../src/screens/listLayout";

const log = (phase: string, detail: unknown = {}) => console.info(`[PARROT-MOBILE-LONG-LISTS-001] phase=${phase}`, JSON.stringify(detail));

type ListProps = {
  testID?: string;
  data: unknown[];
  getItemLayout?: (data: unknown, index: number) => { length: number; offset: number; index: number };
  initialNumToRender?: number;
  maxToRenderPerBatch?: number;
  windowSize?: number;
  contentContainerStyle?: unknown;
  ItemSeparatorComponent?: unknown;
  ListHeaderComponent?: React.ReactNode;
};
const fake = vi.hoisted(() => ({ songs: [] as unknown[], artists: [] as unknown[], fontScale: 1, list: null as ListProps | null }));

/** The song that ends the title order is the longest: a sort by length must bring it from the far end to the top. */
const SONG_COUNT = 3000;
const songs = () =>
  Array.from({ length: SONG_COUNT }, (_, i) => ({
    id: `s-${i}`,
    albumId: `al-${i % 50}`,
    title: `Song ${String(i).padStart(5, "0")}`,
    artistName: `Artist ${i % 97}`,
    artistId: `ar-${i % 97}`,
    albumTitle: `Album ${i % 50}`,
    durationMs: (60 + i) * 1000,
    year: 1960 + (i % 60),
    genre: null,
    lossless: false,
    hasLyrics: false,
  }));
const artists = () => Array.from({ length: SONG_COUNT }, (_, i) => ({ id: `ar-${i}`, name: `Artist ${String(i).padStart(5, "0")}`, sortName: null, albumCount: 1, trackCount: 3 }));

vi.mock("react-native", async () => {
  const react = await vi.importActual<typeof import("react")>("react");
  const host = (name: string) => (props: Record<string, unknown>) => react.createElement(name, props, props.children as React.ReactNode);
  return {
    ActivityIndicator: host("ActivityIndicator"),
    Alert: { alert: () => undefined },
    Keyboard: { addListener: () => ({ remove: () => undefined }) },
    Platform: { OS: "android", Version: 36 },
    // A windowed list: it keeps its props and draws its header and only its first batch of rows, as RN's does at first.
    FlatList: (props: ListProps & { renderItem: (info: { item: unknown; index: number }) => React.ReactNode; ListEmptyComponent?: React.ReactNode }) => {
      fake.list = props;
      const drawn = props.data.slice(0, props.initialNumToRender ?? props.data.length);
      return react.createElement(
        "FlatList",
        { testID: "library-list" },
        props.ListHeaderComponent ?? null,
        drawn.length ? drawn.map((item, index) => react.createElement(react.Fragment, { key: index }, props.renderItem({ item, index }))) : props.ListEmptyComponent,
      );
    },
    Modal: (props: { visible: boolean; children?: React.ReactNode }) => (props.visible ? react.createElement("Modal", props, props.children) : null),
    Pressable: host("Pressable"),
    ScrollView: host("ScrollView"),
    StyleSheet: { create: <T,>(styles: T) => styles, hairlineWidth: 1, absoluteFill: {}, flatten: (style: unknown) => style },
    Text: host("Text"),
    TextInput: host("TextInput"),
    View: host("View"),
    useWindowDimensions: () => ({ width: 400, height: 800, scale: 3, fontScale: fake.fontScale }),
  };
});
vi.mock("react-native-svg", () => ({ default: "Svg", Defs: "Defs", LinearGradient: "LinearGradient", Rect: "Rect", Stop: "Stop" }));
vi.mock("lucide-react-native", () => ({ ArrowDownUp: () => null, ListFilter: () => null, Plus: () => null }));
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
vi.mock("@space/mobile-shell/components", () => ({ MobileButton: "MobileButton", MobileLibraryLoading: "MobileLibraryLoading", SkyCover: ({ children }: { children: React.ReactNode }) => children, useSkyScroll: () => ({}) }));
vi.mock("@space/mobile-shell/render-boundary", () => ({ guardRenderItem: (_: string, render: unknown) => render }));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate: () => undefined }) }));
vi.mock("../src/theme", () => ({
  colors: { textMuted: "#888", accent: "#0f0", accentText: "#000", text: "#fff", border: "#333", danger: "danger" },
  spacing: { xs: 2, sm: 4, md: 8, lg: 16 },
}));
vi.mock("../src/state/session", () => ({ useSession: () => ({ library: { status: "ready", version: 1 }, reloadLibrary: async () => undefined, localChanges: 0 }) }));
vi.mock("../src/state/useQuery", () => ({
  useQuery: (load: () => Promise<unknown>) => {
    const text = String(load);
    const data = text.includes("listSongs")
      ? { rows: fake.songs, defs: [] }
      : text.includes("listArtists")
        ? fake.artists
        : text.includes("listAlbums")
          ? [{ id: "al-0", title: "Album 0", artistName: "Artist 0", year: 1998, kind: "album", trackCount: 4, addedAt: 1 }]
          : [];
    return { data, error: null, loading: false, answered: true };
  },
}));
vi.mock("../src/lib/library", () => ({
  listAlbums: async () => [],
  listArtists: async () => [],
  listSongs: async () => [],
  listSongFields: async () => ({ defs: [], songs: new Map() }),
  listPlaylists: async () => [],
}));
vi.mock("../src/lib/libraryPrefs", async () => {
  const core = await vi.importActual<typeof ParrotCore>("@space/parrot-core");
  return { readLibraryPrefs: () => core.defaultParrotLibraryPrefs(), loadLibraryPrefs: async () => core.defaultParrotLibraryPrefs(), saveLibraryPrefs: async () => undefined, withoutGoneFieldPicks: core.withKnownParrotSongPrefs };
});
vi.mock("../src/lib/playlists", () => ({ isLikedPlaylist: () => false }));
vi.mock("../src/state/history", async () => {
  const { emptyHistory } = await vi.importActual<typeof ParrotCore>("@space/parrot-core");
  const history = emptyHistory();
  return { useListeningHistory: () => history };
});
vi.mock("../src/state/usePlay", () => ({ usePlay: () => ({ play: async () => undefined, queue: () => undefined, starting: null, error: null }) }));
vi.mock("../src/state/usePlayerState", () => ({ useNowPlaying: () => null }));
vi.mock("../src/state/playlistEditor", () => ({ usePlaylistEditor: () => ({ openSong: () => undefined, saveSmart: () => undefined }) }));
vi.mock("../src/brand", () => ({ PARROT_MASCOT: 9 }));
vi.mock("../src/screens/art", () => ({ ParrotArt: () => null }));
vi.mock("../src/screens/AlbumGrid", () => ({ AlbumGrid: () => null }));
vi.mock("../src/screens/EmptyLibrary", () => ({ EmptyLibrary: () => null }));
vi.mock("../src/screens/kept", () => ({ useKept: () => ({ entry: () => null, holdsSong: () => false, state: () => "off" }), useOfflineReach: () => null }));
vi.mock("../src/screens/SongListRow", async () => {
  const react = await vi.importActual<typeof import("react")>("react");
  return {
    SongListRow: ({ title, height }: { title: string; height?: number }) => react.createElement("SongRow", { testID: "song-row", title, height }),
    songKeptMark: () => null,
    songRowLinks: () => ({}),
    songRowNames: () => [],
  };
});

import { LibraryScreen } from "../src/screens/LibraryScreen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let tree: ReactTestRenderer;
const mount = (view: "songs" | "artists") => {
  fake.songs = songs();
  fake.artists = artists();
  act(() => {
    tree = create(<LibraryScreen active viewRequest={{ view }} />);
  });
};
afterEach(() => {
  act(() => tree?.unmount());
  fake.fontScale = 1;
  fake.list = null;
});

const byTestId = (id: string): ReactTestInstance[] => tree.root.findAll((node) => node.props.testID === id && typeof node.type === "string");
const press = (id: string) => {
  const found = byTestId(id);
  expect(found, id).toHaveLength(1);
  act(() => void (found[0]!.props.onPress as () => void)());
};
const rows = () => byTestId("song-row").map((row) => ({ title: row.props.title as string, height: row.props.height as number | undefined }));
/** What the list was handed: how many rows, its window and where it places rows 0, 1 and 1000. */
const listState = () => {
  const list = fake.list!;
  const first = list.data[0] as { title?: string; name?: string };
  return {
    data: list.data.length,
    first: first.title ?? first.name,
    window: { initialNumToRender: list.initialNumToRender, maxToRenderPerBatch: list.maxToRenderPerBatch, windowSize: list.windowSize },
    layout: list.getItemLayout ? [0, 1, 1000].map((i) => list.getItemLayout!(list.data, i)) : null,
    separator: !!list.ItemSeparatorComponent,
    container: list.contentContainerStyle,
    drawn: rows().length,
  };
};
// The test theme's spacing: xs 2, sm 4, md 8, lg 16. The list is padded lg (16) all round; rows sit xs (2) apart.
const PAD_TOP = 16;
const GAP = 2;
/** Lets a long library's sliced Songs list finish: its slices pause on timers, so real time passes until `ready`. */
const settle = async (ready: () => boolean) => {
  for (let tries = 0; tries < 400 && !ready(); tries++)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  expect(ready()).toBe(true);
};
const songsShown = () => fake.list?.data.length === SONG_COUNT;

describe("the phone's long Library lists (PAR-PERF-01)", () => {
  it("windows Songs: every row the same known height, only the first batch drawn, the whole library in the list", async () => {
    log("mount songs", { count: SONG_COUNT });
    mount("songs");
    await settle(songsShown);
    const state = listState();
    const row = fixedRowHeight({ picture: 40, padY: 8, fontSizes: [16, 13], fontScale: 1 });
    log("songs list", { state, row });
    expect(state.data).toBe(SONG_COUNT);
    expect(state.window).toEqual(LONG_LIST_WINDOW);
    expect(state.drawn).toBe(LONG_LIST_WINDOW.initialNumToRender);
    expect(state.separator).toBe(true);
    expect(JSON.stringify(state.container)).not.toContain('"gap"');
    expect(state.layout).toEqual([
      { length: row + GAP, offset: PAD_TOP, index: 0 },
      { length: row + GAP, offset: PAD_TOP + row + GAP, index: 1 },
      { length: row + GAP, offset: PAD_TOP + 1000 * (row + GAP), index: 1000 },
    ]);
    expect(rows().every((drawn) => drawn.height === row)).toBe(true);
  });

  it("sorts the WHOLE library, not the rows drawn: Longest first brings the last song of the title order to the top", async () => {
    mount("songs");
    await settle(songsShown);
    const before = listState();
    log("title order", { first: before.first, drawn: rows().map((r) => r.title).slice(0, 3), last: (fake.list!.data.at(-1) as { title: string }).title });
    expect(before.first).toBe("Song 00000");
    expect(rows().some((r) => r.title === "Song 02999")).toBe(false);
    press("library-sort-button");
    press("library-sort-duration");
    // Until the new order is ready the whole old list stays, never a part of it (sorted in slices, PAR-PERF-01).
    const meanwhile = listState();
    log("while sorting", { first: meanwhile.first, data: meanwhile.data });
    expect(meanwhile.data).toBe(SONG_COUNT);
    expect(meanwhile.first).toBe("Song 00000");
    await settle(() => listState().first === "Song 02999");
    const after = listState();
    log("longest first", { first: after.first, drawn: rows().map((r) => r.title).slice(0, 3), data: after.data });
    expect(after.data).toBe(SONG_COUNT);
    expect(rows()[0]!.title).toBe("Song 02999");
    expect(rows()[1]!.title).toBe("Song 02998");
  });

  it("sizes rows for the phone's text size: larger text, taller rows, still all the same height", async () => {
    fake.fontScale = 2;
    mount("songs");
    await settle(songsShown);
    const row = fixedRowHeight({ picture: 40, padY: 8, fontSizes: [16, 13], fontScale: 2 });
    const state = listState();
    log("font scale 2", { row, layout: state.layout, heights: [...new Set(rows().map((r) => r.height))] });
    expect(row).toBeGreaterThan(fixedRowHeight({ picture: 40, padY: 8, fontSizes: [16, 13], fontScale: 1 }));
    expect(state.layout?.[1]).toEqual({ length: row + GAP, offset: PAD_TOP + row + GAP, index: 1 });
    expect(rows().every((drawn) => drawn.height === row)).toBe(true);
  });

  it("windows Artists the same way, each row as tall as its picture and two lines", () => {
    mount("artists");
    const state = listState();
    const row = fixedRowHeight({ picture: 52, padY: 4, fontSizes: [16, 13], fontScale: 1 });
    const drawn = byTestId("artist-row");
    // The row's style is Pressable's function of its pressed state.
    const heights = drawn.map((node) => ([(node.props.style as (state: { pressed: boolean }) => unknown)({ pressed: false })].flat(3) as { height?: number }[]).find((style) => typeof style === "object" && style && "height" in style)?.height);
    log("artists list", { state, row, heights: [...new Set(heights)] });
    expect(state.data).toBe(SONG_COUNT);
    expect(state.window).toEqual(LONG_LIST_WINDOW);
    expect(drawn).toHaveLength(LONG_LIST_WINDOW.initialNumToRender);
    // `layout` holds rows 0, 1 and 1000.
    expect(state.layout?.[2]).toEqual({ length: row + GAP, offset: PAD_TOP + 1000 * (row + GAP), index: 1000 });
    expect(new Set(heights)).toEqual(new Set([row]));
  });
});

describe("fixedRowHeight", () => {
  it("is the picture's height plus padding at the usual text size, and grows with the text", () => {
    const song = (fontScale: number) => fixedRowHeight({ picture: 40, padY: 12, fontSizes: [16, 13], fontScale });
    log("row heights", { one: song(1), two: song(2), small: song(0.85) });
    // The song row at the real theme (md 12): 64, today's height.
    expect(song(1)).toBe(64);
    // The artist row (sm 8, a 52 picture): 68, today's height.
    expect(fixedRowHeight({ picture: 52, padY: 8, fontSizes: [16, 13], fontScale: 1 })).toBe(68);
    expect(song(2)).toBe(24 + Math.ceil(29 * 1.2 * 2));
    // A smaller text size never shrinks the row below today's.
    expect(song(0.85)).toBe(64);
  });
});

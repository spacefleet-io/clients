/**
 * @test-id PARROT-MOBILE-LIBRARY-PREFS-REMEMBERED-001
 * @level unit
 * @req PAR-LIB-06[parrot]
 * @why Chris (2026-12-01): the phone remembers its Library Sort and Filter after the app is closed, like the computer:
 *   each tab's sort, its filters and ranges (BPM, the user's number fields) and the extra sorts, kept on the phone
 *   (never synced) under the computer's key and shape; a pick on a field the user has since deleted is dropped and the
 *   rest kept; the Library waits for the stored picks before it shows a song, so none flashes unsorted. The real
 *   LibraryScreen and its prefs module run against a mocked React Native and an in-memory app storage; each "launch"
 *   loads every module afresh, as a new app start does.
 * @covers apps/parrot/mobile/src/lib/libraryPrefs.ts
 * @covers apps/parrot/mobile/src/screens/LibraryScreen.tsx
 */
import type React from "react";
import type * as TestRenderer from "react-test-renderer";
import type { ReactTestInstance, ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SHELL_EN } from "@space/parrot-core/shell-strings";
import type * as ParrotCore from "@space/parrot-core";

const log = (phase: string, detail: unknown = {}) => console.info(`[PARROT-MOBILE-LIBRARY-PREFS-REMEMBERED-001] phase=${phase}`, JSON.stringify(detail));
const KEY = "parrot.libraryPrefs";

const song = (id: string, title: string, year: number | null, seconds: number, bpm: number | null, energy: number | null) => ({
  id,
  albumId: `al-${id}`,
  title,
  artistName: "Juniper Skies",
  artistId: "ar-j",
  albumTitle: "Anchor",
  durationMs: seconds * 1000,
  year,
  genre: null,
  lossless: false,
  hasLyrics: false,
  bpm,
  bpmSource: bpm === null ? null : "detected",
  fields: energy === null ? {} : { "fd-energy": energy },
});
const SONGS = [song("s-1", "Harbour", 1998, 245, 128.4, 9), song("s-2", "Gale", 2004, 181, 95, 7), song("s-3", "Atlas", 2012, 312, 140, 4), song("s-4", "Bloom", null, 128, null, 10)];
const ENERGY_DEF = { id: "fd-energy", name: "Energy", kind: "number", choices: [], position: 0 };

/** The app's storage, kept across launches; `hold` keeps the next reads waiting, `fail` makes them throw. */
const disk = vi.hoisted(() => ({
  items: new Map<string, string>(),
  hold: null as Promise<void> | null,
  fail: false,
  reads: 0,
}));
const fake = vi.hoisted(() => ({ songs: [] as unknown[], defs: [] as unknown[] }));

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: async (key: string) => {
      disk.reads += 1;
      if (disk.hold) await disk.hold;
      if (disk.fail) throw new Error("storage unreadable");
      return disk.items.get(key) ?? null;
    },
    setItem: async (key: string, value: string) => void disk.items.set(key, value),
  },
}));
vi.mock("@space/mobile-shell/logger", () => ({ scopeLogger: () => ({ info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined }) }));
vi.mock("react-native", async () => {
  const react = await vi.importActual<typeof import("react")>("react");
  const host = (name: string) => (props: Record<string, unknown>) => react.createElement(name, props, props.children as React.ReactNode);
  return {
    ActivityIndicator: host("ActivityIndicator"),
    Alert: { alert: () => undefined },
    Keyboard: { addListener: () => ({ remove: () => undefined }) },
    Platform: { OS: "android", Version: 36 },
    FlatList: (props: { data: unknown[]; renderItem: (info: { item: unknown; index: number }) => React.ReactNode; ListEmptyComponent?: React.ReactNode }) =>
      react.createElement("FlatList", { testID: "library-songs" }, props.data.length ? props.data.map((item, index) => react.createElement(react.Fragment, { key: index }, props.renderItem({ item, index }))) : props.ListEmptyComponent),
    Modal: (props: { visible: boolean; children?: React.ReactNode }) => (props.visible ? react.createElement("Modal", props, props.children) : null),
    Pressable: host("Pressable"),
    ScrollView: host("ScrollView"),
    StyleSheet: { create: <T,>(styles: T) => styles, hairlineWidth: 1, absoluteFill: {}, flatten: (style: unknown) => style },
    Text: host("Text"),
    TextInput: host("TextInput"),
    View: host("View"),
    useWindowDimensions: () => ({ width: 400, height: 800, scale: 3, fontScale: 1 }),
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
vi.mock("@space/mobile-shell/components", () => ({
  MobileButton: "MobileButton",
  MobileLibraryLoading: "MobileLibraryLoading",
  SkyCover: ({ children }: { children: React.ReactNode }) => children,
  useSkyScroll: () => ({}),
}));
vi.mock("@space/mobile-shell/render-boundary", () => ({ guardRenderItem: (_: string, render: unknown) => render }));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate: () => undefined }) }));
vi.mock("../src/theme", () => ({ colors: { textMuted: "#888", accent: "#0f0", accentText: "#000", text: "#fff", border: "#333", danger: "danger" }, spacing: { xs: 2, sm: 4, md: 8, lg: 16 } }));
vi.mock("../src/state/session", () => ({ useSession: () => ({ library: { status: "ready", version: 1 }, reloadLibrary: async () => undefined, localChanges: 0 }) }));
vi.mock("../src/state/useQuery", () => ({
  useQuery: (load: () => Promise<unknown>) => {
    const text = String(load);
    const data = text.includes("listSongs") ? { rows: fake.songs, defs: fake.defs } : text.includes("listPlaylists") ? [] : text.includes("listAlbums") ? [{ id: "al-s-1", title: "Anchor", artistName: "Juniper Skies", year: 1998, kind: "album", trackCount: 4, addedAt: 1 }] : [];
    return { data, error: null, loading: false, answered: true };
  },
}));
vi.mock("../src/lib/library", () => ({ listAlbums: async () => [], listArtists: async () => [], listSongs: async () => [], listSongFields: async () => ({ defs: [], songs: new Map() }), listPlaylists: async () => [] }));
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
    SongListRow: ({ title }: { title: string }) => react.createElement("SongRow", { testID: "song-row", title }),
    songKeptMark: () => null,
    songRowLinks: () => ({}),
    songRowNames: () => [],
  };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Renderer = typeof TestRenderer;
let tree: ReactTestRenderer | null = null;
let renderer: Renderer;

/**
 * A fresh app start: every module (the prefs module's memory of the last read included, React and the renderer with
 * it) loads anew, so only what the app storage holds carries over; then the Library opens and the stored read settles.
 */
const launch = async (viewRequest: { view: "songs" | "albums"; albumSort?: ParrotCore.ParrotAlbumSort } = { view: "songs" }, settle = true) => {
  if (tree) renderer.act(() => tree!.unmount());
  vi.resetModules();
  renderer = await import("react-test-renderer");
  const react = await import("react");
  const { LibraryScreen } = await import("../src/screens/LibraryScreen");
  renderer.act(() => {
    tree = renderer.create(react.createElement(LibraryScreen, { active: true, viewRequest }));
  });
  if (settle) await renderer.act(async () => undefined);
};

beforeEach(() => {
  disk.items.clear();
  disk.hold = null;
  disk.fail = false;
  disk.reads = 0;
  fake.songs = SONGS;
  fake.defs = [ENERGY_DEF];
});
afterEach(() => {
  if (tree) renderer.act(() => tree!.unmount());
  tree = null;
});

const byTestId = (id: string): ReactTestInstance[] => tree!.root.findAll((node) => node.props.testID === id && typeof node.type === "string");
const byType = (type: string): ReactTestInstance[] => tree!.root.findAll((node) => node.type === type);
const one = (id: string) => {
  const found = byTestId(id);
  expect(found, id).toHaveLength(1);
  return found[0]!;
};
const press = (id: string) => renderer.act(() => void (one(id).props.onPress as () => void)());
const type = (id: string, text: string) => renderer.act(() => void (one(id).props.onChangeText as (text: string) => void)(text));
const texts = (node: ReactTestInstance): string[] =>
  node.findAll((child) => String(child.type) === "Text").flatMap((child) => child.children.filter((c): c is string => typeof c === "string"));
const titles = () => byTestId("song-row").map((row) => row.props.title as string);
const marked = () =>
  one("library-sort-section")
    .findAll((node) => String(node.type) === "Pressable" && typeof node.props.testID === "string" && node.props.testID.startsWith("library-sort-") && node.props.accessibilityState?.selected)
    .map((node) => texts(node).join(""));
const stored = () => JSON.parse(disk.items.get(KEY) ?? "null") as ParrotCore.ParrotLibraryPrefs | null;
/** Lets the pending storage writes land. */
const flush = () => renderer.act(async () => undefined);

describe("the phone remembers its Library Sort and Filter across a relaunch (PAR-LIB-06)", () => {
  // @req PAR-LIB-06[parrot]
  it("keeps a BPM sort and a BPM range through a relaunch, under the computer's key and shape", async () => {
    await launch();
    expect(titles()).toEqual(["Atlas", "Bloom", "Gale", "Harbour"]);
    press("library-sort-button");
    press("library-sort-bpm-desc");
    press("library-sort-done");
    press("library-filter-button");
    type("library-range-bpm-min", "120");
    type("library-range-bpm-max", "140");
    press("library-filter-apply");
    await flush();
    log("picked", { titles: titles(), stored: stored() });
    expect(titles()).toEqual(["Atlas", "Harbour"]);
    expect(stored()?.songs.order).toEqual({ field: "bpm", dir: "desc" });
    expect(stored()?.songs.filters.ranges).toEqual({ bpm: { min: 120, max: 140 } });

    await launch();
    log("relaunched", { titles: titles(), reads: disk.reads });
    expect(disk.reads).toBe(2);
    expect(titles()).toEqual(["Atlas", "Harbour"]);
    press("library-sort-button");
    expect(marked()).toEqual(["BPM (highest first)"]);
    press("library-sort-done");
    press("library-filter-button");
    expect([one("library-range-bpm-min").props.value, one("library-range-bpm-max").props.value]).toEqual(["120", "140"]);
  });

  // @req PAR-LIB-06[parrot]
  it("shows the loading screen, not an unsorted list, until the stored picks are read", async () => {
    disk.items.set(KEY, JSON.stringify({ songs: { sort: "title", order: { field: "bpm", dir: "asc" }, filters: {} } }));
    const gate = Promise.withResolvers<void>();
    disk.hold = gate.promise;
    await launch({ view: "songs" }, false);
    log("while reading", { loading: byType("MobileLibraryLoading").length, rows: titles() });
    expect(byType("MobileLibraryLoading")).toHaveLength(1);
    expect(titles()).toEqual([]);
    gate.resolve();
    await flush();
    log("read", { rows: titles() });
    expect(byType("MobileLibraryLoading")).toHaveLength(0);
    expect(titles()).toEqual(["Gale", "Harbour", "Atlas", "Bloom"]);
  });

  // @req PAR-LIB-06[parrot]
  it("drops a remembered sort and range on a field deleted since, keeping the BPM range", async () => {
    disk.items.set(
      KEY,
      JSON.stringify({ songs: { sort: "title", order: { field: "f:fd-energy", dir: "desc" }, filters: { ranges: { bpm: { min: 90 }, "f:fd-energy": { min: 9 } } } } })
    );
    fake.defs = [];
    await launch();
    await flush();
    log("energy deleted", { titles: titles(), stored: stored()?.songs });
    expect(stored()?.songs.order).toBeUndefined();
    expect(stored()?.songs.filters.ranges).toEqual({ bpm: { min: 90 } });
    expect(titles()).toEqual(["Atlas", "Gale", "Harbour"]);
  });

  // @req PAR-LIB-06[parrot]
  it("keeps a pick on the user's field while the library is still opening (its fields not read yet)", async () => {
    const picks = { albums: { sort: "added", filters: {} }, artists: { sort: "name", filters: {} }, songs: { sort: "title", order: { field: "f:fd-energy", dir: "desc" }, filters: { ranges: { "f:fd-energy": { min: 9 } } } } };
    disk.items.set(KEY, JSON.stringify(picks));
    fake.songs = [];
    fake.defs = [];
    await launch();
    await flush();
    log("library opening", { stored: stored() });
    expect(stored()?.songs.order).toEqual({ field: "f:fd-energy", dir: "desc" });
    expect(stored()?.songs.filters.ranges).toEqual({ "f:fd-energy": { min: 9 } });
  });

  // @req PAR-LIB-06[parrot]
  it("a See all's album order wins over the remembered one, and is remembered in turn", async () => {
    disk.items.set(KEY, JSON.stringify({ albums: { sort: "year", filters: {} } }));
    await launch({ view: "albums", albumSort: "title" });
    await flush();
    log("see all", { stored: stored()?.albums });
    expect(stored()?.albums.sort).toBe("title");
    await launch({ view: "albums" });
    press("library-sort-button");
    expect(marked()).toEqual([SHELL_EN["library.sortTitle"]]);
  });

  // @req PAR-LIB-06[parrot]
  it("opens on the default picks when the storage cannot be read", async () => {
    disk.items.set(KEY, JSON.stringify({ songs: { sort: "title", order: { field: "bpm", dir: "desc" }, filters: {} } }));
    disk.fail = true;
    await launch();
    log("unreadable", { titles: titles() });
    expect(byType("MobileLibraryLoading")).toHaveLength(0);
    expect(titles()).toEqual(["Atlas", "Bloom", "Gale", "Harbour"]);
  });
});

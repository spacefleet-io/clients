/**
 * @test-id PARROT-MOBILE-ARTIST-SONG-SORT-001
 * @level unit
 * @req PAR-LIB-08[parrot]
 * @req PAR-LIB-10[parrot]
 * @why Chris (2026-12-01, chat): "Go with design A". On the phone the artist screen keeps its Albums and Songs tabs, and
 *   its Songs tab gets what the album and playlist screens got: above the list, the song count on the left and a Sort
 *   button on the right naming the order shown, which opens the same Sort sheet. The artist's own order comes first,
 *   "Album order" (oldest album first, then disc and track), the default and the way back; then the Songs tab's sorts
 *   and its extra orders. A tapped song plays the order shown; the header's Play still plays the whole artist in album
 *   order. The sort is not remembered: the screen opens in album order each time. The real screen and the shared sheet
 *   are mounted against a mocked React Native, with the library reads faked.
 * @covers apps/parrot/mobile/src/screens/ArtistScreen.tsx
 * @covers apps/parrot/mobile/src/screens/artist/ArtistSongs.tsx
 * @covers apps/parrot/mobile/src/screens/SongSortSheet.tsx
 */
import React from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SHELL_EN } from "@space/parrot-core/shell-strings";
import PARROT_EN from "../src/i18n/en.json";

const log = (phase: string, detail: unknown = {}) => console.info(`[PARROT-MOBILE-ARTIST-SONG-SORT-001] phase=${phase}`, JSON.stringify(detail));

// Two albums, oldest first as `listArtistAlbums` reads them: "Anchor" (2001) then "Bloom" (2010).
const ALBUMS = [
  { id: "al-a", title: "Anchor", artistName: "Nova", year: 2001, kind: "album", trackCount: 2, coverObjectKey: null, coverThumbObjectKey: null },
  { id: "al-b", title: "Bloom", artistName: "Nova", year: 2010, kind: "album", trackCount: 2, coverObjectKey: null, coverThumbObjectKey: null },
];
const song = (id: string, albumId: string, albumTitle: string, number: number, title: string, year: number) => ({
  id,
  albumId,
  albumTitle,
  title,
  artistId: "ar-n",
  artistName: "Nova",
  disc: 1,
  number,
  durationMs: 200_000,
  year,
});
// Read in no particular order; the screen puts them in album order: Liftoff, Apogee, Comet, Aurora.
const SONGS = [
  song("b2", "al-b", "Bloom", 2, "Aurora", 2010),
  song("a1", "al-a", "Anchor", 1, "Liftoff", 2001),
  song("b1", "al-b", "Bloom", 1, "Comet", 2010),
  song("a2", "al-a", "Anchor", 2, "Apogee", 2001),
];
const BPM: Record<string, number | null> = { a1: 128, a2: 95, b1: null, b2: 110 };
const ENERGY: Record<string, number> = { a1: 3, a2: 8, b1: 5, b2: 1 };
const FACTS = SONGS.map((row) => ({ ...row, genre: null, bpm: BPM[row.id], bpmSource: BPM[row.id] === null ? null : "detected", fields: { "fd-energy": ENERGY[row.id] } }));
const DEFS = [{ id: "fd-energy", name: "Energy", kind: "number", choices: [], position: 0 }];

const fake = vi.hoisted(() => ({ played: [] as string[], factsRead: [] as boolean[] }));

vi.mock("react-native", async () => {
  const react = await vi.importActual<typeof import("react")>("react");
  const host = (name: string) => (props: Record<string, unknown>) => react.createElement(name, props, props.children as React.ReactNode);
  return {
    ActivityIndicator: host("ActivityIndicator"),
    Keyboard: { addListener: () => ({ remove: () => undefined }) },
    Linking: { openURL: async () => undefined },
    Modal: (props: { visible: boolean; children?: React.ReactNode }) => (props.visible ? react.createElement("Modal", props, props.children) : null),
    Platform: { OS: "android", Version: 36 },
    Pressable: host("Pressable"),
    ScrollView: host("ScrollView"),
    // The page is one FlatList (PAR-PERF-01): its header, then every row it is given.
    FlatList: (props: { data: unknown[]; renderItem: (info: { item: unknown; index: number }) => React.ReactNode; ListHeaderComponent?: React.ReactNode; testID?: string }) =>
      react.createElement(
        "FlatList",
        { testID: props.testID },
        props.ListHeaderComponent,
        props.data.map((item, index) => react.createElement(react.Fragment, { key: index }, props.renderItem({ item, index })))
      ),
    StyleSheet: { create: <T,>(styles: T) => styles, hairlineWidth: 1, absoluteFill: {}, flatten: (style: unknown) => style },
    Text: host("Text"),
    TextInput: host("TextInput"),
    View: host("View"),
    useWindowDimensions: () => ({ width: 400, height: 800, fontScale: 1 }),
  };
});
vi.mock("react-native-svg", () => ({ default: "Svg", Defs: "Defs", LinearGradient: "LinearGradient", Rect: "Rect", Stop: "Stop" }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock("lucide-react-native", () => {
  const icon = () => null;
  return Object.fromEntries(
    ["ArrowDownToLine", "ArrowLeft", "ArrowUpDown", "Check", "ChevronLeft", "CircleCheck", "Ellipsis", "ListEnd", "ListPlus", "ListStart", "Pencil", "Play", "Shuffle", "Trash2", "X"].map((name) => [name, icon])
  );
});
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate: () => undefined, goBack: () => undefined }), useIsFocused: () => true }));
vi.mock("@space/mobile-shell/i18n", () => ({
  useTranslation: () => ({
    i18n: { language: "en" },
    t: (key: string, values: Record<string, unknown> = {}) => {
      const parrot = (path: string): string | undefined => {
        const at = (name: string) => name.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], PARROT_EN);
        const plural = typeof values.count === "number" ? at(`${path}_${values.count === 1 ? "one" : "other"}`) : undefined;
        return (plural ?? at(path)) as string | undefined;
      };
      const text = key.startsWith("shell.") ? ((SHELL_EN as Record<string, string>)[key.slice("shell.".length)] ?? key) : key.startsWith("parrot.") ? (parrot(key) ?? key) : key;
      return text.replace(/\{\{?(\w+)\}?\}/g, (_, name: string) => String(values[name] ?? `{${name}}`));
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
  const host = (name: string) => (props: Record<string, unknown>) => react.createElement(name, props, props.children as React.ReactNode);
  return {
    MobileIconButton: host("MobileIconButton"),
    MobileRailScroll: host("MobileRailScroll"),
    MobileSkeletonPulse: host("Shimmer"),
    MOBILE_ICON_BUTTON_SIZE: 48,
    useSkyScroll: () => ({}),
  };
});
vi.mock("@space/mobile-shell/render-boundary", () => ({ guardRenderItem: (_: string, render: unknown) => render }));
vi.mock("../src/state/session", () => ({ useSession: () => ({ library: { status: "ready", version: 1 }, localChanges: 0 }) }));
vi.mock("../src/state/useQuery", () => ({
  // Each read answers by name; the library's songs with their fields only once the Sort sheet asks for them.
  useQuery: (load: () => Promise<unknown>, deps: unknown[]) => {
    const text = String(load);
    const answer = (data: unknown) => ({ data, error: null, loading: false, answered: true });
    if (text.includes("listSongFields")) {
      fake.factsRead.push(deps[0] === true);
      return answer(deps[0] ? { songs: new Map(FACTS.map((row) => [row.id, row])), defs: DEFS } : null);
    }
    if (text.includes("listArtistAlbums")) return answer(ALBUMS);
    if (text.includes("readArtistPicture") || text.includes("readArtistName")) return answer(null);
    if (text.includes("listSongs")) return answer(SONGS);
    return answer(null);
  },
}));
vi.mock("../src/lib/library", () => ({
  listArtistAlbums: async () => [],
  listSongFields: async () => ({ defs: [], songs: new Map() }),
  listSongs: async () => [],
  readArtistName: async () => null,
  readArtistPicture: async () => null,
}));
vi.mock("../src/lib/picturesWaiting", () => ({ artistPicturesWaiting: { has: () => false, onChange: () => () => undefined } }));
vi.mock("../src/state/usePlay", () => ({
  usePlay: () => ({
    play: async (list: Array<{ id: string }>, index: number) => void fake.played.push(`${list.map((row) => row.id).join(",")}@${index}`),
    queue: async () => undefined,
    starting: null,
    error: null,
  }),
}));
vi.mock("../src/state/usePlayerState", () => ({ useNowPlaying: () => null }));
vi.mock("../src/state/manage", () => ({ useManage: () => ({ editArtist: () => undefined, remove: () => undefined }) }));
vi.mock("../src/state/playlistEditor", () => ({
  usePlaylistEditor: () => ({ toggleKeep: () => undefined, openActions: () => undefined, openSong: () => undefined, addToPlaylist: () => undefined }),
}));
vi.mock("../src/screens/kept", () => ({ useKept: () => ({ entry: () => undefined, state: () => "off" }), useOfflineReach: () => null }));
vi.mock("../src/screens/sky", async () => {
  const react = await vi.importActual<typeof import("react")>("react");
  return { ParrotSky: ({ children }: { children?: React.ReactNode }) => react.createElement("Sky", {}, children) };
});
vi.mock("../src/screens/art", () => ({ ParrotArt: () => null }));
vi.mock("../src/screens/ui", () => ({ ErrorText: () => null }));
vi.mock("../src/screens/pageBack", () => ({ PageBackButton: () => null, PAGE_BACK_ROW: 60, usePageTop: () => 60, usePageBottom: () => 0 }));
vi.mock("../src/screens/SongListRow", async () => {
  const react = await vi.importActual<typeof import("react")>("react");
  return {
    SongListRow: (props: { title: string; onPress?: () => void }) => react.createElement("SongRow", { testID: "song-row", ...props }),
    songKeptMark: () => null,
    songRowLinks: () => ({}),
  };
});

import { ArtistScreen } from "../src/screens/ArtistScreen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let tree: ReactTestRenderer;
const mount = () => {
  const props = { route: { params: { artistId: "ar-n", name: "Nova" } }, navigation: { goBack: () => undefined, navigate: () => undefined } };
  act(() => {
    tree = create(<ArtistScreen {...(props as unknown as React.ComponentProps<typeof ArtistScreen>)} />);
  });
};
afterEach(() => {
  act(() => tree?.unmount());
  fake.played = [];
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
const rows = () => byTestId("song-row").map((node) => node.props.title as string);
const songRow = (title: string) => byTestId("song-row").find((node) => node.props.title === title)!;
/** The Sort sheet's pills, the marked one starred. */
const sortPills = () =>
  one("artist-sort-section")
    .findAll((node) => String(node.type) === "Pressable" && typeof node.props.testID === "string" && node.props.testID.startsWith("artist-sort-"))
    .map((node) => `${node.props.accessibilityState?.selected ? "*" : ""}${texts(node).join("")}`);
const marked = () => sortPills().filter((pill) => pill.startsWith("*"));
const sortButton = () => texts(one("artist-sort-button")).join("");
const openSongs = () => {
  mount();
  press("artist-tab-songs");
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

describe("PARROT-MOBILE-ARTIST-SONG-SORT-001 the phone artist Songs tab sorts like the album and playlist screens (PAR-LIB-10)", () => {
  it("shows the count on the left and a Sort button naming Album order, over the songs in album order", () => {
    log("start", { case: "songs-tab" });
    mount();
    expect(byTestId("artist-sort-button")).toHaveLength(0);
    press("artist-tab-songs");
    log("songs tab", { count: texts(one("artist-songs-count")), button: sortButton(), rows: rows() });
    expect(texts(one("artist-songs-count"))).toEqual(["4 songs"]);
    expect(sortButton()).toBe("Album order");
    expect(one("artist-sort-button").props.accessibilityRole).toBe("button");
    expect(rows()).toEqual(["Liftoff", "Apogee", "Comet", "Aurora"]);
    expect(fake.factsRead.every((read) => !read)).toBe(true);
    expect(byTestId("artist-sort-sheet")).toHaveLength(0);
    log("done", { case: "songs-tab" });
  });

  it("opens the same Sort sheet, Album order first and marked, then the Songs tab's sorts and extra orders", () => {
    log("start", { case: "sheet" });
    openSongs();
    press("artist-sort-button");
    log("sheet", { pills: sortPills(), factsRead: fake.factsRead.at(-1) });
    expect(fake.factsRead.at(-1)).toBe(true);
    expect(byTestId("artist-sort-sheet").length).toBeGreaterThan(0);
    expect(sortPills()).toEqual(["*Album order", ...EXTRA_PILLS]);
    expect(rows()).toEqual(["Liftoff", "Apogee", "Comet", "Aurora"]);
    log("done", { case: "sheet" });
  });

  it("sorts by Title and by BPM; the button names the sort; a tap plays the order shown; Album order brings it back", () => {
    log("start", { case: "sorts" });
    openSongs();
    press("artist-sort-button");
    press("artist-sort-title");
    log("title", { rows: rows(), marked: marked(), button: sortButton() });
    expect(rows()).toEqual(["Apogee", "Aurora", "Comet", "Liftoff"]);
    expect(marked()).toEqual(["*Title"]);
    expect(sortButton()).toBe("Title");
    press("artist-sort-bpm-asc");
    log("bpm", { rows: rows(), button: sortButton() });
    expect(rows()).toEqual(["Apogee", "Aurora", "Liftoff", "Comet"]);
    expect(sortButton()).toBe("BPM (lowest first)");
    press("artist-sort-f:fd-energy-desc");
    expect(rows()).toEqual(["Apogee", "Comet", "Liftoff", "Aurora"]);
    expect(sortButton()).toBe("Energy (highest first)");
    press("artist-sort-done");
    expect(byTestId("artist-sort-sheet")).toHaveLength(0);

    act(() => void (songRow("Liftoff").props.onPress as () => void)());
    log("tap", { played: fake.played });
    expect(fake.played).toEqual(["a2,b1,a1,b2@2"]);

    press("artist-sort-button");
    press("artist-sort-own");
    press("artist-sort-done");
    log("album order", { rows: rows(), button: sortButton() });
    expect(rows()).toEqual(["Liftoff", "Apogee", "Comet", "Aurora"]);
    expect(sortButton()).toBe("Album order");
    log("done", { case: "sorts" });
  });

  it("keeps the sort while switching tabs; the header's Play still plays the whole artist in album order", () => {
    log("start", { case: "tabs-and-play" });
    openSongs();
    press("artist-sort-button");
    press("artist-sort-title");
    press("artist-sort-done");
    press("artist-tab-albums");
    expect(byTestId("artist-sort-button")).toHaveLength(0);
    press("artist-tab-songs");
    log("back on songs", { rows: rows(), button: sortButton() });
    expect(rows()).toEqual(["Apogee", "Aurora", "Comet", "Liftoff"]);
    expect(sortButton()).toBe("Title");
    press("artist-play");
    log("play", { played: fake.played });
    expect(fake.played).toEqual(["a1,a2,b1,b2@0"]);
    log("done", { case: "tabs-and-play" });
  });

  it("opens in album order on the next visit: the sort is not remembered", () => {
    log("start", { case: "next-visit" });
    openSongs();
    press("artist-sort-button");
    press("artist-sort-title");
    act(() => tree.unmount());
    openSongs();
    log("next visit", { rows: rows(), button: sortButton() });
    expect(rows()).toEqual(["Liftoff", "Apogee", "Comet", "Aurora"]);
    expect(sortButton()).toBe("Album order");
    log("done", { case: "next-visit" });
  });
});

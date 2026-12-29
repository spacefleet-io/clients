/**
 * @test-id PARROT-MOBILE-SONG-SORTS-RANGES-001
 * @level unit
 * @req PAR-LIB-08[parrot]
 * @why Chris (2026-11-30): the phone has no columns to click, so its Songs Sort sheet gains the number orders the
 *   desktop's column clicks reach and the Sort panel has no name for (today "Release year (oldest first)" and "Shortest
 *   first"), marked when on and replaced by a named sort; its Filter sheet gains a from–to range for every number field
 *   (year and length today), its ends hinted with the library's lowest and highest, a box holding something that is
 *   not a value marked and Apply held back; and the Filter sheet as it opens hides no song. The real LibraryScreen and
 *   the shared sheets are mounted against a mocked React Native; the song rows are stand-ins carrying each title.
 * @covers apps/parrot/mobile/src/screens/LibraryScreen.tsx
 * @covers packages/mobile-shell/src/components/mobile-library-row.tsx
 */
import React from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SHELL_EN } from "@space/parrot-core/shell-strings";
import type * as ParrotCore from "@space/parrot-core";

const log = (phase: string, detail: unknown = {}) => console.info(`[PARROT-MOBILE-SONG-SORTS-RANGES-001] phase=${phase}`, JSON.stringify(detail));

const song = (id: string, title: string, year: number | null, seconds: number) => ({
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
});
const fake = vi.hoisted(() => ({ songs: [] as unknown[], defs: [] as unknown[], smart: [] as Array<{ filters: unknown; name: string }> }));
const PLAIN_SONGS = [song("s-1", "Harbour", 1998, 245), song("s-2", "Gale", 2004, 181), song("s-3", "Atlas", 2012, 312), song("s-4", "Bloom", null, 128)];
fake.songs = PLAIN_SONGS;

vi.mock("react-native", async () => {
  const react = await vi.importActual<typeof import("react")>("react");
  const host = (name: string) => (props: Record<string, unknown>) => react.createElement(name, props, props.children as React.ReactNode);
  return {
    ActivityIndicator: host("ActivityIndicator"),
    Alert: { alert: () => undefined },
    Keyboard: { addListener: () => ({ remove: () => undefined }) },
    Platform: { OS: "android", Version: 36 },
    // The list draws every row (no windowing here).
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
// Each mount opens on the default picks (what the phone keeps across a relaunch: library-prefs-remembered.test.tsx).
vi.mock("../src/lib/libraryPrefs", async () => {
  const core = await vi.importActual<typeof ParrotCore>("@space/parrot-core");
  return {
    readLibraryPrefs: () => core.defaultParrotLibraryPrefs(),
    loadLibraryPrefs: async () => core.defaultParrotLibraryPrefs(),
    saveLibraryPrefs: async () => undefined,
    withoutGoneFieldPicks: core.withKnownParrotSongPrefs,
  };
});
vi.mock("../src/lib/playlists", () => ({ isLikedPlaylist: () => false }));
vi.mock("../src/state/history", async () => {
  const { emptyHistory } = await vi.importActual<typeof ParrotCore>("@space/parrot-core");
  const history = emptyHistory();
  return { useListeningHistory: () => history };
});
vi.mock("../src/state/usePlay", () => ({ usePlay: () => ({ play: async () => undefined, queue: () => undefined, starting: null, error: null }) }));
vi.mock("../src/state/usePlayerState", () => ({ useNowPlaying: () => null }));
vi.mock("../src/state/playlistEditor", () => ({
  usePlaylistEditor: () => ({ openSong: () => undefined, saveSmart: (filters: unknown, name: string) => void fake.smart.push({ filters, name }) }),
}));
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

import { LibraryScreen } from "../src/screens/LibraryScreen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let tree: ReactTestRenderer;
const mount = () => {
  act(() => {
    tree = create(<LibraryScreen active viewRequest={{ view: "songs" }} />);
  });
};
afterEach(() => {
  act(() => tree?.unmount());
  fake.songs = PLAIN_SONGS;
  fake.defs = [];
  fake.smart = [];
});

const byTestId = (id: string): ReactTestInstance[] => tree.root.findAll((node) => node.props.testID === id && typeof node.type === "string");
const one = (id: string) => {
  const found = byTestId(id);
  expect(found, id).toHaveLength(1);
  return found[0]!;
};
const press = (id: string) => act(() => void (one(id).props.onPress as () => void)());
const type = (id: string, text: string) => act(() => void (one(id).props.onChangeText as (text: string) => void)(text));
const texts = (node: ReactTestInstance): string[] =>
  node.findAll((child) => String(child.type) === "Text").flatMap((child) => child.children.filter((c): c is string => typeof c === "string"));
const titles = () => byTestId("song-row").map((row) => row.props.title as string);
/** The Sort sheet's pills, the marked one starred. */
const sortPills = () =>
  one("library-sort-section")
    .findAll((node) => typeof node.type === "string" && String(node.type) === "Pressable" && typeof node.props.testID === "string" && node.props.testID.startsWith("library-sort-"))
    .map((node) => `${node.props.accessibilityState?.selected ? "*" : ""}${texts(node).join("")}`);
const applyDisabled = () => !!one("library-filter-apply").props.disabled;

describe("the phone's Songs sorts and ranges (PAR-LIB-08)", () => {
  it("adds the number orders the Sort sheet has no name for, marks the one on, and a named sort replaces it", () => {
    mount();
    expect(titles()).toEqual(["Atlas", "Bloom", "Gale", "Harbour"]);
    press("library-sort-button");
    log("sort sheet", { pills: sortPills() });
    expect(sortPills()).toEqual([
      "*Title",
      "Artist",
      "Album",
      "Release year",
      "Longest first",
      "Release year (oldest first)",
      "Shortest first",
      "BPM (lowest first)",
      "BPM (highest first)",
    ]);

    press("library-sort-year-asc");
    log("oldest first", { pills: sortPills(), titles: titles() });
    expect(sortPills().slice(0, 7)).toEqual(["Title", "Artist", "Album", "Release year", "Longest first", "*Release year (oldest first)", "Shortest first"]);
    expect(titles()).toEqual(["Harbour", "Gale", "Atlas", "Bloom"]); // no year last

    press("library-sort-duration-asc");
    expect(titles()).toEqual(["Bloom", "Gale", "Harbour", "Atlas"]);
    expect(sortPills().filter((pill) => pill.startsWith("*"))).toEqual(["*Shortest first"]);

    press("library-sort-duration");
    log("named sort", { pills: sortPills(), titles: titles() });
    expect(sortPills().filter((pill) => pill.startsWith("*"))).toEqual(["*Longest first"]);
    expect(titles()).toEqual(["Atlas", "Harbour", "Gale", "Bloom"]);
    press("library-sort-done");
    expect(byTestId("library-sort-sheet")).toHaveLength(0);
  });

  it("opens the Filter sheet hiding no song: every range box empty, hinted with the library's lowest and highest", () => {
    mount();
    press("library-filter-button");
    const boxes = ["year-min", "year-max", "duration-min", "duration-max"].map((end) => one(`library-range-${end}`));
    log("filter sheet as it opens", { boxes: boxes.map((box) => [box.props.testID, box.props.value, box.props.placeholder]), sections: texts(one("library-filter-sheet")) });
    expect(boxes.map((box) => box.props.value)).toEqual(["", "", "", ""]);
    expect(boxes.map((box) => box.props.placeholder)).toEqual(["1998", "2012", "2:08", "5:12"]);
    expect(texts(one("library-filter-range-year"))).toEqual(expect.arrayContaining(["RELEASE YEAR", "From", "To"]));
    expect(texts(one("library-filter-range-duration"))).toEqual(expect.arrayContaining(["LENGTH"]));
    expect(applyDisabled()).toBe(false);
    press("library-filter-apply");
    expect(titles()).toHaveLength(4);
  });

  it("narrows year and length to ranges, holds Apply back on a box that is not a value, and Reset empties every box", () => {
    mount();
    press("library-filter-button");
    type("library-range-year-min", "2004");
    type("library-range-year-max", "2012");
    press("library-filter-apply");
    log("year 2004–2012", { titles: titles() });
    expect(titles()).toEqual(["Atlas", "Gale"]);

    press("library-filter-button");
    expect(one("library-range-year-min").props.value).toBe("2004");
    type("library-range-year-max", "1990");
    type("library-range-year-min", "2005");
    type("library-range-duration-min", "3:00");
    press("library-filter-apply");
    log("year 1990–2005 swapped, length from 3:00", { titles: titles() });
    expect(titles()).toEqual(["Gale", "Harbour"]);

    press("library-filter-button");
    type("library-range-duration-max", "soon");
    const style = one("library-range-duration-max").props.style as unknown[];
    log("invalid end", { applyDisabled: applyDisabled(), style });
    expect(applyDisabled()).toBe(true);
    expect(style.filter(Boolean)).toHaveLength(2);
    press("library-filter-reset");
    expect(["year-min", "year-max", "duration-min", "duration-max"].map((end) => one(`library-range-${end}`).props.value)).toEqual(["", "", "", ""]);
    expect(applyDisabled()).toBe(false);
    press("library-filter-apply");
    expect(titles()).toHaveLength(4);
  });
});

/**
 * PAR-FIELD-01, PAR-FIELD-02 (phone): the Sort sheet offers BPM and the user's number fields both ways, the Filter
 * sheet their from–to ranges; a song with no BPM sorts last and is left out of a BPM range; the user's other kinds of
 * field (here a choice) stay on the computer.
 */
describe("the phone's BPM and number fields in Sort and Filter (PAR-FIELD-01, PAR-FIELD-02)", () => {
  const ENERGY = "f:fd-energy";
  const withExtras = (row: ReturnType<typeof song>, bpm: number | null, energy: number | null, mood: string[] | null) => ({
    ...row,
    bpm,
    bpmSource: bpm === null ? null : "detected",
    fields: { ...(energy === null ? {} : { "fd-energy": energy }), ...(mood === null ? {} : { "fd-mood": mood }) },
  });
  const useFields = () => {
    const [harbour, gale, atlas, bloom] = PLAIN_SONGS as ReturnType<typeof song>[];
    fake.songs = [withExtras(harbour!, 128.4, 9, ["Party"]), withExtras(gale!, 95, 7, null), withExtras(atlas!, 140, 4, null), withExtras(bloom!, null, 10, ["Calm"])];
    fake.defs = [
      { id: "fd-energy", name: "Energy", kind: "number", choices: [], position: 0 },
      { id: "fd-mood", name: "Mood", kind: "choice", choices: ["Calm", "Party"], position: 1 },
    ];
  };

  // @req PAR-FIELD-01[parrot]
  // @req PAR-FIELD-02[parrot]
  it("sorts by BPM and by the user's number field both ways, the songs with none last", () => {
    useFields();
    mount();
    press("library-sort-button");
    log("sort sheet with fields", { pills: sortPills() });
    expect(sortPills().slice(7)).toEqual(["BPM (lowest first)", "BPM (highest first)", "Energy (lowest first)", "Energy (highest first)"]);
    expect(sortPills().join(" ")).not.toContain("Mood");

    press("library-sort-bpm-asc");
    expect(titles()).toEqual(["Gale", "Harbour", "Atlas", "Bloom"]);
    expect(sortPills().filter((pill) => pill.startsWith("*"))).toEqual(["*BPM (lowest first)"]);
    press("library-sort-bpm-desc");
    log("BPM highest first", { titles: titles() });
    expect(titles()).toEqual(["Atlas", "Harbour", "Gale", "Bloom"]);

    press(`library-sort-${ENERGY}-desc`);
    expect(titles()).toEqual(["Bloom", "Harbour", "Gale", "Atlas"]);
    press(`library-sort-${ENERGY}-asc`);
    expect(titles()).toEqual(["Atlas", "Gale", "Harbour", "Bloom"]);
  });

  // @req PAR-FIELD-01[parrot]
  // @req PAR-FIELD-02[parrot]
  it("filters to a BPM range, leaving out the song with none, and to Energy 7–10", () => {
    useFields();
    mount();
    press("library-filter-button");
    log("filter sheet with fields", { sections: texts(one("library-filter-sheet")) });
    expect(one("library-range-bpm-min").props.placeholder).toBe("95");
    expect(one("library-range-bpm-max").props.placeholder).toBe("140");
    expect(one(`library-range-${ENERGY}-min`).props.placeholder).toBe("4");
    expect(one(`library-range-${ENERGY}-max`).props.placeholder).toBe("10");
    expect(texts(one(`library-filter-range-${ENERGY}`))).toEqual(expect.arrayContaining(["ENERGY"]));
    expect(byTestId("library-filter-range-f:fd-mood")).toHaveLength(0);

    type("library-range-bpm-min", "90");
    type("library-range-bpm-max", "200");
    press("library-filter-apply");
    log("BPM 90–200", { titles: titles() });
    expect(titles()).toEqual(["Atlas", "Gale", "Harbour"]);

    press("library-filter-button");
    press("library-filter-reset");
    type(`library-range-${ENERGY}-min`, "7");
    type(`library-range-${ENERGY}-max`, "10");
    press("library-filter-apply");
    log("Energy 7–10", { titles: titles() });
    expect(titles()).toEqual(["Bloom", "Gale", "Harbour"]);
  });

  // @req PAR-PL-07[parrot]
  it("@req PAR-PL-07[parrot] offers Save as playlist once a filter is on, with the filters and a name made from them", () => {
    useFields();
    mount();
    expect(byTestId("library-save-playlist")).toHaveLength(0);
    press("library-filter-button");
    type("library-range-bpm-min", "120");
    type("library-range-bpm-max", "140");
    type(`library-range-${ENERGY}-min`, "4");
    press("library-filter-apply");
    expect(texts(one("library-save-playlist"))).toEqual([SHELL_EN["playlists.saveAsPlaylist"]]);
    press("library-save-playlist");
    log("save as playlist", { smart: fake.smart });
    expect(fake.smart).toEqual([{ filters: { ranges: { bpm: { min: 120, max: 140 }, [ENERGY]: { min: 4 } } }, name: "BPM 120–140 · Energy ≥ 4" }]);
  });
});

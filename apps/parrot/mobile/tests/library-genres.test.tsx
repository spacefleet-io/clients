/**
 * @test-id PARROT-MOBILE-GENRES-001
 * @level unit
 * @req PAR-LIB-07[parrot]
 * @why PAR-LIB-07 on the phone: the Library's fourth segment, Genres, shows a tile per family the library holds (a
 *   cover collage, the name in English and an album count), Other last; a tile opens the genre's page, whose
 *   breadcrumb is rooted at "Genres", with Play and Shuffle, a chip per direct subgenre the library holds, then the
 *   genre's albums and songs, everything under it included; and the search card (UX-PHONE-12) lists genres in a
 *   Genres group. Screens are called as functions against a mocked React Native, translation keys standing for texts.
 */
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MusicGenre } from "@space/shared/api";

const log = (step: string, detail: unknown) => console.info(`[PARROT-MOBILE-GENRES-001] ${step}`, JSON.stringify(detail));

const state = vi.hoisted(() => ({
  /** The answers of a screen's library queries, in the order it asks them (albums, then songs). */
  answers: [] as { data: unknown; error: null; loading: boolean; answered: boolean }[],
  asked: 0,
  index: null as unknown,
  navigations: [] as [string, ...unknown[]][],
  plays: [] as { ids: string[]; at: number; options?: unknown }[],
  fontScale: 1,
}));

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  const useEffect = (fn: () => void | (() => void)) => void fn();
  const useState = <T,>(initial: T | (() => T)) => [typeof initial === "function" ? (initial as () => T)() : initial, () => undefined];
  const useMemo = <T,>(fn: () => T) => fn();
  const useCallback = <T,>(fn: T) => fn;
  const useRef = <T,>(initial: T) => ({ current: initial });
  const useContext = <T,>(context: { _currentValue: T }) => context._currentValue;
  const hooks = { useRef, useEffect, useLayoutEffect: useEffect, useState, useCallback, useMemo, useContext };
  return { ...actual, default: { ...actual, ...hooks }, ...hooks };
});
vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  FlatList: "FlatList",
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  StyleSheet: { create: <T extends Record<string, unknown>>(styles: T) => styles, hairlineWidth: 1, absoluteFill: {} },
  Text: "Text",
  View: "View",
  useWindowDimensions: () => ({ width: 400, height: 800, scale: 3, fontScale: state.fontScale }),
}));
vi.mock("lucide-react-native", () => Object.fromEntries(["ChevronRight", "Play", "Shuffle", "Shapes", "Tags"].map((name) => [name, `Icon:${name}`])));
const navigation = vi.hoisted(() => {
  const record =
    (kind: string) =>
    (...args: unknown[]) =>
      void state.navigations.push([kind, ...args]);
  return { navigate: record("navigate"), push: record("push"), replace: record("replace"), popTo: record("popTo"), goBack: record("goBack") };
});
vi.mock("@react-navigation/native", () => ({ useNavigation: () => navigation }));
vi.mock("@space/mobile-shell/components", () => ({ SkyCover: "SkyCover", useSkyScroll: () => ({}), MobileIconButton: "MobileIconButton", MobileRailScroll: "ScrollView" }));
vi.mock("@space/mobile-shell/render-boundary", () => ({ guardRenderItem: (_name: string, render: unknown) => render }));
vi.mock("@space/mobile-shell/i18n", () => ({
  useTranslation: () => ({ t: (key: string, options?: { n?: number }) => (options?.n === undefined ? key : `${key}#${options.n}`), i18n: { language: "en" } }),
}));
vi.mock("../src/state/session", () => ({ useSession: () => ({ library: { status: "ready", version: 1 } }) }));
vi.mock("../src/state/useQuery", () => ({ useQuery: () => state.answers[state.asked++ % state.answers.length] }));
vi.mock("../src/state/usePlay", () => ({
  usePlay: () => ({
    play: async (list: { id: string }[], at: number, _context?: unknown, options?: unknown) => void state.plays.push({ ids: list.map((song) => song.id), at, options }),
    queue: () => undefined,
    starting: null,
    error: null,
  }),
}));
vi.mock("../src/state/usePlayerState", () => ({ useNowPlaying: () => null }));
vi.mock("../src/state/playlistEditor", () => ({ usePlaylistEditor: () => ({ openSong() {} }) }));
vi.mock("../src/lib/library", () => ({ listAlbums: async () => [], listSongs: async () => [] }));
vi.mock("../src/lib/genres", () => ({ useGenreIndex: () => state.index }));
vi.mock("../src/screens/kept", () => ({ useKept: () => ({ state: () => "off" }), useOfflineReach: () => null }));
vi.mock("../src/screens/art", () => ({ ParrotArt: "ParrotArt" }));
vi.mock("../src/screens/AlbumGrid", () => ({ AlbumTile: "AlbumTile" }));
vi.mock("../src/screens/SongListRow", () => ({ SongListRow: "SongListRow", songRowNames: () => [], songRowLinks: () => ({}), songKeptMark: () => null }));
vi.mock("../src/screens/ui", () => ({ Body: "Body", ErrorText: "ErrorText" }));
vi.mock("../src/screens/pageBack", () => ({ PageBackButton: "PageBackButton", usePageTop: () => 0, usePageBottom: () => 0 }));
vi.mock("../src/screens/sky", () => ({ ParrotSky: "ParrotSky" }));

import { buildParrotGenreIndex, buildParrotGenreLibrary } from "@space/parrot-core";
import { fixedRowHeight, LONG_LIST_WINDOW } from "../src/screens/listLayout";
import { spacing } from "../src/theme";
import { GenreCollage, GenresView } from "../src/screens/genres";
import { GenreScreen } from "../src/screens/GenreScreen";
import { SubjectGoneBack } from "../src/screens/subjectGone";
import { buildParrotSearchGroups } from "../src/lib/phoneSearch";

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
const byId = (node: unknown, testID: string) => all(node, (el) => el.props?.testID === testID);
const text = (el: Element | undefined) => [el?.props.children].flat().join("");

const genre = (name: string, parents: string[] = [], otherNames: string[] = []): MusicGenre => ({ name, otherNames, parents });
/** The catalog's chains as the dev lookup fakes them: drum and bass under breakbeat under electronic; pop rock under both. */
const INDEX = buildParrotGenreIndex({
  version: "test",
  genres: [
    genre("rock"),
    genre("pop"),
    genre("pop rock", ["pop", "rock"]),
    genre("electronic"),
    genre("breakbeat", ["electronic"]),
    genre("drum and bass", ["breakbeat"], ["d&b", "dnb", "drum & bass", "drum n bass"]),
    genre("jungle", ["drum and bass"]),
  ],
});
const ALBUMS = [
  { id: "a-dnb1", title: "Liquid", artistName: "Nova", genre: "Drum & Bass", coverObjectKey: "c1", coverThumbObjectKey: "t1" },
  { id: "a-dnb2", title: "Rollers", artistName: "Nova", genre: "drum n bass", coverObjectKey: "c2", coverThumbObjectKey: "t2" },
  { id: "a-jungle", title: "Amen", artistName: "Kite", genre: "Jungle", coverObjectKey: "c3", coverThumbObjectKey: "t3" },
  { id: "a-break", title: "Breaks", artistName: "Kite", genre: "Breakbeat", coverObjectKey: "c4", coverThumbObjectKey: "t4" },
  { id: "a-poprock", title: "Both", artistName: "Duo", genre: "Rock/Pop; Pop Rock", coverObjectKey: "c5", coverThumbObjectKey: "t5" },
  { id: "a-own", title: "Thunder", artistName: "Fans", genre: "AC/DC tribute", coverObjectKey: null, coverThumbObjectKey: null },
  { id: "a-junk", title: "Mixed", artistName: "Various", genre: "Other", coverObjectKey: null, coverThumbObjectKey: null },
];
const SONGS = [
  { id: "s-dnb1", albumId: "a-dnb1", title: "Flow", genre: "Drum & Bass" },
  { id: "s-dnb2", albumId: "a-dnb2", title: "Roll", genre: "drum n bass" },
  { id: "s-jungle", albumId: "a-jungle", title: "Amen", genre: "Jungle" },
  { id: "s-break", albumId: "a-break", title: "Break", genre: "Breakbeat" },
  { id: "s-poprock", albumId: "a-poprock", title: "Both", genre: "Pop Rock" },
];
const answer = (data: unknown) => ({ data, error: null, loading: false, answered: true });
const LIBRARY = buildParrotGenreLibrary(ALBUMS, SONGS, INDEX);

beforeEach(() => {
  state.asked = 0;
  state.index = INDEX;
  state.navigations = [];
  state.plays = [];
  state.fontScale = 1;
  state.answers = [answer(ALBUMS), answer(SONGS)];
});

describe("the Genres segment", () => {
  it("@req PAR-LIB-07[parrot] shows a tile per family the library holds, Other last, each with its collage, English name and album count", () => {
    const view = GenresView({ genres: LIBRARY, albums: ALBUMS, loading: false }) as unknown as Element;
    const list = all(view, (el) => el.type === "FlatList")[0]!;
    const tiles = list.props.data as { id: string; name: string | null; albumIds: string[]; coverAlbumIds: string[] }[];
    log("tiles", tiles.map((tile) => [tile.id, tile.name, tile.albumIds.length, tile.coverAlbumIds]));
    expect(tiles.map((tile) => tile.id)).toEqual(["rock", "pop", "electronic", "*other"]);
    expect(list.props.numColumns).toBe(2);
    const render = list.props.renderItem as (info: { item: unknown; index: number }) => Element;
    const electronic = render({ item: tiles[2], index: 2 });
    const other = render({ item: tiles[3], index: 3 });
    log("electronic tile", { name: text(byId(electronic, "genre-tile-name")[0]), count: text(byId(electronic, "library-genre-count")[0]) });
    expect(text(byId(electronic, "genre-tile-name")[0])).toBe("Electronic");
    expect(text(byId(electronic, "library-genre-count")[0])).toBe("shell.library.count.album.other#4");
    // Four covers: the 2×2 collage; Other has none, so its drawn picture.
    const collage = (tile: Element) => {
      const el = all(tile, (node) => node.type === GenreCollage)[0]!;
      return GenreCollage(el.props as Parameters<typeof GenreCollage>[0]) as unknown as Element;
    };
    expect(byId(collage(electronic), "genre-collage-cover")).toHaveLength(4);
    expect(all(collage(other), (el) => el.type === "ParrotArt").map((el) => [el.props.label, el.props.coverKey])).toEqual([["shell.genre.other", null]]);
    // Other holds the unknown "AC/DC tribute" kept as written; the junk "Other" is no genre at all.
    expect(text(byId(other, "genre-tile-name")[0])).toBe("shell.genre.other");
    expect(text(byId(other, "library-genre-count")[0])).toBe("shell.library.count.album.one#1");
    const press = byId(electronic, "library-genre")[0]!.props.onPress as () => void;
    press();
    log("tile press", state.navigations);
    expect(state.navigations).toEqual([["navigate", "Genre", { path: ["electronic"] }]]);
  });

  it("@req PAR-LIB-07[parrot] says no genre yet when no album or song carries one, and nothing while the library loads", () => {
    const empty = buildParrotGenreLibrary([{ id: "a", genre: null }], [], INDEX);
    const view = GenresView({ genres: empty, albums: [], loading: false }) as unknown as Element;
    const list = all(view, (el) => el.type === "FlatList")[0]!;
    expect(list.props.data).toEqual([]);
    expect(byId(list.props.ListEmptyComponent, "genres-empty")).toHaveLength(1);
    const loading = all(GenresView({ genres: null, albums: [], loading: true }) as unknown as Element, (el) => el.type === "FlatList")[0]!;
    expect(loading.props.ListEmptyComponent).toBeUndefined();
  });
});

describe("a genre's page", () => {
  const open = (path: string[]) => GenreScreen({ route: { params: { path } }, navigation } as never) as unknown as Element;

  it("@req PAR-LIB-07[parrot] has the breadcrumb from Genres, the name, its subgenre chips, then everything under it", () => {
    const page = open(["electronic", "breakbeat"]);
    const list = all(page, (el) => el.props?.testID === "genre-page")[0]!;
    const header = list.props.ListHeaderComponent;
    const crumbs = [...byId(header, "genre-crumb").map((el) => text(all(el, (c) => c.type === "Text")[0])), text(byId(header, "genre-crumb-current")[0])];
    const chips = byId(header, "genre-chip").map((el) => text(all(el, (c) => c.type === "Text")[0]));
    const albums = all(byId(header, "genre-albums")[0], (el) => el.type === "AlbumTile").map((el) => (el.props.album as { id: string }).id);
    const songs = (list.props.data as { id: string }[]).map((song) => song.id);
    log("breakbeat page", { crumbs, title: text(byId(header, "genre-title")[0]), detail: text(byId(header, "genre-detail")[0]), chips, albums, songs });
    expect(crumbs).toEqual(["shell.library.genres", "Electronic", "Breakbeat"]);
    expect(text(byId(header, "genre-title")[0])).toBe("Breakbeat");
    expect(chips).toEqual(["Drum and bass"]);
    expect(albums.sort()).toEqual(["a-break", "a-dnb1", "a-dnb2", "a-jungle"]);
    expect(songs.sort()).toEqual(["s-break", "s-dnb1", "s-dnb2", "s-jungle"]);
    expect(byId(header, "genre-songs")).toHaveLength(1);
  });

  it("@req PAR-LIB-07[parrot] a chip opens the subgenre below this page; a crumb opens its page; Genres goes back to the tab", () => {
    const header = all(open(["electronic", "breakbeat"]), (el) => el.props?.testID === "genre-page")[0]!.props.ListHeaderComponent;
    (byId(header, "genre-chip")[0]!.props.onPress as () => void)();
    const [root, family] = byId(header, "genre-crumb");
    (family!.props.onPress as () => void)();
    (root!.props.onPress as () => void)();
    log("navigations", state.navigations);
    expect(state.navigations).toEqual([
      ["push", "Genre", { path: ["electronic", "breakbeat", "drum and bass"] }],
      ["replace", "Genre", { path: ["electronic"] }],
      ["popTo", "Main"],
    ]);
  });

  it("@req PAR-LIB-07[parrot] Play plays the genre's songs in order and Shuffle shuffles them", async () => {
    const header = all(open(["electronic"]), (el) => el.props?.testID === "genre-page")[0]!.props.ListHeaderComponent;
    const play = byId(header, "genre-play")[0]!;
    const shuffle = byId(header, "genre-shuffle")[0]!;
    expect([play.props.label, shuffle.props.label]).toEqual(["shell.card.play", "shell.card.shuffle"]);
    (play.props.onPress as () => void)();
    (shuffle.props.onPress as () => void)();
    await Promise.resolve();
    log("plays", state.plays);
    expect(state.plays[0]).toMatchObject({ at: 0 });
    expect(state.plays[0]!.ids.sort()).toEqual(["s-break", "s-dnb1", "s-dnb2", "s-jungle"]);
    expect(state.plays[1]!.options).toEqual({ shuffle: true });
    expect(state.plays[1]!.ids).toHaveLength(4);
  });

  it("@req PAR-LIB-07[parrot] a genre with two parents shows under each: Pop rock is on Pop's page and on Rock's", () => {
    const chips = (path: string[]) => {
      state.asked = 0;
      const header = all(open(path), (el) => el.props?.testID === "genre-page")[0]!.props.ListHeaderComponent;
      return byId(header, "genre-chip").map((el) => text(all(el, (c) => c.type === "Text")[0]));
    };
    const pop = chips(["pop"]);
    const rock = chips(["rock"]);
    log("two parents", { pop, rock });
    expect(pop).toEqual(["Pop rock"]);
    expect(rock).toEqual(["Pop rock"]);
  });

  it("@req PAR-PERF-01[parrot] a genre's long song list knows every row's height, sized for the text, and draws a window of it", () => {
    for (const fontScale of [1, 2]) {
      state.asked = 0;
      state.fontScale = fontScale;
      const list = all(open(["electronic"]), (el) => el.props?.testID === "genre-page")[0]!;
      const row = fixedRowHeight({ picture: 40, padY: spacing.md, fontSizes: [16, 13], fontScale });
      const drawn = (list.props.renderItem as (info: { item: unknown; index: number }) => Element)({ item: (list.props.data as unknown[])[0], index: 0 });
      const getItemLayout = list.props.getItemLayout as ((data: unknown, index: number) => { length: number; offset: number; index: number }) | undefined;
      log("genre list", { fontScale, row, height: drawn.props.height, window: [list.props.initialNumToRender, list.props.maxToRenderPerBatch, list.props.windowSize], layout: getItemLayout?.(list.props.data, 3) });
      expect([list.props.initialNumToRender, list.props.maxToRenderPerBatch, list.props.windowSize]).toEqual([LONG_LIST_WINDOW.initialNumToRender, LONG_LIST_WINDOW.maxToRenderPerBatch, LONG_LIST_WINDOW.windowSize]);
      expect(list.props.ItemSeparatorComponent).toBeDefined();
      expect(JSON.stringify(list.props.contentContainerStyle)).not.toContain('"gap"');
      // The page top is 0 here and the header not yet measured: row 3 sits three rows and gaps down.
      expect(getItemLayout?.(list.props.data, 3)).toEqual({ length: row + spacing.xs, offset: 3 * (row + spacing.xs), index: 3 });
      expect(drawn.props.height).toBe(row);
    }
  });

  // #6909: the page went back without a word (a silent goBack). Now it says the genre is gone and goes back through the
  // shared UX-CRASH-02 handler (PARROT-MOBILE-NO-BLANK-SCREEN-001), and never while the library is unread or failed.
  it("@req PAR-LIB-07[parrot] @req UX-CRASH-02[parrot] @bugfix @regression-proof a path that leads nowhere any more says so and goes back", () => {
    const gone = (page: Element) => all(page, (el) => el.type === SubjectGoneBack).map((el) => el.props);
    const nowhere = gone(open(["electronic", "jazz"]));
    log("gone", { nowhere, navigations: state.navigations });
    expect(nowhere).toEqual([{ gone: true, kind: "genre", textKey: "notify.screen.genreGone" }]);
    expect(state.navigations).toEqual([]);
    state.asked = 0;
    expect(gone(open(["electronic", "breakbeat"]))).toEqual([{ gone: false, kind: "genre", textKey: "notify.screen.genreGone" }]);
    state.asked = 0;
    state.answers = [{ data: null, error: "database is locked", loading: false, answered: true } as never, answer(SONGS)];
    const failed = gone(open(["electronic", "jazz"]));
    log("failed read", failed);
    expect(failed).toEqual([{ gone: false, kind: "genre", textKey: "notify.screen.genreGone" }]);
  });
});

describe("the search card's Genres group", () => {
  it("@req PAR-LIB-07[parrot] @req UX-PHONE-12[parrot] lists the library's genres after Songs, found by name, before Tags", () => {
    const groups = buildParrotSearchGroups({
      artists: [],
      albums: [],
      songs: [],
      genres: LIBRARY.genres,
      tags: [{ id: "tag-1", name: "Night", playlistIds: ["p1"] } as never],
    });
    const genres = groups.find((group) => group.id === "genres")!;
    const hits = genres.index.search("drum bass").map((hit) => hit.item);
    log("groups", { ids: groups.map((group) => group.id), hits });
    expect(groups.map((group) => group.id)).toEqual(["artists", "albums", "songs", "genres", "tags"]);
    expect(hits[0]).toMatchObject({ kind: "genre", genre: { id: "drum and bass", name: "Drum and bass", path: ["electronic", "breakbeat", "drum and bass"] } });
    expect(buildParrotSearchGroups({ artists: [], albums: [], songs: [] }).map((group) => group.id)).toEqual(["artists", "albums", "songs"]);
  });
});

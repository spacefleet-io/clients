/**
 * @test-id PARROT-MOBILE-PLAYLIST-GONE-001
 * @level component
 * @req UX-CRASH-02[parrot]
 * @bugfix @regression-proof
 * @why Chris (2026-12-17, #6909): no user is ever left on a blank screen. On the phone, a playlist deleted on another
 *   device while its page was open left the page drawn as an empty playlist with nothing to play. The real
 *   PlaylistScreen is mounted (against a mocked React Native): once the library re-read no longer lists the playlist,
 *   the page logs `screen.subject_gone` at INFO (the kind only), shows the "playlist gone" notice and goes back once.
 *   A playlist just made (not listed yet) and "Liked songs" never leave; a page under another one never acts.
 *   A page opened from a stale row on a playlist already deleted (never listed) stayed as an empty playlist: the page now
 *   asks the library whether the playlist is stored (`playlistExists`, the read the TV page uses) and leaves on a "no";
 *   a failed read is no answer.
 * @covers apps/parrot/mobile/src/screens/PlaylistScreen.tsx apps/parrot/mobile/src/screens/subjectGone.tsx
 */
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as LoggerModule from "@space/mobile-shell/logger";
import type * as ReactModule from "react";

const T = "[PARROT-MOBILE-PLAYLIST-GONE-001]";
const phase = (name: string, detail: unknown = {}) => console.info(`${T} phase=${name}`, JSON.stringify(detail));

const fake = vi.hoisted(() => ({
  logs: [] as Array<{ level: string; scope: string; event: string; data?: Record<string, unknown> }>,
  playlists: [] as Array<{ id: string; name: string; trackIds: string[]; trackCount: number }>,
  wentBack: 0,
  reset: [] as unknown[],
  focused: true,
  /** The library's answer to "is this playlist stored?": a failed read when `fails`. */
  stored: { answer: true, fails: false },
  /** The playlists the page asked `playlistExists` about. */
  asked: [] as string[],
}));

vi.mock("@space/mobile-shell/logger", async (importOriginal) => {
  const actual = await importOriginal<typeof LoggerModule>();
  const at = (level: string, scope: string) => (event: string, data?: Record<string, unknown>) => void fake.logs.push({ level, scope, event, data });
  return {
    ...actual,
    scopeLogger: (scope: string) => ({ debug: at("debug", scope), info: at("info", scope), warn: at("warn", scope), error: at("error", scope) }),
  };
});
vi.mock("react-native", async () => {
  const react = await vi.importActual<typeof ReactModule>("react");
  const host = (name: string) => (props: Record<string, unknown>) => react.createElement(name, props, props.children as React.ReactNode);
  return {
    ActivityIndicator: host("ActivityIndicator"),
    FlatList: (props: { ListHeaderComponent?: React.ReactNode }) => react.createElement("FlatList", {}, props.ListHeaderComponent),
    Pressable: host("Pressable"),
    StyleSheet: { create: <S,>(styles: S) => styles, hairlineWidth: 1, absoluteFill: {}, flatten: (style: unknown) => style },
    Text: host("Text"),
    View: host("View"),
    useWindowDimensions: () => ({ width: 400, height: 800, fontScale: 1 }),
  };
});
vi.mock("lucide-react-native", () => ({ ArrowUpDown: () => null, Ellipsis: () => null, ListFilter: () => null, Pencil: () => null, Trash2: () => null }));
vi.mock("@space/mobile-shell/i18n", () => ({ useTranslation: () => ({ i18n: { language: "en" }, t: (key: string) => key }) }));
vi.mock("@space/mobile-shell/components", () => ({ MobileIconButton: () => null, MobileKeepButton: () => null, useSkyScroll: () => ({}) }));
vi.mock("@space/mobile-shell/render-boundary", () => ({ guardRenderItem: (_: string, render: unknown) => render }));
vi.mock("../src/state/session", () => ({ useSession: () => ({ library: { status: "ready", version: 1 }, localChanges: 0 }) }));
// Every list read answers an empty list: a deleted playlist and an empty one read the same songs. The existence read
// answers `fake.stored` when the page asks the library (its load runs here to see whether it does), nothing otherwise.
vi.mock("../src/state/useQuery", () => ({
  useQuery: (load: () => Promise<unknown>) => {
    if (!String(load).includes("playlistExists")) return { data: [], error: null, loading: false, answered: true };
    const before = fake.asked.length;
    void load().catch(() => undefined);
    if (fake.asked.length === before) return { data: null, error: null, loading: false, answered: true };
    if (fake.stored.fails) return { data: null, error: "disk I/O error", loading: false, answered: true };
    return { data: fake.stored.answer, error: null, loading: false, answered: true };
  },
}));
vi.mock("../src/lib/library", () => ({
  listPlaylistSongs: async () => [],
  listSongFields: async () => null,
  listSongs: async () => [],
  playlistExists: (id: string) => {
    fake.asked.push(id);
    return fake.stored.fails ? Promise.reject(new Error("disk I/O error")) : Promise.resolve(fake.stored.answer);
  },
}));
vi.mock("../src/lib/genres", () => ({ useGenreIndex: () => null }));
vi.mock("../src/lib/playlists", () => ({ isLikedPlaylist: (id: string) => id === "liked" }));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({
    canGoBack: () => true,
    goBack: () => void (fake.wentBack += 1),
    reset: (state: unknown) => void fake.reset.push(state),
  }),
  useIsFocused: () => fake.focused,
}));
vi.mock("../src/state/usePlay", () => ({ usePlay: () => ({ play: async () => undefined, queue: () => undefined, starting: null, error: null }) }));
vi.mock("../src/state/usePlayerState", () => ({ useNowPlaying: () => null }));
vi.mock("../src/state/playlistEditor", () => ({
  usePlaylistEditor: () => ({ playlists: fake.playlists, toggleKeep: () => undefined, openActions: () => undefined, save: async () => undefined }),
}));
vi.mock("../src/state/playlistTags", () => ({ PlaylistTagChips: () => null }));
vi.mock("../src/screens/art", () => ({ ParrotArt: () => null }));
vi.mock("../src/screens/kept", () => ({ useKept: () => ({ state: () => "off", entry: () => undefined }), useOfflineReach: () => null, KeptLine: () => null }));
vi.mock("../src/screens/pageBack", () => ({ PageBackButton: () => null, usePageTop: () => 100, usePageBottom: () => 0 }));
vi.mock("../src/screens/sky", async () => {
  const react = await vi.importActual<typeof ReactModule>("react");
  return { ParrotSky: ({ children }: { children?: React.ReactNode }) => react.createElement("Sky", {}, children) };
});
vi.mock("../src/screens/ui", () => ({ Body: () => null, ErrorText: () => null, PageTitle: () => null }));
vi.mock("../src/screens/SongListRow", () => ({ SongListRow: () => null, songKeptMark: () => null, songRowLinks: () => ({}), songRowNames: () => [] }));
vi.mock("../src/screens/LibraryFilterSheet", () => ({ LibraryFilterSheet: () => null, libraryFilterOptions: () => ({}) }));
vi.mock("../src/screens/SongSortSheet", () => ({
  SongSortSheet: () => null,
  usePageSongSort: () => ({ order: null, songFields: [], sort: <I,>(items: readonly I[]) => [...items] }),
}));

import { listenScreenNotices, type ScreenNoticeKey } from "@space/mobile-shell/screen-notice-bus";
import { PlaylistScreen } from "../src/screens/PlaylistScreen";

const MIX = { id: "pl-mix", name: "Mix", trackIds: [], trackCount: 0 };

let tree: ReactTestRenderer | null = null;
let notices: ScreenNoticeKey[] = [];
let stopNotices: (() => void) | null = null;

const page = (playlistId: string) => {
  const props = { route: { params: { playlistId, name: "Mix" } }, navigation: { goBack: () => undefined, navigate: () => undefined } };
  return <PlaylistScreen {...(props as unknown as React.ComponentProps<typeof PlaylistScreen>)} />;
};
const mount = (playlistId: string) => act(() => void (tree = create(page(playlistId))));
/** The library re-read (here: the playlist editor's list) answers `playlists`, and the page redraws. */
const relist = (playlistId: string, playlists: (typeof fake)["playlists"]) => {
  fake.playlists = playlists;
  act(() => tree!.update(page(playlistId)));
};
const goneLines = () => fake.logs.filter((line) => line.event === "screen.subject_gone");
const snapshot = () => ({ gone: goneLines(), notices, wentBack: fake.wentBack, reset: fake.reset });

beforeEach(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  Object.assign(fake, { logs: [], playlists: [], wentBack: 0, reset: [], focused: true, stored: { answer: true, fails: false }, asked: [] });
  notices = [];
  stopNotices = listenScreenNotices((key) => void notices.push(key));
});
afterEach(() => {
  act(() => tree?.unmount());
  tree = null;
  stopNotices?.();
});

describe("the phone's playlist page whose playlist is gone (UX-CRASH-02)", () => {
  it("says the playlist is gone and goes back once when it is deleted on another device", () => {
    fake.playlists = [MIX];
    mount("pl-mix");
    phase("open on a listed playlist", snapshot());
    expect(snapshot()).toEqual({ gone: [], notices: [], wentBack: 0, reset: [] });

    relist("pl-mix", []);
    phase("deleted elsewhere", snapshot());
    expect(goneLines()).toEqual([{ level: "info", scope: "screen", event: "screen.subject_gone", data: { kind: "playlist" } }]);
    expect(notices).toEqual(["notify.screen.playlistGone"]);
    expect(fake.wentBack).toBe(1);
    expect(fake.logs.some((line) => line.level === "error")).toBe(false);

    relist("pl-mix", []);
    phase("redrawn after leaving", snapshot());
    expect(fake.wentBack).toBe(1);
  });

  it("stays on a playlist just made, before the library lists it, and on one that stays listed", () => {
    mount("pl-new");
    relist("pl-new", []);
    phase("just made, not listed yet", snapshot());
    relist("pl-new", [{ ...MIX, id: "pl-new" }]);
    relist("pl-new", [{ ...MIX, id: "pl-new", name: "Renamed" }]);
    phase("listed, renamed", snapshot());
    expect(snapshot()).toEqual({ gone: [], notices: [], wentBack: 0, reset: [] });
  });

  it("says the playlist is gone and goes back once when it is opened already deleted (a stale row)", () => {
    fake.stored.answer = false;
    mount("pl-deleted");
    phase("opened on a deleted playlist", { ...snapshot(), asked: fake.asked });
    expect(fake.asked).toContain("pl-deleted");
    expect(goneLines()).toEqual([{ level: "info", scope: "screen", event: "screen.subject_gone", data: { kind: "playlist" } }]);
    expect(notices).toEqual(["notify.screen.playlistGone"]);
    expect(fake.wentBack).toBe(1);
  });

  it("never counts a failed existence read as gone", () => {
    fake.stored.fails = true;
    mount("pl-mix");
    relist("pl-mix", []);
    phase("existence read failed", snapshot());
    expect(snapshot()).toEqual({ gone: [], notices: [], wentBack: 0, reset: [] });
  });

  it("never leaves Liked songs, nor a page under another one", () => {
    fake.stored.answer = false;
    fake.playlists = [{ ...MIX, id: "liked" }];
    mount("liked");
    relist("liked", []);
    act(() => tree?.unmount());
    fake.focused = false;
    fake.playlists = [MIX];
    mount("pl-mix");
    relist("pl-mix", []);
    phase("liked and hidden", { ...snapshot(), asked: fake.asked });
    expect(fake.asked).not.toContain("liked");
    expect(snapshot()).toEqual({ gone: [], notices: [], wentBack: 0, reset: [] });
  });
});

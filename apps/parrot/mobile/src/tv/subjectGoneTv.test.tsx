/**
 * @test-id PARROT-TV-SUBJECT-GONE-001
 * @level component
 * @req UX-CRASH-02[parrot-tv]
 * @bugfix @regression-proof
 * @why Chris (2026-12-17, #6909): no user is ever left on a blank screen. On Parrot TV an album or an artist deleted
 *   (here or on another device, the library re-read) while its page was open, or opened from a stale row, drew an
 *   untitled page with "No songs" or "No albums" and a disabled Play: loading and "not found" looked the same and the
 *   user was stuck on it. Now the page reads "no such album/artist" as gone: an INFO line (the kind only), the notice
 *   saying so, and the page closes back to where the user came from. A failed read, a library still opening, or a page
 *   hidden under another one never counts. A playlist deleted elsewhere drew as an empty playlist ("This playlist is
 *   empty") with nothing to play: now the page asks the library whether the playlist is still there (its playlists
 *   list), and only a "no" closes it; an empty playlist that is there stays, and "Liked songs" is never gone.
 * @covers apps/parrot/mobile/src/tv/TvAlbumPage.tsx apps/parrot/mobile/src/tv/TvArtistPage.tsx
 */
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as LoggerModule from "@space/mobile-shell/logger";

const T = "[PARROT-TV-SUBJECT-GONE-001]";
const phase = (name: string, detail: unknown = {}) => console.info(`${T} phase=${name}`, JSON.stringify(detail));

const ctl = vi.hoisted(() => ({
  logs: [] as Array<{ level: string; scope: string; event: string; data?: Record<string, unknown> }>,
  libraryReady: true,
  album: { header: null as unknown, songs: [] as unknown[], fails: false },
  artist: { name: null as string | null, albums: [] as unknown[], fails: false },
  playlist: { exists: true, fails: false },
}));

vi.mock("@space/mobile-shell/logger", async (importOriginal) => {
  const actual = await importOriginal<typeof LoggerModule>();
  const at = (level: string, scope: string) => (event: string, data?: Record<string, unknown>) => {
    ctl.logs.push({ level, scope, event, data });
  };
  return {
    ...actual,
    scopeLogger: (scope: string) => ({ debug: at("debug", scope), info: at("info", scope), warn: at("warn", scope), error: at("error", scope) }),
  };
});
vi.mock("react-native", () => ({
  Platform: { OS: "android", isTV: true },
  useWindowDimensions: () => ({ width: 1920, height: 1080 }),
  StyleSheet: { create: <S,>(styles: S) => styles, absoluteFill: {} },
  Text: "Text",
  View: "View",
  ScrollView: "ScrollView",
  FlatList: "FlatList",
}));
vi.mock("lucide-react-native", () => ({ Play: () => null, Shuffle: () => null }));
vi.mock("@space/mobile-shell/components", () => ({ useSkyScroll: () => ({}) }));
vi.mock("@space/mobile-shell/i18n", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@space/mobile-shell/tv/TvPillButton", () => ({ TvPillButton: (_: unknown) => null }));
vi.mock("@space/mobile-shell/tv/TvText", () => ({
  TvBody: ({ children }: { children?: React.ReactNode }) => React.createElement("Text", null, children),
  TvEyebrow: ({ children }: { children?: React.ReactNode }) => React.createElement("Text", null, children),
  TvTitle: ({ children }: { children?: React.ReactNode }) => React.createElement("Text", null, children),
}));
vi.mock("@space/mobile-shell/tv/tokens", () => ({ TV_SPACE: { screenX: 0, buttonGap: 0 }, TV_TYPE: { hero: {} } }));
vi.mock("@space/mobile-shell/tv/tvScale", () => ({ useTvScale: () => 1, useTvStyles: <S,>(styles: S) => styles }));
vi.mock("@space/mobile-shell/tv/TvCardRow", () => ({ TvCardRow: (_: unknown) => null }));
vi.mock("../screens/art", () => ({ ParrotArt: (_: unknown) => null }));
vi.mock("../lib/playlists", () => ({ isLikedPlaylist: (id: string) => id === "liked" }));
vi.mock("../state/session", () => ({
  useSession: () => ({ library: ctl.libraryReady ? { status: "ready", version: 1 } : { status: "opening" }, localChanges: 0 }),
}));
vi.mock("../state/usePlayerState", () => ({ useNowPlaying: () => null }));
vi.mock("../state/usePlay", () => ({ usePlayWith: () => ({ play: async () => undefined, starting: null }) }));
vi.mock("./TvMusicParts", () => ({
  TvListCard: ({ children }: { children?: React.ReactNode }) => React.createElement("View", null, children),
  TvPlaylistFace: (_: unknown) => null,
  TvSongRow: (_: unknown) => null,
  TvAlbumCard: (_: unknown) => null,
  tvCardHeight: () => 0,
}));
const fail = () => Promise.reject(new Error("disk I/O error"));
vi.mock("../lib/library", () => ({
  albumHeader: () => (ctl.album.fails ? fail() : Promise.resolve(ctl.album.header)),
  listAlbumTracks: () => (ctl.album.fails ? fail() : Promise.resolve(ctl.album.songs)),
  listAlbumTracklist: () => Promise.resolve(null),
  listPlaylistSongs: () => Promise.resolve([]),
  playlistExists: () => (ctl.playlist.fails ? fail() : Promise.resolve(ctl.playlist.exists)),
  listArtistAlbums: () => (ctl.artist.fails ? fail() : Promise.resolve(ctl.artist.albums)),
  readArtistPicture: () => Promise.resolve(null),
  readArtistName: () => (ctl.artist.fails ? fail() : Promise.resolve(ctl.artist.name)),
}));

import { listenScreenNotices, type ScreenNoticeKey } from "@space/mobile-shell/screen-notice-bus";
import { TvAlbumPage } from "./TvAlbumPage";
import { TvArtistPage } from "./TvArtistPage";
import { TvPagesContext, type TvPages } from "./tvPages";

let renderer: ReactTestRenderer | null = null;
let notices: ScreenNoticeKey[] = [];
let stopNotices: (() => void) | null = null;
let pops = 0;
const pages: TvPages = { push: () => undefined, pop: () => void (pops += 1) };

const mount = async (page: React.ReactElement) => {
  await act(async () => {
    renderer = create(<TvPagesContext.Provider value={pages}>{page}</TvPagesContext.Provider>);
  });
  // The reads answer on the next turns.
  await act(async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, 0);
    await promise;
  });
};
const goneLines = () => ctl.logs.filter((line) => line.event === "screen.subject_gone");
const snapshot = () => ({ gone: goneLines(), notices, pops });

beforeEach(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  ctl.logs.length = 0;
  ctl.libraryReady = true;
  ctl.album = { header: null, songs: [], fails: false };
  ctl.artist = { name: null, albums: [], fails: false };
  ctl.playlist = { exists: true, fails: false };
  notices = [];
  pops = 0;
  stopNotices = listenScreenNotices((key) => void notices.push(key));
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  stopNotices?.();
});

describe("a TV album page whose album is gone (UX-CRASH-02)", () => {
  it("says the album is gone and closes back, logged at INFO by its kind only", async () => {
    await mount(<TvAlbumPage source={{ kind: "album", albumId: "al-deleted" }} shown />);
    phase("album gone", snapshot());
    expect(goneLines()).toEqual([{ level: "info", scope: "screen", event: "screen.subject_gone", data: { kind: "album" } }]);
    expect(notices).toEqual(["notify.screen.albumGone"]);
    expect(pops).toBe(1);
    expect(ctl.logs.some((line) => line.level === "error")).toBe(false);
  });

  it("stays on an album that is there", async () => {
    ctl.album.header = { title: "Blue", artistName: "Nova", year: 2020 };
    ctl.album.songs = [{ id: "t1", title: "One", albumId: "al-1", durationMs: 1000, number: 1 }];
    await mount(<TvAlbumPage source={{ kind: "album", albumId: "al-1" }} shown />);
    phase("album there", snapshot());
    expect(snapshot()).toEqual({ gone: [], notices: [], pops: 0 });
  });

  it("never counts a failed read, a library still opening, or a page hidden under another", async () => {
    ctl.album.fails = true;
    await mount(<TvAlbumPage source={{ kind: "album", albumId: "al-1" }} shown />);
    act(() => renderer?.unmount());
    ctl.album.fails = false;
    ctl.libraryReady = false;
    await mount(<TvAlbumPage source={{ kind: "album", albumId: "al-1" }} shown />);
    act(() => renderer?.unmount());
    ctl.libraryReady = true;
    await mount(<TvAlbumPage source={{ kind: "album", albumId: "al-1" }} shown={false} />);
    phase("not gone", snapshot());
    expect(snapshot()).toEqual({ gone: [], notices: [], pops: 0 });
  });
});

describe("a TV playlist page whose playlist is gone (UX-CRASH-02)", () => {
  const open = (playlistId: string, shown = true) => <TvAlbumPage source={{ kind: "playlist", playlistId, name: "Mix" }} shown={shown} />;

  it("says the playlist is gone and closes back, rather than showing it as an empty playlist", async () => {
    ctl.playlist.exists = false;
    await mount(open("pl-deleted"));
    phase("playlist gone", snapshot());
    expect(goneLines()).toEqual([{ level: "info", scope: "screen", event: "screen.subject_gone", data: { kind: "playlist" } }]);
    expect(notices).toEqual(["notify.screen.playlistGone"]);
    expect(pops).toBe(1);
    expect(ctl.logs.some((line) => line.level === "error")).toBe(false);
  });

  it("stays on an empty playlist that is there", async () => {
    await mount(open("pl-empty"));
    phase("playlist empty but there", snapshot());
    expect(snapshot()).toEqual({ gone: [], notices: [], pops: 0 });
  });

  it("never counts Liked songs, a failed read, a library still opening, or a page hidden under another", async () => {
    ctl.playlist.exists = false;
    await mount(open("liked"));
    act(() => renderer?.unmount());
    ctl.playlist.fails = true;
    await mount(open("pl-1"));
    act(() => renderer?.unmount());
    ctl.playlist.fails = false;
    ctl.libraryReady = false;
    await mount(open("pl-1"));
    act(() => renderer?.unmount());
    ctl.libraryReady = true;
    await mount(open("pl-1", false));
    phase("playlist not gone", snapshot());
    expect(snapshot()).toEqual({ gone: [], notices: [], pops: 0 });
  });
});

describe("a TV artist page whose artist is gone (UX-CRASH-02)", () => {
  it("says the artist is gone and closes back, logged at INFO by its kind only", async () => {
    await mount(<TvArtistPage artistId="ar-deleted" name="Nova" shown />);
    phase("artist gone", snapshot());
    expect(goneLines()).toEqual([{ level: "info", scope: "screen", event: "screen.subject_gone", data: { kind: "artist" } }]);
    expect(notices).toEqual(["notify.screen.artistGone"]);
    expect(pops).toBe(1);
  });

  it("stays on an artist that is there, even with no albums of their own", async () => {
    ctl.artist.name = "Nova";
    await mount(<TvArtistPage artistId="ar-1" name="Nova" shown />);
    phase("artist there", snapshot());
    expect(snapshot()).toEqual({ gone: [], notices: [], pops: 0 });
  });

  it("never counts a failed read, a library still opening, or a page hidden under another", async () => {
    ctl.artist.fails = true;
    await mount(<TvArtistPage artistId="ar-1" name="Nova" shown />);
    act(() => renderer?.unmount());
    ctl.artist.fails = false;
    ctl.libraryReady = false;
    await mount(<TvArtistPage artistId="ar-1" name="Nova" shown />);
    act(() => renderer?.unmount());
    ctl.libraryReady = true;
    await mount(<TvArtistPage artistId="ar-1" name="Nova" shown={false} />);
    phase("not gone", snapshot());
    expect(snapshot()).toEqual({ gone: [], notices: [], pops: 0 });
  });
});

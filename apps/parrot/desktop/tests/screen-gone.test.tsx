// @vitest-environment jsdom
/**
 * @test-id PARROT-DESKTOP-SCREEN-GONE-001
 * @level integration (real Library screen, real translator; `window.parrot` mocked)
 * @why Chris 2026-12-17 (chat, #6909): no user is ever left on a blank screen. An album, artist or playlist removed
 *   while its page is open (from the phone, another computer, the web player) used to leave an empty page shell (the
 *   album page with no title or songs, the playlist page saying "no playlists"): loading and not-found looked the same.
 *   The page now says the item is gone and goes back. A screen that only shows its wait for 60 s is reported as stuck.
 * @bugfix @regression-proof
 * @req UX-CRASH-02[parrot]
 * @req UX-CRASH-03[parrot]
 */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { streamBridgeStub } from "./streamBridge";
import { exportBridgeStub } from "./exportBridge";
import type { ParrotLibrary, ParrotPlaylist } from "@space/parrot-core";
import { toast } from "@space/ui";
import type { ParrotState } from "../src/shared/ipc";
import Library from "../src/renderer/src/Library";
import { translator } from "../src/renderer/src/i18n";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SUITE = "[PARROT-DESKTOP-SCREEN-GONE-001]";
const state: ParrotState = {
  setup: { step: "errorReports", done: true, language: "en", startAtLogin: false, errorReports: false },
  user: { id: "u1", email: "parrot-test@example.test" },
  hasLibraryKey: true,
  asksKeySavedBeforeSignOut: false,
  apiBaseUrl: "http://localhost:11000",
  isDevBuild: true,
  appVersion: "0.0.0",
};
const track = (id: string, title: string, albumId: string, artistId: string, number: number) => ({
  id,
  title,
  albumId,
  albumTitle: albumId === "alb-1" ? "First Light" : "Second Wind",
  artistId,
  artistName: artistId === "art-1" ? "Test Band" : "Other Band",
  disc: 1,
  number,
  durationMs: 180_000,
  fileId: `file-${id}`,
  mime: "audio/flac",
  sizeBytes: 1000,
});
const playlist = (id: string, name: string, trackIds: string[]): ParrotPlaylist => ({ id, name, createdAt: 1, updatedAt: 1, trackIds, trackCount: trackIds.length });
const fullLibrary: ParrotLibrary = {
  snapshotVersion: 1,
  artists: [
    { id: "art-1", name: "Test Band", albumCount: 1, trackCount: 2 },
    { id: "art-2", name: "Other Band", albumCount: 1, trackCount: 1 },
  ],
  albums: [
    { id: "alb-1", title: "First Light", artistId: "art-1", artistName: "Test Band", year: 2020, trackCount: 2, coverUrl: null, coverThumbUrl: null },
    { id: "alb-2", title: "Second Wind", artistId: "art-2", artistName: "Other Band", year: 2021, trackCount: 1, coverUrl: null, coverThumbUrl: null },
  ],
  tracks: [track("t1", "Harbour", "alb-1", "art-1", 1), track("t2", "Lantern", "alb-1", "art-1", 2), track("t3", "Gale", "alb-2", "art-2", 1)],
  playlists: [playlist("pl-1", "Road Trip", ["t1", "t3"])],
  tags: [],
};
/** The library after the album "First Light" and its artist were deleted elsewhere. */
const withoutFirstLight: ParrotLibrary = {
  ...fullLibrary,
  snapshotVersion: 2,
  artists: fullLibrary.artists.filter((artist) => artist.id !== "art-1"),
  albums: fullLibrary.albums.filter((album) => album.id !== "alb-1"),
  tracks: fullLibrary.tracks.filter((row) => row.albumId !== "alb-1"),
  playlists: [playlist("pl-1", "Road Trip", ["t3"])],
};
const withoutPlaylist: ParrotLibrary = { ...fullLibrary, snapshotVersion: 2, playlists: [] };

describe("Parrot desktop: a page whose subject is gone, a screen stuck on its wait", () => {
  let container: HTMLDivElement;
  let root: Root;
  let server: ParrotLibrary;
  let libraryChanged: (() => void) | null;
  let getLibrary: ReturnType<typeof vi.fn>;
  let notices: string[];
  let errors: unknown[][];
  let warnings: unknown[][];
  const flush = async () => {
    await act(async () => {
      for (let i = 0; i < 5; i += 1) await new Promise((r) => setTimeout(r, 0));
    });
  };
  const q = (id: string) => [...document.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
  const click = async (element: HTMLElement | undefined) => {
    expect(element).toBeTruthy();
    await act(async () => element!.click());
    await flush();
  };
  const deleteElsewhere = async (next: ParrotLibrary) => {
    server = next;
    expect(libraryChanged).toBeTruthy();
    await act(async () => libraryChanged!());
    await flush();
  };
  const install = () => {
    Object.defineProperty(window, "parrot", {
      configurable: true,
      value: {
        ...streamBridgeStub(),
        ...exportBridgeStub(),
        getLibrary,
        getImportStatus: vi.fn(async () => ({ running: false, phase: "idle", done: 0, total: 0, imported: 0, skipped: 0, failed: 0 })),
        getImportScan: vi.fn(async () => null),
        getLyrics: vi.fn(async () => null),
        wantLyrics: vi.fn(async () => undefined),
        fetchLyrics: vi.fn(async () => ({ ok: true as const, outcome: "none" as const, lyrics: null })),
        onLibraryChanged: vi.fn((listener: () => void) => {
          libraryChanged = listener;
          return () => undefined;
        }),
        onLibraryPatch: vi.fn(() => () => undefined),
        onLyricsChanged: vi.fn(() => () => undefined),
        onImportStatus: vi.fn(() => () => undefined),
        getCoversWaiting: vi.fn(async () => []),
        onCoversWaiting: vi.fn(() => () => undefined),
        getImportJobs: vi.fn(async () => []),
        onImportJobs: vi.fn(() => () => undefined),
        dismissImportJob: vi.fn(async () => []),
        getBackgroundWork: vi.fn(async () => []),
        onBackgroundWork: vi.fn(() => () => undefined),
        getKept: vi.fn(async () => ({ entries: [], songs: [], downloading: false })),
        onKept: vi.fn(() => () => undefined),
        playbackUrl: vi.fn(async () => "blob:none"),
      },
    });
  };
  const mount = async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(<Library t={translator("en")} state={state} onSignedOut={() => undefined} />));
  };

  beforeEach(() => {
    server = fullLibrary;
    libraryChanged = null;
    getLibrary = vi.fn(async () => ({ ok: true, library: server }));
    notices = [];
    errors = [];
    warnings = [];
    vi.spyOn(toast, "info").mockImplementation((message) => {
      console.info(SUITE, "toast.info", JSON.stringify(message));
      notices.push(String(message));
      return 1;
    });
    const realError = console.error.bind(console);
    const realWarn = console.warn.bind(console);
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      errors.push(args);
      realError(...args);
    });
    vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
      warnings.push(args);
      realWarn(...args);
    });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(async () => undefined);
    install();
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("an album deleted elsewhere while its page is open: notice, back to the albums, INFO only", async () => {
    await mount();
    await flush();
    await click(q("library-tab")[0]);
    await click(q("library-album").find((tile) => tile.textContent?.includes("First Light")));
    console.info(SUITE, "phase: album page open", q("library-album-page").length);
    expect(q("library-album-page")).toHaveLength(1);

    await deleteElsewhere(withoutFirstLight);
    const tiles = q("library-album").map((tile) => tile.textContent);
    console.info(SUITE, "phase: after the remote delete", { albumPage: q("library-album-page").length, tiles, notices });
    expect(q("library-album-page")).toHaveLength(0);
    expect(notices).toEqual(["This album is no longer in your library."]);
    expect(tiles.some((text) => text?.includes("Second Wind"))).toBe(true);
    expect(errors.filter((args) => String(args[0]).includes("[screen]"))).toEqual([]);
    expect(warnings.filter((args) => String(args[0]).includes("[screen]"))).toEqual([]);
  });

  it("an artist deleted elsewhere while its page is open: notice, back to the artists", async () => {
    await mount();
    await flush();
    await click(q("library-tab")[0]);
    await click(q("library-chip-artists")[0]);
    await click(q("library-artist").find((tile) => tile.textContent?.includes("Test Band")));
    console.info(SUITE, "phase: artist page open", q("library-artist-page").length);
    expect(q("library-artist-page")).toHaveLength(1);

    await deleteElsewhere(withoutFirstLight);
    const tiles = q("library-artist").map((tile) => tile.textContent);
    console.info(SUITE, "phase: after the remote delete", { artistPage: q("library-artist-page").length, tiles, notices });
    expect(q("library-artist-page")).toHaveLength(0);
    expect(notices).toEqual(["This artist is no longer in your library."]);
    expect(tiles.some((text) => text?.includes("Other Band"))).toBe(true);
  });

  it("a playlist deleted elsewhere while its page is open: notice, back to the playlists", async () => {
    await mount();
    await flush();
    await click(q("playlists-tab")[0]);
    await click(q("library-playlist").find((tile) => tile.textContent?.includes("Road Trip")));
    console.info(SUITE, "phase: playlist page open", q("playlist-page").length);
    expect(q("playlist-page")).toHaveLength(1);

    await deleteElsewhere(withoutPlaylist);
    console.info(SUITE, "phase: after the remote delete", { playlistPage: q("playlist-page").length, notices, current: q("playlists-tab")[0]?.getAttribute("aria-current") });
    expect(q("playlist-page")).toHaveLength(0);
    expect(notices).toEqual(["This playlist no longer exists."]);
    expect(q("playlists-tab")[0]!.getAttribute("aria-current")).toBe("page");
  });

  it("a library that never opens: after 60 s on its wait, Home is reported stuck at ERROR (route shape only)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    getLibrary = vi.fn(() => new Promise(() => undefined));
    install();
    await mount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(59_000);
    });
    const early = errors.filter((args) => String(args[0]).startsWith("[screen]"));
    console.info(SUITE, "phase: 59 s on the wait", { early, loading: q("library-loading").length });
    expect(q("library-loading")).toHaveLength(1);
    expect(early).toEqual([]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    const lines = errors.filter((args) => String(args[0]).startsWith("[screen]"));
    console.info(SUITE, "phase: 60 s on the wait", { lines });
    expect(lines).toEqual([["[screen] stuck loading route=home restored=false"]]);
  });
});

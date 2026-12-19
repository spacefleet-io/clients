/**
 * @test-id PARROT-TV-NO-BLANK-SCREEN-001
 * @level component
 * @req UX-CRASH-03[parrot-tv]
 * @bugfix @regression-proof
 * @why Chris (2026-12-17, #6909): no user is ever left on a blank screen. Parrot TV keeps its own page stack (no
 *   navigator), and nothing watched it: a section or a page drawing nothing (an album page whose read never drew, the
 *   lyrics with nothing to show) stayed black under the top bar until the user pressed Back. Now the shell's watchdog
 *   checks each section and page once it settles: a blank one is logged at ERROR by its route shape only (never the
 *   album id), says "this page couldn't be shown" and goes back to where the user came from, or Home.
 * @covers apps/parrot/mobile/src/tv/TvMainShell.tsx apps/parrot/mobile/src/tv/tvModel.ts
 */
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as LoggerModule from "@space/mobile-shell/logger";
import type { TvPages } from "./tvPages";

const T = "[PARROT-TV-NO-BLANK-SCREEN-001]";
const phase = (name: string, detail: unknown = {}) => console.info(`${T} phase=${name}`, JSON.stringify(detail));

const ctl = vi.hoisted(() => ({
  logs: [] as Array<{ level: string; scope: string; event: string; data?: Record<string, unknown> }>,
  pages: null as TvPages | null,
  homeBlank: false,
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
  BackHandler: { addEventListener: () => ({ remove: () => undefined }) },
}));
vi.mock("lucide-react-native", () => ({ ListMusic: () => null }));
vi.mock("../brand", () => ({ PARROT_TV_ICON: 7 }));
vi.mock("@space/mobile-shell/tv/TvProfiles", () => ({ TvProfilesView: (_: unknown) => null }));
vi.mock("./TvPlayerSky", () => ({ TvPlayerSky: ({ children }: { children?: React.ReactNode }) => <>{children}</> }));
vi.mock("@space/mobile-shell/tv/TvTopBar", () => ({ TvTopBar: (_: unknown) => null }));
vi.mock("@space/mobile-shell/unpaid-access-sign", () => ({ UnpaidAccessSign: (_: unknown) => null }));
vi.mock("@space/mobile-shell/tv/useTvMenuKey", () => ({ useTvMenuKeyHold: () => undefined }));
vi.mock("@space/mobile-shell/tv/tvScale", () => ({ useTvScale: () => 1 }));
vi.mock("../lib/profiles", () => ({ profileStore: { name: "store" } }));
vi.mock("../lib/library", () => ({ profileLibraryMoves: { name: "moves" } }));
vi.mock("../state/session", () => ({ useSession: () => ({ access: null }) }));
vi.mock("../state/notices", () => ({ useParrotNoticeHistory: () => null }));
vi.mock("@space/mobile-shell/render-boundary", () => ({ MobileRenderBoundary: ({ children }: { children?: React.ReactNode }) => <>{children}</> }));
vi.mock("./useTvRemoteKeys", () => ({ useTvRemoteKeys: () => undefined }));
vi.mock("../state/useKeepScreenOn", () => ({ useKeepScreenOn: () => undefined }));
vi.mock("../state/usePlay", () => ({ usePlayWith: () => ({}) }));
// Home hands the test the shell's page stack and shows a row; the pages stand in for ones that drew nothing.
vi.mock("./TvHomeSection", async () => {
  const { useTvPages } = await import("./tvPages");
  return {
    TvHomeSection: function TvHomeSection() {
      ctl.pages = useTvPages();
      return ctl.homeBlank ? null : React.createElement("Text", null, "Recently added");
    },
  };
});
vi.mock("./TvLibrarySection", () => ({ TvLibrarySection: function TvLibrarySection() { return React.createElement("Text", null, "Albums"); } }));
vi.mock("./TvPlaylistsSection", () => ({ TvPlaylistsSection: () => null }));
vi.mock("./TvSearchSection", () => ({ TvSearchSection: () => null }));
vi.mock("./TvSettingsSection", () => ({ TvSettingsSection: () => null }));
vi.mock("./TvAlbumPage", () => ({ TvAlbumPage: function TvAlbumPage(_: unknown) { return null; } }));
vi.mock("./TvArtistPage", () => ({ TvArtistPage: function TvArtistPage(_: unknown) { return React.createElement("Text", null, "Artist"); } }));
vi.mock("./TvNowPlayingPage", () => ({ TvNowPlayingPage: () => null }));
vi.mock("./TvLyricsPage", () => ({ TvLyricsPage: function TvLyricsPage() { return null; } }));
vi.mock("./TvQueuePage", () => ({ TvQueuePage: () => null }));
vi.mock("@space/mobile-shell/tv/TvFocusGuide", () => ({
  TvFocusGuide: function TvFocusGuide({ children }: { children?: React.ReactNode }) {
    return <>{children}</>;
  },
}));

import { listenScreenNotices, type ScreenNoticeKey } from "@space/mobile-shell/screen-notice-bus";
import { setScreenNodeSource } from "@space/mobile-shell/screen-watchdog";
import { testRendererScreenNode, type TestRendererJson } from "@space/mobile-shell/screen-probe";
import { TvMainShell } from "./TvMainShell";
import { TvAlbumPage } from "./TvAlbumPage";
import { TvArtistPage } from "./TvArtistPage";
import { TvLyricsPage } from "./TvLyricsPage";
import { TV_HOME_PATH, tvScreenParent, tvScreenPath, tvScreenShape } from "./tvModel";

/** Past the shared settle wait (SCREEN_SETTLE_MS, 5 s). */
const SETTLED_MS = 5_100;

let renderer: ReactTestRenderer | null = null;
let notices: ScreenNoticeKey[] = [];
let stopNotices: (() => void) | null = null;

const findRoot = (json: TestRendererJson | TestRendererJson[] | null, key: string): TestRendererJson | null => {
  if (!json) return null;
  if (Array.isArray(json)) {
    for (const child of json) {
      const found = findRoot(child, key);
      if (found) return found;
    }
    return null;
  }
  if (json.props.testID === `screen-root:${key}`) return json;
  for (const child of json.children ?? []) {
    if (typeof child === "string") continue;
    const found = findRoot(child, key);
    if (found) return found;
  }
  return null;
};
const has = (type: React.ElementType) => renderer!.root.findAllByType(type).length > 0;
const errors = () => ctl.logs.filter((line) => line.level === "error");
const settle = async () => {
  await act(async () => void vi.advanceTimersByTime(SETTLED_MS));
};

beforeEach(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  // The shell hands the focus to the layer shown after a push or a pop on the next frame.
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => setTimeout(run, 0));
  vi.stubGlobal("cancelAnimationFrame", (id: ReturnType<typeof setTimeout>) => clearTimeout(id));
  ctl.logs.length = 0;
  ctl.pages = null;
  ctl.homeBlank = false;
  notices = [];
  stopNotices = listenScreenNotices((key) => void notices.push(key));
  setScreenNodeSource((key) => {
    const root = findRoot(renderer!.toJSON() as TestRendererJson, key);
    return root ? testRendererScreenNode(root) : null;
  });
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  stopNotices?.();
  setScreenNodeSource(null);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const mountShell = async () => {
  await act(async () => {
    renderer = create(<TvMainShell />);
  });
};

describe("the TV's screens as paths (UX-CRASH-03)", () => {
  it("names a section by its id and a page by its kind, the page's id in the path only", () => {
    const album = tvScreenPath("home", { kind: "album", albumId: "al-1" });
    const section = tvScreenPath("library", null);
    phase("paths", { album, section });
    expect(album).toBe("/home/album:al-1");
    expect(section).toBe("/library");
    expect(tvScreenShape(album)).toBe("page/album");
    expect(tvScreenShape(tvScreenPath("playlists", { kind: "playlist", playlistId: "pl-1", name: "Mix" }))).toBe("page/playlist");
    expect(tvScreenShape(tvScreenPath("home", { kind: "nowPlaying" }))).toBe("page/nowPlaying");
    expect(tvScreenShape(section)).toBe("section/library");
    expect(tvScreenParent(album)).toBe("/home");
    expect(tvScreenParent(section)).toBe(TV_HOME_PATH);
    expect(tvScreenParent(TV_HOME_PATH)).toBeNull();
  });
});

describe("the blank-screen watchdog around Parrot TV's shell (UX-CRASH-03)", () => {
  it("logs a blank album page by its shape, says so, and goes back to the section it was opened from", async () => {
    phase("home shows its rows");
    await mountShell();
    await settle();
    expect(errors()).toEqual([]);
    phase("an album page that draws nothing");
    await act(async () => ctl.pages!.push({ kind: "album", albumId: "al-secret-id" }));
    expect(has(TvAlbumPage)).toBe(true);
    await settle();
    phase("state", { errors: errors(), notices });
    expect(errors().map((line) => line.event)).toEqual(["blank screen route=page-album restored=false"]);
    // The report (and every watchdog line) names the shape only; the shell's own page_push line is not a report.
    expect(JSON.stringify(ctl.logs.filter((line) => line.scope === "screen"))).not.toContain("al-secret-id");
    expect(notices).toEqual(["notify.screen.screenEmpty"]);
    expect(has(TvAlbumPage)).toBe(false);
  });

  it("goes back to the artist page under a blank album page, not all the way out", async () => {
    await mountShell();
    await settle();
    await act(async () => ctl.pages!.push({ kind: "artist", artistId: "ar-1", name: "Nova" }));
    await settle();
    expect(errors()).toEqual([]);
    await act(async () => ctl.pages!.push({ kind: "album", albumId: "al-1" }));
    await settle();
    phase("state", { errors: errors(), notices, artist: has(TvArtistPage), album: has(TvAlbumPage) });
    expect(errors().map((line) => line.event)).toEqual(["blank screen route=page-album restored=false"]);
    expect(has(TvAlbumPage)).toBe(false);
    expect(has(TvArtistPage)).toBe(true);
  });

  it("watches the full-screen pages too: blank lyrics close back to the section", async () => {
    await mountShell();
    await settle();
    await act(async () => ctl.pages!.push({ kind: "lyrics" }));
    await settle();
    phase("state", { errors: errors(), notices });
    expect(errors().map((line) => line.event)).toEqual(["blank screen route=page-lyrics restored=false"]);
    expect(notices).toEqual(["notify.screen.screenEmpty"]);
    expect(has(TvLyricsPage)).toBe(false);
  });

  it("reports a blank Home once and stays there: there is nowhere further back", async () => {
    ctl.homeBlank = true;
    await mountShell();
    await settle();
    phase("state", { errors: errors(), notices });
    expect(errors().map((line) => line.event)).toEqual(["blank screen route=section-home restored=false"]);
    expect(ctl.logs.some((line) => line.event === "screen.blank_nowhere_to_go")).toBe(true);
  });
});

/**
 * @test-id PARROT-MOBILE-NO-BLANK-SCREEN-001
 * @level component
 * @req UX-CRASH-02[parrot]
 * @req UX-CRASH-03[parrot]
 * @bugfix @regression-proof
 * @why Chris (2026-12-17, #6909): no user is ever left on a blank screen. On Parrot's phone app an album, artist or
 *   playlist deleted (here or on another device) left its page open with nothing under its title, a genre whose music
 *   was gone went back without a word, and nothing watched for a page drawing nothing. Now a page whose item is gone
 *   says so ("no longer in your library") and goes back, or Home when it is the first page, logged at INFO with the
 *   kind only; after the user's own Delete (the page already leaving) nothing fires twice; a playlist just made, not
 *   yet listed, is not "gone"; and the watchdog around the navigator logs a blank page at ERROR by its route shape
 *   only (never the album id), says "this page couldn't be shown" and pops back to the page below.
 * @covers apps/parrot/mobile/src/screens/subjectGone.tsx apps/parrot/mobile/src/navigation/ScreenLayout.tsx
 *   apps/parrot/mobile/src/navigation/screenSubjects.ts
 */
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as LoggerModule from "@space/mobile-shell/logger";

const T = "[PARROT-MOBILE-NO-BLANK-SCREEN-001]";
const phase = (name: string, detail: unknown = {}) => console.info(`${T} phase=${name}`, JSON.stringify(detail));

const ctl = vi.hoisted(() => ({
  logs: [] as Array<{ level: string; scope: string; event: string; data?: Record<string, unknown> }>,
  focused: true,
  navigation: null as unknown,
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
  Platform: { OS: "android", isTV: false },
  StyleSheet: { create: <T,>(styles: T) => styles, absoluteFill: {} },
  Text: "Text",
  View: "View",
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ctl.navigation,
  useIsFocused: () => ctl.focused,
}));
vi.mock("@space/mobile-shell/components", () => ({ MobileSkyScreenLayout: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@space/mobile-shell/unpaid-access-sign", () => ({ UnpaidScreenLayout: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@space/mobile-shell/render-boundary", () => ({ MobileRenderBoundary: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("../src/state/session", () => ({ useSession: () => ({ access: null }) }));

import { listenScreenNotices, type ScreenNoticeKey } from "@space/mobile-shell/screen-notice-bus";
import { setScreenNodeSource } from "@space/mobile-shell/screen-watchdog";
import { testRendererScreenNode, type TestRendererJson } from "@space/mobile-shell/screen-probe";
import { navigatorScreenPath, useNavigatorScreenWatchdog, type ScreenNavigator } from "@space/mobile-shell/navigator-screen-watchdog";
import { PlaylistGoneBack, SubjectGoneBack } from "../src/screens/subjectGone";
import { ScreenLayout } from "../src/navigation/ScreenLayout";
import { PARROT_SCREEN_SUBJECTS } from "../src/navigation/screenSubjects";

const h = React.createElement;

type FakeNavigation = { moves: string[]; back: boolean; canGoBack: () => boolean; goBack: () => void; reset: (state: unknown) => void };
const fakeNavigation = (back = true): FakeNavigation => {
  const navigation: FakeNavigation = {
    moves: [],
    back,
    canGoBack: () => navigation.back,
    goBack: () => void navigation.moves.push("back"),
    reset: (state) => void navigation.moves.push(`reset:${JSON.stringify(state)}`),
  };
  return navigation;
};

let renderer: ReactTestRenderer | null = null;
const mount = async (ui: React.ReactElement) => {
  await act(async () => {
    if (renderer) renderer.update(ui);
    else renderer = create(ui);
  });
};
let notices: ScreenNoticeKey[] = [];
let stopNotices: (() => void) | null = null;

beforeEach(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  ctl.logs.length = 0;
  ctl.focused = true;
  notices = [];
  stopNotices = listenScreenNotices((key) => void notices.push(key));
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  stopNotices?.();
  setScreenNodeSource(null);
  vi.useRealTimers();
});

describe("a page whose item is gone (UX-CRASH-02)", () => {
  it("says the album is no longer in the library and goes back, logged at INFO with the kind only", async () => {
    const navigation = fakeNavigation();
    ctl.navigation = navigation;
    phase("album page reads: not there");
    await mount(h(SubjectGoneBack, { gone: false, kind: "album", textKey: "notify.screen.albumGone" }));
    expect(navigation.moves).toEqual([]);
    await mount(h(SubjectGoneBack, { gone: true, kind: "album", textKey: "notify.screen.albumGone" }));
    phase("state", { moves: navigation.moves, notices });
    expect(notices).toEqual(["notify.screen.albumGone"]);
    expect(navigation.moves).toEqual(["back"]);
    expect(ctl.logs.filter((line) => line.event === "screen.subject_gone")).toEqual([
      { level: "info", scope: "screen", event: "screen.subject_gone", data: { kind: "album" } },
    ]);
    expect(ctl.logs.filter((line) => line.level === "error")).toEqual([]);
    phase("a later re-read: still gone, nothing fires twice");
    await mount(h(SubjectGoneBack, { gone: true, kind: "album", textKey: "notify.screen.albumGone" }));
    expect(navigation.moves).toEqual(["back"]);
  });

  it("goes Home when the gone page is the first one (opened from a link)", async () => {
    const navigation = fakeNavigation(false);
    ctl.navigation = navigation;
    await mount(h(SubjectGoneBack, { gone: true, kind: "artist", textKey: "notify.screen.artistGone" }));
    phase("state", { moves: navigation.moves, notices });
    expect(notices).toEqual(["notify.screen.artistGone"]);
    expect(navigation.moves).toEqual([`reset:${JSON.stringify({ index: 0, routes: [{ name: "Main" }] })}`]);
  });

  it("does nothing while the page is already leaving after the user's own Delete (not focused)", async () => {
    const navigation = fakeNavigation();
    ctl.navigation = navigation;
    ctl.focused = false;
    await mount(h(SubjectGoneBack, { gone: true, kind: "genre", textKey: "notify.screen.genreGone" }));
    phase("state", { moves: navigation.moves, notices });
    expect(navigation.moves).toEqual([]);
    expect(notices).toEqual([]);
  });

  it("leaves a playlist deleted elsewhere, but not one just made and not yet listed", async () => {
    const navigation = fakeNavigation();
    ctl.navigation = navigation;
    phase("a new playlist opens before the library lists it");
    await mount(h(PlaylistGoneBack, { listed: false, stored: true }));
    expect(navigation.moves).toEqual([]);
    phase("listed");
    await mount(h(PlaylistGoneBack, { listed: true, stored: true }));
    expect(navigation.moves).toEqual([]);
    phase("deleted on another device: no longer listed");
    await mount(h(PlaylistGoneBack, { listed: false, stored: true }));
    phase("state", { moves: navigation.moves, notices });
    expect(notices).toEqual(["notify.screen.playlistGone"]);
    expect(navigation.moves).toEqual(["back"]);
  });
});

describe("the blank-screen watchdog around the phone's navigator (UX-CRASH-03)", () => {
  const stack = () => {
    const actions: Array<{ type: string; payload?: object }> = [];
    const state = {
      index: 1,
      routes: [
        { key: "main-1", name: "Main" },
        { key: "album-1", name: "Album", params: { albumId: "al-secret-id" } },
      ],
    };
    const navigator: ScreenNavigator = {
      isReady: () => true,
      getRootState: () => state,
      dispatch: (action) => void actions.push(action),
      reset: () => void actions.push({ type: "RESET" }),
    };
    return { actions, state, navigator };
  };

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

  it("names each page by its subject so two albums are two screens", () => {
    const paths = [
      navigatorScreenPath({ key: "a", name: "Album", params: { albumId: "al-1" } }, PARROT_SCREEN_SUBJECTS),
      navigatorScreenPath({ key: "b", name: "Artist", params: { artistId: "ar-1", name: "Nova" } }, PARROT_SCREEN_SUBJECTS),
      navigatorScreenPath({ key: "c", name: "Playlist", params: { playlistId: "pl-1" } }, PARROT_SCREEN_SUBJECTS),
      navigatorScreenPath({ key: "d", name: "Genre", params: { path: ["electronic", "breakbeat"] } }, PARROT_SCREEN_SUBJECTS),
      navigatorScreenPath({ key: "e", name: "Main" }, PARROT_SCREEN_SUBJECTS),
    ];
    phase("paths", paths);
    expect(paths).toEqual(["/Album/al-1", "/Artist/ar-1", "/Playlist/pl-1", "/Genre/electronic.breakbeat", "/Main"]);
  });

  it("logs the blank album page by its shape, says so, and pops back to the tabs", async () => {
    vi.useFakeTimers();
    const { actions, state, navigator } = stack();
    const App = ({ routeKey, name, body }: { routeKey: string; name: string; body: React.ReactNode }) => {
      const sync = useNavigatorScreenWatchdog(navigator, PARROT_SCREEN_SUBJECTS, { settleMs: 100, stuckMs: 1_000 });
      React.useEffect(() => sync());
      return h(ScreenLayout, { route: { name, key: routeKey }, navigation: {} as never, children: body });
    };
    setScreenNodeSource((key) => {
      const root = findRoot(renderer!.toJSON() as TestRendererJson, key);
      return root ? testRendererScreenNode(root) : null;
    });
    phase("the tabs show content");
    state.index = 0;
    await mount(h(App, { routeKey: "main-1", name: "Main", body: h("Text", null, "Home") }));
    await act(async () => void vi.advanceTimersByTime(150));
    expect(ctl.logs.filter((line) => line.level === "error")).toEqual([]);
    phase("the album page draws nothing");
    state.index = 1;
    await mount(h(App, { routeKey: "album-1", name: "Album", body: null }));
    await act(async () => void vi.advanceTimersByTime(150));
    const errors = ctl.logs.filter((line) => line.level === "error");
    phase("state", { errors, actions, notices });
    expect(errors.map((line) => line.event)).toEqual(["blank screen route=album restored=false"]);
    expect(JSON.stringify(ctl.logs)).not.toContain("al-secret-id");
    expect(notices).toEqual(["notify.screen.screenEmpty"]);
    expect(actions).toEqual([{ type: "POP", payload: { count: 1 } }]);
  });
});

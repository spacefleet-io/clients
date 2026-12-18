/**
 * @test-id BADGER-MOBILE-NO-BLANK-SCREEN-001
 * @level component
 * @req UX-CRASH-02[badger-mobile]
 * @req UX-CRASH-03[badger-mobile]
 * @bugfix @regression-proof
 * @why Chris (2026-12-17, #6909): no user is ever left on a blank screen. On Badger's phone app a title deleted from
 *   the library left its details sheet on "could not load" with Retry forever (a read that answered "no such title"
 *   looked the same as a failed read), a playlist deleted on another device stayed open as an empty playlist, a
 *   playlist whose item read failed kept its spinner forever, and nothing watched for a screen drawing nothing. Now:
 *   a title or playlist that is gone shows its notice and goes back (INFO, never an error), and the watchdog around
 *   the navigator logs a blank screen at ERROR by its route shape only (no id), shows "this page couldn't be shown"
 *   and pops back to the screen below.
 * @covers apps/badger/mobile/src/lib/useMediaDetailsState.ts apps/badger/mobile/src/screens/PlaylistDetailScreen.tsx
 *   apps/badger/mobile/src/navigation/ScreenLayout.tsx apps/badger/mobile/src/navigation/screenSubjects.ts
 */
import React from "react";
import { act, create, type ReactTestRenderer, type ReactTestRendererJSON } from "react-test-renderer";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type * as I18nModule from "@space/mobile-shell/i18n";
import type * as LoggerModule from "@space/mobile-shell/logger";
import type { MediaDetails } from "@space/shared/libraryTypes";

const T = "[BADGER-MOBILE-NO-BLANK-SCREEN-001]";
const phase = (name: string) => console.info(`${T} phase: ${name}`);

const ctl = vi.hoisted(() => ({
  library: null as unknown,
  logs: [] as Array<{ level: string; scope: string; event: string; data?: Record<string, unknown> }>,
  route: { params: { playlistId: "pl-secret", title: "Road trip" } } as { params: Record<string, unknown> },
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
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: async () => null, setItem: async () => undefined, removeItem: async () => undefined },
}));
vi.mock("@space/mobile-shell/i18n", async (importOriginal) => {
  const actual = await importOriginal<typeof I18nModule>();
  return { ...actual, useTranslation: () => ({ t: actual.translate, i18n: { language: "en" } }) };
});
vi.mock("../../../../packages/mobile-shell/src/components/mobile-notice-toast", () => ({ MobileNoticeToast: "MobileNoticeToast" }));
vi.mock("@space/mobile-shell/components", () => ({
  MobileEmptyState: "MobileEmptyState",
  MobileIconButton: "MobileIconButton",
  MobileSkyScreenLayout: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@space/mobile-shell/unpaid-access-sign", () => ({ UnpaidScreenLayout: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@space/mobile-shell/render-boundary", () => ({ MobileRenderBoundary: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@space/mobile-shell/tv/tvScale", () => ({ useTvScale: () => 1 }));
vi.mock("@space/metadata-client/react", () => ({ useLocalizedOverview: () => null }));
vi.mock("../src/lib/useLocalizedShowDetails", () => ({ useLocalizedShowDetails: (details: unknown) => details }));
vi.mock("../src/lib/metadata/runtime", () => ({ fetchOverview: async () => null }));
vi.mock("../src/lib/playback/playStartWarm", () => ({ warmPlayStart: () => undefined }));
vi.mock("../src/store/auth", () => ({ useAuth: () => ({ token: "token", user: null }) }));
vi.mock("../src/store/library", () => ({
  useLibraryActions: () => ctl.library,
  useLibraryStatus: () => ctl.library,
  useLibraryData: () => ctl.library,
}));
vi.mock("../src/navigation/AppNavigator", () => ({}));
vi.mock("../src/components/PosterGrid", () => ({ PosterGrid: "PosterGrid" }));
vi.mock("@space/mobile-shell/pull-to-refresh", () => ({ usePullToRefresh: () => null }));
vi.mock("react-native-safe-area-context", () => ({ SafeAreaView: "SafeAreaView" }));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ctl.navigation,
  useRoute: () => ctl.route,
}));

import { initI18n } from "@space/mobile-shell/i18n";
import { MobileScreenNoticeHost } from "@space/mobile-shell/screen-notice";
import { setScreenNodeSource } from "@space/mobile-shell/screen-watchdog";
import { testRendererScreenNode, type TestRendererJson } from "@space/mobile-shell/screen-probe";
import { useNavigatorScreenWatchdog, type ScreenNavigator } from "@space/mobile-shell/navigator-screen-watchdog";
import { useMediaDetailsState } from "../src/lib/useMediaDetailsState";
import { PlaylistDetailScreen } from "../src/screens/PlaylistDetailScreen";
import { ScreenLayout } from "../src/navigation/ScreenLayout";
import { BADGER_SCREEN_SUBJECTS } from "../src/navigation/screenSubjects";

const h = React.createElement;

type FakeNavigation = {
  moves: string[];
  addListener: () => () => void;
  canGoBack: () => boolean;
  goBack: () => void;
  navigate: (name: string) => void;
  reset: () => void;
};

const fakeNavigation = (): FakeNavigation => {
  const moves: string[] = [];
  return {
    moves,
    addListener: () => () => undefined,
    canGoBack: () => true,
    goBack: () => moves.push("back"),
    navigate: (name: string) => moves.push(`navigate:${name}`),
    reset: () => moves.push("reset"),
  };
};

const movie = { id: "titanic", type: "movie", title: "Titanic", files: [], formats: [], trailers: [], cast: [], seasons: [], episodes: [] } as unknown as MediaDetails;

const detailsLibrary = (read: () => Promise<MediaDetails | null>) => ({
  getMediaDetails: read,
  getEpisodeResumeMap: async () => ({}),
  getTrackPrefs: async () => null,
  datasetStatus: { core: true, metadata: true, playback: true },
  awaitDatasetReady: async () => undefined,
});

const notices = (renderer: ReactTestRenderer) => renderer.root.findAllByType("MobileNoticeToast" as never).map((node) => node.props.title as string);

let renderer: ReactTestRenderer | null = null;
const mount = async (ui: React.ReactElement) => {
  await act(async () => {
    if (renderer) renderer.update(ui);
    else renderer = create(ui);
  });
};

beforeAll(async () => {
  await initI18n("en");
});
beforeEach(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  ctl.logs.length = 0;
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  setScreenNodeSource(null);
  vi.useRealTimers();
});

describe("a title that is gone (UX-CRASH-02)", () => {
  const Details = ({ navigation }: { navigation: FakeNavigation }) => {
    useMediaDetailsState("titanic-secret-id", navigation, "phone");
    return null;
  };

  it("shows 'no longer in your library' and goes back, logged at INFO with the kind only", async () => {
    const navigation = fakeNavigation();
    phase("the details read answers: no such title");
    ctl.library = detailsLibrary(async () => null);
    await mount(h(React.Fragment, null, h(MobileScreenNoticeHost), h(Details, { navigation })));
    console.info(`${T} state moves=${JSON.stringify(navigation.moves)} notices=${JSON.stringify(notices(renderer!))}`);
    expect(navigation.moves).toEqual(["back"]);
    expect(notices(renderer!)).toEqual(["This title is no longer in your library."]);
    expect(ctl.logs.filter((line) => line.event === "screen.subject_gone")).toEqual([
      { level: "info", scope: "screen", event: "screen.subject_gone", data: { kind: "title" } },
    ]);
    expect(JSON.stringify(ctl.logs.filter((line) => line.scope === "screen"))).not.toContain("titanic-secret-id");
  });

  it("keeps a failed read on 'could not load' with Retry: a failure is not a deleted title", async () => {
    const navigation = fakeNavigation();
    phase("the details read throws");
    ctl.library = detailsLibrary(async () => {
      throw new Error("db closed");
    });
    await mount(h(React.Fragment, null, h(MobileScreenNoticeHost), h(Details, { navigation })));
    expect(navigation.moves).toEqual([]);
    expect(notices(renderer!)).toEqual([]);
  });

  it("leaves when a sync removes the title while its page is open", async () => {
    const navigation = fakeNavigation();
    phase("the title is shown");
    ctl.library = detailsLibrary(async () => movie);
    await mount(h(Details, { navigation }));
    expect(navigation.moves).toEqual([]);
    phase("a sync hands out a reader without it");
    ctl.library = detailsLibrary(async () => null);
    await mount(h(Details, { navigation }));
    console.info(`${T} state moves=${JSON.stringify(navigation.moves)}`);
    expect(navigation.moves).toEqual(["back"]);
  });
});

describe("a playlist that is gone (UX-CRASH-02)", () => {
  const playlistLibrary = (playlists: Array<{ id: string }>, items: () => Promise<string[]>) => ({
    media: [],
    playlists,
    refresh: async () => undefined,
    listPlaylistItems: items,
  });

  it("leaves a playlist deleted elsewhere with its notice instead of showing it as an empty playlist", async () => {
    const navigation = fakeNavigation();
    ctl.navigation = navigation;
    phase("the playlist is open");
    ctl.library = playlistLibrary([{ id: "pl-secret" }], async () => ["a"]);
    await mount(h(React.Fragment, null, h(MobileScreenNoticeHost), h(PlaylistDetailScreen)));
    expect(navigation.moves).toEqual([]);
    phase("a sync removes it");
    ctl.library = playlistLibrary([], async () => []);
    await mount(h(React.Fragment, null, h(MobileScreenNoticeHost), h(PlaylistDetailScreen)));
    console.info(`${T} state moves=${JSON.stringify(navigation.moves)} notices=${JSON.stringify(notices(renderer!))}`);
    expect(navigation.moves).toEqual(["back"]);
    expect(notices(renderer!)).toEqual(["This playlist no longer exists."]);
    expect(ctl.logs.find((line) => line.event === "screen.subject_gone")?.data).toEqual({ kind: "playlist" });
  });

  it("stops the spinner when the playlist's items cannot be read", async () => {
    ctl.navigation = fakeNavigation();
    phase("the item read fails");
    ctl.library = playlistLibrary([{ id: "pl-secret" }], async () => {
      throw new Error("db closed");
    });
    await mount(h(PlaylistDetailScreen));
    const grid = renderer!.root.findByType("PosterGrid" as never);
    console.info(`${T} state loading=${String(grid.props.loading)}`);
    expect(grid.props.loading).toBe(false);
    expect(ctl.logs.some((line) => line.level === "error" && line.event === "playlist.items_failed")).toBe(true);
  });
});

describe("the blank-screen watchdog around the navigator (UX-CRASH-03)", () => {
  /** A stack navigator standing in for the container ref: Main, then a title's details. */
  const stack = () => {
    const actions: Array<{ type: string; payload?: object }> = [];
    const state = {
      index: 1,
      routes: [
        { key: "main-1", name: "Main" },
        { key: "details-1", name: "MediaDetails", params: { mediaId: "titanic-secret-id" } },
      ],
    };
    const navigator: ScreenNavigator = {
      isReady: () => true,
      getRootState: () => state,
      dispatch: (action) => actions.push(action),
      reset: () => actions.push({ type: "RESET" }),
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

  it("logs the blank details screen by its shape, says so, and pops back to Main", async () => {
    vi.useFakeTimers();
    const { actions, state, navigator } = stack();
    const App = ({ routeKey, name, body }: { routeKey: string; name: string; body: React.ReactNode }) => {
      const sync = useNavigatorScreenWatchdog(navigator, BADGER_SCREEN_SUBJECTS, { settleMs: 100, stuckMs: 1_000 });
      React.useEffect(() => sync());
      return h(
        React.Fragment,
        null,
        h(ScreenLayout, { route: { name, key: routeKey }, navigation: {} as never, children: body }),
        h(MobileScreenNoticeHost),
      );
    };
    setScreenNodeSource((key) => {
      const root = findRoot(renderer!.toJSON() as TestRendererJson, key);
      return root ? testRendererScreenNode(root) : null;
    });
    phase("Main shows content");
    state.index = 0;
    await mount(h(App, { routeKey: "main-1", name: "Main", body: h("Text", null, "Home") }));
    await act(async () => void vi.advanceTimersByTime(150));
    expect(ctl.logs.filter((line) => line.level === "error")).toEqual([]);
    phase("the details screen draws nothing");
    state.index = 1;
    await mount(h(App, { routeKey: "details-1", name: "MediaDetails", body: null }));
    await act(async () => void vi.advanceTimersByTime(150));
    const errors = ctl.logs.filter((line) => line.level === "error");
    console.info(`${T} state errors=${JSON.stringify(errors)} actions=${JSON.stringify(actions)}`);
    expect(errors.map((line) => line.event)).toEqual(["blank screen route=media-details restored=false"]);
    expect(JSON.stringify(errors)).not.toContain("titanic-secret-id");
    expect(notices(renderer!)).toEqual(["This page couldn’t be shown."]);
    expect(actions).toEqual([{ type: "POP", payload: { count: 1 } }]);
  });
});

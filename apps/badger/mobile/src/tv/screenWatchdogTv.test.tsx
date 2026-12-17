/**
 * @test-id BADGER-TV-NO-BLANK-SCREEN-001
 * @level component
 * @req UX-CRASH-03[badger-tv]
 * @bugfix @regression-proof
 * @why Chris (2026-12-17, #6909): no user is ever left on a blank screen. On Badger's TV app a screen above the shell
 *   (the title page) always draws the family's top bar, so a page whose body drew nothing still looked "drawn": the
 *   viewer was left on a bar over an empty sky, and nothing reported it. The watchdog around the TV stack reads each
 *   screen once it settles; the top bar is the app's chrome (never content), so a page with only the bar is blank: logged
 *   at ERROR by its route shape only, "This page couldn't be shown", and back to the screen below. A page still on its
 *   spinner for a minute is reported as stuck, and an open window (What's new) is never judged.
 * @covers apps/badger/mobile/src/navigation/ScreenLayout.tsx apps/badger/mobile/src/navigation/screenSubjects.ts
 *   apps/badger/mobile/src/tv/screens/TvWhatsNewWindow.tsx packages/mobile-shell/src/tv/TvTopBar.tsx
 */
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type * as LoggerModule from "@space/mobile-shell/logger";

const T = "[BADGER-TV-NO-BLANK-SCREEN-001]";
const phase = (name: string) => console.info(`${T} phase: ${name}`);

const ctl = vi.hoisted(() => {
  // Metro turns `require("../../assets/badger-icon.png")` into an image reference; plain node would parse the bytes as JS.
  const { extensions } = process.getBuiltinModule("node:module").createRequire(import.meta.url);
  extensions[".png"] = (m: { exports: unknown }) => {
    m.exports = 1;
  };
  return { logs: [] as Array<{ level: string; scope: string; event: string; data?: Record<string, unknown> }> };
});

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
vi.mock("./lib/tvRuntime", () => ({ IS_TV: true, routeAvailable: () => true }));
vi.mock("lucide-react-native", async () => (await import("../../tests/setup/lucideMock")).lucideStandIns());
vi.mock("@space/mobile-shell/profile-setup", () => ({
  UPDATE_FEATURES: {
    avatars: {
      titleKey: "profiles.whatsNew.avatars.title",
      textKey: "profiles.whatsNew.avatars.text",
      ctaKey: "profiles.whatsNew.avatars.cta",
      art: ["fox", "owl", "panda", "rocket", "octopus"],
    },
  },
}));
vi.mock("@space/mobile-shell/components", () => ({
  MobileSkyScreenLayout: ({ children }: { children: React.ReactNode }) => children,
  SkyCover: "SkyCover",
}));
vi.mock("../../../../../packages/mobile-shell/src/components/mobile-notice-toast", () => ({ MobileNoticeToast: "MobileNoticeToast" }));
vi.mock("@space/mobile-shell/unpaid-access-sign", () => ({ UnpaidScreenLayout: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@space/mobile-shell/render-boundary", () => ({ MobileRenderBoundary: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@space/mobile-shell/tv/TvFocusable", () => ({ TvFocusable: "TvFocusable", FOCUS_SCALE: 1.05 }));
vi.mock("@space/mobile-shell/tv/TvPillButton", () => ({ TvIconButton: "TvIconButton" }));
vi.mock("@space/mobile-shell/tv/useTvMenuKey", () => ({ useTvMenuKeyHold: () => undefined }));
vi.mock("@space/mobile-shell/profile-avatar", () => ({ ProfileAvatarImage: "ProfileAvatarImage" }));
vi.mock("../store/auth", () => ({ useAuth: () => ({ token: "token", user: null }) }));

import { initI18n } from "@space/mobile-shell/i18n";
import { MobileScreenNoticeHost } from "@space/mobile-shell/screen-notice";
import { setScreenNodeSource } from "@space/mobile-shell/screen-watchdog";
import { testRendererScreenNode, type TestRendererJson } from "@space/mobile-shell/screen-probe";
import { useNavigatorScreenWatchdog, type ScreenNavigator } from "@space/mobile-shell/navigator-screen-watchdog";
import { MobileMascotLoader } from "@space/mobile-shell/mascot-loader";
import { ScreenLayout } from "../navigation/ScreenLayout";
import { BADGER_SCREEN_SUBJECTS } from "../navigation/screenSubjects";
import { BadgerTvTopBar } from "./ui/BadgerTvTopBar";
import { TvWhatsNewWindow } from "./screens/TvWhatsNewWindow";

const SETTLE = 100;
const STUCK = 1_000;

/** The TV stack standing in for the container ref: the shell (Main), then one title's page. */
const stack = () => {
  const actions: Array<{ type: string; payload?: object }> = [];
  const state = {
    index: 0,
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

let renderer: ReactTestRenderer | null = null;
const mount = async (ui: React.ReactElement) => {
  await act(async () => {
    if (renderer) renderer.update(ui);
    else renderer = create(ui);
  });
};
const notices = () => renderer!.root.findAllByType("MobileNoticeToast" as never).map((node) => node.props.title as string);
const errors = () => ctl.logs.filter((line) => line.level === "error");

/** The app around the stack: the focused route's screen (in the real ScreenLayout), the notice host, a window. */
const tvApp = (navigator: ScreenNavigator) => {
  const App = ({ routeKey, name, body, window }: { routeKey: string; name: string; body: React.ReactNode; window?: boolean }) => {
    const sync = useNavigatorScreenWatchdog(navigator, BADGER_SCREEN_SUBJECTS, { settleMs: SETTLE, stuckMs: STUCK });
    React.useEffect(() => sync());
    return (
      <>
        <ScreenLayout route={{ name, key: routeKey }} navigation={{} as never}>
          {body}
        </ScreenLayout>
        {window ? <TvWhatsNewWindow feature="avatars" profileName="Chris" onChoose={() => undefined} onLater={() => undefined} /> : null}
        <MobileScreenNoticeHost />
      </>
    );
  };
  return App;
};

const topBar = <BadgerTvTopBar active="home" onSelect={() => undefined} />;

beforeAll(async () => {
  await initI18n("en");
});
beforeEach(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  ctl.logs.length = 0;
  vi.useFakeTimers();
  setScreenNodeSource((key) => {
    const root = findRoot(renderer!.toJSON() as TestRendererJson, key);
    return root ? testRendererScreenNode(root) : null;
  });
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  setScreenNodeSource(null);
  vi.useRealTimers();
});

describe("the blank-screen watchdog on Badger TV (UX-CRASH-03)", () => {
  it("counts the top bar as chrome: a title page with only the bar is blank, reported, and left for the shell", async () => {
    const { actions, state, navigator } = stack();
    const App = tvApp(navigator);
    phase("the shell shows its bar and a row");
    await mount(<App routeKey="main-1" name="Main" body={<>{topBar}<Text>Continue watching</Text></>} />);
    await act(async () => void vi.advanceTimersByTime(SETTLE + 50));
    expect(errors()).toEqual([]);
    phase("the title page draws its bar and nothing else");
    state.index = 1;
    await mount(<App routeKey="details-1" name="MediaDetails" body={topBar} />);
    await act(async () => void vi.advanceTimersByTime(SETTLE + 50));
    console.info(`${T} state errors=${JSON.stringify(errors())} actions=${JSON.stringify(actions)} notices=${JSON.stringify(notices())}`);
    expect(errors().map((line) => line.event)).toEqual(["blank screen route=media-details restored=false"]);
    expect(JSON.stringify(ctl.logs)).not.toContain("titanic-secret-id");
    expect(notices()).toEqual(["This page couldn’t be shown."]);
    expect(actions).toEqual([{ type: "POP", payload: { count: 1 } }]);
  });

  it("reports a title page still on its loader after the stuck time as stuck-loading", async () => {
    const { actions, state, navigator } = stack();
    const App = tvApp(navigator);
    state.index = 1;
    phase("the title page shows its bar and the mascot loader, forever");
    await mount(<App routeKey="details-1" name="MediaDetails" body={<>{topBar}<MobileMascotLoader app="badger" source={1} /></>} />);
    await act(async () => void vi.advanceTimersByTime(SETTLE + 50));
    expect(errors()).toEqual([]);
    await act(async () => void vi.advanceTimersByTime(STUCK));
    console.info(`${T} state errors=${JSON.stringify(errors())} actions=${JSON.stringify(actions)}`);
    expect(errors().map((line) => line.event)).toEqual(["stuck loading route=media-details restored=false"]);
    expect(actions).toEqual([{ type: "POP", payload: { count: 1 } }]);
  });

  it("never judges the screen under the What's new window", async () => {
    const { actions, state, navigator } = stack();
    const App = tvApp(navigator);
    state.index = 1;
    phase("an empty page under the update window");
    await mount(<App routeKey="details-1" name="MediaDetails" body={null} window />);
    await act(async () => void vi.advanceTimersByTime(SETTLE + STUCK + 50));
    console.info(`${T} state errors=${JSON.stringify(errors())} actions=${JSON.stringify(actions)}`);
    expect(errors()).toEqual([]);
    expect(actions).toEqual([]);
  });
});

const Text = ({ children }: { children: React.ReactNode }) => React.createElement("Text", null, children);

/**
 * @test-id BADGER-MOBILE-APP-STORE-MOVE-001
 * @level unit
 * @req REL-MOB-10[badger-mobile]
 * @why Badger is on the App Store since 2026-12-11 and since 2026-12-12 new iPhone builds reach only the internal
 *   TestFlight testers (REL-MOB-05/06), so a public-link TestFlight install stays on its last build. Chris 2026-12-13:
 *   those users get the message. Badger's phone shell has its own notice line (new device, offline, founder); this
 *   pins that the "Badger is now on the App Store" notice joins it on an iPhone TestFlight build only, that tapping it
 *   opens Badger's App Store page, and that opened or closed it stays away on the next start. Real screen, real queue,
 *   real `app-store-move` module; the native app info, the device's storage and the frame are stand-ins.
 * @covers apps/badger/mobile/src/screens/MainShellScreen.tsx
 */
import { createElement, type ReactNode } from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { initI18n } from "@space/mobile-shell/i18n";
import type * as I18nModule from "@space/mobile-shell/i18n";
import type * as AppInfoModule from "@space/mobile-media-proxy/app-info";
import { APP_STORE_MOVE_DISMISSED_KEY } from "@space/mobile-shell/app-store-move";
import { MainShellScreen } from "../src/screens/MainShellScreen";

const state = vi.hoisted(() => ({
  distribution: "testflight" as "testflight" | "appstore" | undefined,
  storage: {} as Record<string, string>,
  opened: [] as string[],
}));

vi.mock("react-native", async () => {
  // vi.mock factories are hoisted above static imports, so the shared fake loads here.
  const base = (await import("./setup/reactNativeMock")).reactNativeBase();
  const host = (name: string) => (props: { children?: ReactNode }) => createElement(name, props, props.children);
  return {
    ...base,
    View: host("View"),
    Text: host("Text"),
    Pressable: host("Pressable"),
    AppState: { addEventListener: () => ({ remove: () => undefined }) },
    Platform: { ...(base.Platform as Record<string, unknown>), OS: "ios", isTV: false },
    Linking: {
      ...(base.Linking as Record<string, unknown>),
      openURL: async (url: string) => {
        state.opened.push(url);
      },
    },
  };
});
vi.mock("@space/mobile-media-proxy/app-info", async (importOriginal) => ({
  ...(await importOriginal<typeof AppInfoModule>()),
  nativeAppInfo: () => (state.distribution ? { appleDistribution: state.distribution } : {}),
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: async (key: string) => state.storage[key] ?? null,
    setItem: async (key: string, value: string) => {
      state.storage[key] = value;
    },
  },
}));
vi.mock("@space/mobile-shell/i18n", async (importOriginal) => {
  const actual = await importOriginal<typeof I18nModule>();
  return { ...actual, useTranslation: () => ({ t: actual.translate, i18n: { language: actual.getCurrentLanguage() } }) };
});
vi.mock("@react-navigation/native", () => ({ useIsFocused: () => true, useNavigation: () => ({ navigate: () => undefined }) }));
vi.mock("@space/mobile-shell/account-news", () => ({ useAccountNews: () => undefined }));
// The founder watch talks to the API; here it never has a notice.
vi.mock("@space/mobile-shell/founder", () => ({ founderWatch: { noticeSeen: async () => undefined }, useFounderWatch: () => undefined }));
vi.mock("lucide-react-native", () => ({ Home: "Icon", LibraryBig: "Icon", ListVideo: "Icon", Search: "Icon", Settings: "Icon" }));
vi.mock("@space/mobile-shell/components", () => {
  const passthrough = (props: { children?: ReactNode }) => createElement("Region", null, props.children);
  return {
    MobileShellFrame: (props: { activeTab: string; overlay?: ReactNode; children: (tabId: string) => ReactNode }) =>
      createElement("Frame", null, props.overlay ? createElement("OverlaySlot", null, props.overlay) : null),
    // The real card and its texts are MOBILE-SHELL-APP-STORE-MOVE-001's; here only that the shell shows it and what a tap does.
    MobileAppStoreMoveNotice: (props: Record<string, unknown>) => createElement("AppStoreMoveNotice", props),
    MobileNoticeToast: (props: Record<string, unknown>) => createElement("NoticeToast", props),
    MobileOfflineIndicator: () => null,
    MobileSyncIndicator: () => null,
    SkyCover: passthrough,
    SkyRegion: passthrough,
  };
});
vi.mock("../src/store/auth", () => ({ useAuth: () => ({ token: "tok-b", user: null }) }));
vi.mock("../src/store/library", () => ({
  useLibraryData: () => ({ media: [] }),
  useLibraryStatus: () => ({ loadStatus: { kind: "ready" }, syncState: { kind: "idle" }, reload: () => undefined, refresh: async () => undefined }),
}));
vi.mock("../src/lib/pairing/deviceWatch", () => ({ checkForNewDevices: async () => [], markDeviceSeen: async () => undefined }));
vi.mock("../src/screens/HomeScreen", () => ({ HomeScreen: () => null }));
vi.mock("../src/screens/LibraryScreen", () => ({ LibraryScreen: () => null }));
vi.mock("../src/components/PlaylistsPanel", () => ({ PlaylistsPanel: () => null }));
vi.mock("../src/components/PhoneSearch", () => ({ PhoneSearch: () => null }));
// The real sign loads native modules plain node cannot load; this account is not unpaid anyway.
vi.mock("@space/mobile-shell/unpaid-access-sign", () => ({ UnpaidAccessSign: () => null }));
vi.mock("../src/screens/SettingsScreen", () => ({ SettingsScreen: () => null }));
vi.mock("@space/mobile-shell/notice-bell", () => ({ MobileNoticeBell: () => null }));

const log = (step: string, detail: unknown) => console.info(`[BADGER-MOBILE-APP-STORE-MOVE-001] ${step}`, JSON.stringify(detail));
const isType = (type: string) => (n: ReactTestInstance) => (n.type as unknown) === type;
const notice = (tree: ReactTestRenderer) => tree.root.findAll(isType("AppStoreMoveNotice"));

const mounted: ReactTestRenderer[] = [];
const render = async () => {
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(createElement(MainShellScreen));
  });
  mounted.push(tree);
  return tree;
};

describe("Badger's phone: 'Badger is now on the App Store' on a TestFlight build (REL-MOB-10)", () => {
  beforeAll(async () => {
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
    await initI18n("en");
  });
  beforeEach(() => {
    state.distribution = "testflight";
    state.storage = {};
    state.opened = [];
  });
  afterEach(() => {
    act(() => mounted.splice(0).forEach((tree) => tree.unmount()));
  });

  it("shows it in the shell's notice slot; a tap opens Badger's App Store page and it stays away next start", async () => {
    const tree = await render();
    log("testflight: notices", notice(tree).length);
    expect(notice(tree)).toHaveLength(1);
    await act(async () => (notice(tree)[0].props.onOpen as () => void)());
    log("after tap", { opened: state.opened, storage: state.storage, notices: notice(tree).length });
    expect(state.opened).toEqual(["itms-apps://apps.apple.com/app/id6834213191"]);
    expect(notice(tree)).toHaveLength(0);
    expect(state.storage[APP_STORE_MOVE_DISMISSED_KEY]).toBeTruthy();

    const next = await render();
    log("next start: notices", notice(next).length);
    expect(notice(next)).toHaveLength(0);
  });

  it("the cross closes it for good without opening the App Store", async () => {
    const tree = await render();
    await act(async () => (notice(tree)[0].props.onClose as () => void)());
    log("after close", { opened: state.opened, storage: state.storage });
    expect(state.opened).toEqual([]);
    expect(state.storage[APP_STORE_MOVE_DISMISSED_KEY]).toBeTruthy();
  });

  it.each([["appstore"], [undefined]] as const)("a %s build never shows it", async (distribution) => {
    state.distribution = distribution;
    const tree = await render();
    log(`${distribution}: notices`, notice(tree).length);
    expect(notice(tree)).toHaveLength(0);
  });
});

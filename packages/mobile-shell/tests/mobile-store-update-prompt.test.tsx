/**
 * @test-id MOBILE-SHELL-STORE-UPDATE-PROMPT-001
 * @level unit
 * @why Chris (2026-12-26) had to search the Apple TV's App Store by hand to learn that Badger had an update. A store
 *   install offers a newer store version by itself and opens the store's page; it never does so over playback, for an
 *   install no store manages, or again within a day of "Later".
 * @req REL-UPD-09[badger-mobile,badger-tv,parrot]
 */
import React from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const device = vi.hoisted(() => ({
  platform: { OS: "ios", isTV: true },
  installed: "0.1.224" as string | null,
  kind: "appstore",
  storeOpens: true,
  forcedUpdate: null as object | null,
  opened: [] as string[],
  onAppState: null as ((state: string) => void) | null,
  onBack: null as (() => boolean) | null,
  memory: new Map<string, string>(),
}));
const getLatestStoreVersion = vi.hoisted(() => vi.fn());
vi.mock("react-native", () => ({
  Platform: device.platform,
  Modal: "Modal",
  TVFocusGuideView: "TVFocusGuideView",
  TVEventControl: undefined,
  BackHandler: {
    addEventListener: (_event: string, listener: () => boolean) => {
      device.onBack = listener;
      return {
        remove: () => {
          if (device.onBack === listener) device.onBack = null;
        },
      };
    },
  },
  StyleSheet: { create: <T,>(styles: T) => styles },
  Text: "Text",
  View: "View",
  useWindowDimensions: () => ({ width: 1920, height: 1080 }),
  AppState: {
    addEventListener: (_event: string, listener: (state: string) => void) => {
      device.onAppState = listener;
      return { remove: () => (device.onAppState = null) };
    },
  },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: async (key: string) => device.memory.get(key) ?? null,
    setItem: async (key: string, value: string) => void device.memory.set(key, value),
  },
}));
vi.mock("@space/mobile-media-proxy/app-info", () => ({
  nativeAppInfo: () => ({ version: device.installed, installer: null }),
  mobileClientPlatform: (platform: { OS: string; isTV: boolean }) =>
    platform.OS === "ios" ? (platform.isTV ? "tvos" : "ios") : platform.isTV ? "android-tv" : "android",
}));
vi.mock("@space/shared/api", () => ({ getLatestStoreVersion }));
vi.mock("@space/shared/appVersion", async (original) => ({
  ...(await original<object>()),
  getAppUpdateRequired: () => device.forcedUpdate,
}));
vi.mock("../src/updateSource", () => ({
  deviceUpdateSource: () => ({ kind: device.kind, url: "store:", viaInstaller: false }),
  openUpdateSource: async (source: { kind: string }) => {
    device.opened.push(source.kind);
    return device.storeOpens;
  },
}));
vi.mock("../src/components/mobile-render-boundary", () => ({
  MobileRenderBoundary: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("../src/components/mobile-button-face", () => ({ MobileButtonFace: "MobileButtonFace" }));
vi.mock("../src/theme", () => ({
  useMobileShellTheme: () => ({
    colors: { surface: "#111", border: "#444", text: "#fff", textMuted: "#999" },
    font: { family: { sans: "Sans", display: "Display" } },
  }),
}));
vi.mock("../src/i18n", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, string>) => [key, values?.app, values?.version].filter(Boolean).join(" "),
    i18n: { language: "en" },
  }),
}));

import { MobileStoreUpdatePrompt } from "../src/components/mobile-store-update-prompt";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
let playing = false;
const isPlaying = () => playing;
let renderer: ReactTestRenderer | null = null;

const byId = (id: string): ReactTestInstance | undefined =>
  renderer!.root.findAll((node) => node.props.testID === id && typeof node.type === "string")[0];
const isOpen = () => byId("store-update-prompt") !== undefined;
const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(0)));
const launch = async () => {
  act(() => renderer?.unmount());
  act(() => {
    renderer = create(<MobileStoreUpdatePrompt app="badger" isPlaying={isPlaying} />);
  });
  await settle();
};
const comeBackAfter = async (ms: number) => {
  vi.setSystemTime(Date.now() + ms);
  act(() => device.onAppState?.("active"));
  await settle();
};
const press = async (id: string) => {
  act(() => byId(id)!.props.onPress());
  await settle();
};

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-27T10:00:00Z") });
  Object.assign(device.platform, { OS: "ios", isTV: true });
  Object.assign(device, { installed: "0.1.224", kind: "appstore", storeOpens: true, forcedUpdate: null, opened: [] });
  device.memory.clear();
  playing = false;
  getLatestStoreVersion.mockReset().mockResolvedValue({ version: "0.1.230" });
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  vi.useRealTimers();
});

describe("REL-UPD-09: a store install offers the store's newer version", () => {
  it.each([
    ["ios", true, "appstore", "tvos"],
    ["ios", false, "appstore", "ios"],
    ["android", true, "play", "android-tv"],
    ["android", false, "play", "android"],
  ])("at launch on %s (TV: %s), and Update opens the store", async (OS, isTV, kind, platform) => {
    Object.assign(device.platform, { OS, isTV });
    device.kind = kind;
    await launch();
    expect(getLatestStoreVersion).toHaveBeenCalledWith("badger", platform);
    expect(byId("store-update-body")!.children.join("")).toBe("appUpdate.offer.body Badger 0.1.230");
    expect(byId("store-update-open")!.props.hasTVPreferredFocus).toBe(true);
    await press("store-update-open");
    expect(device.opened).toEqual([kind]);
    expect(isOpen()).toBe(false);
  });

  it.each([["0.1.224"], ["0.1.99"], [null]])("stays silent when the store has %s", async (version) => {
    getLatestStoreVersion.mockResolvedValue({ version });
    await launch();
    expect(getLatestStoreVersion).toHaveBeenCalledTimes(1);
    expect(isOpen()).toBe(false);
  });

  it.each(["apk", "fdroid", "obtainium", "amazon", "store", "unknown"])("asks nothing for an install from: %s", async (kind) => {
    device.kind = kind;
    await launch();
    expect(getLatestStoreVersion).not.toHaveBeenCalled();
    expect(isOpen()).toBe(false);
  });

  it("asks nothing when the build does not know its own version", async () => {
    device.installed = null;
    await launch();
    expect(getLatestStoreVersion).not.toHaveBeenCalled();
  });

  it.each(["button", "back"])("Later (%s) holds the question for a day, restarts included", async (how) => {
    await launch();
    if (how === "button") await press("store-update-later");
    else {
      act(() => {
        if (device.platform.isTV) expect(device.onBack?.()).toBe(true);
        else renderer!.root.findByType("Modal" as never).props.onRequestClose();
      });
      await settle();
    }
    expect(isOpen()).toBe(false);
    await launch();
    expect(isOpen()).toBe(false);
    await comeBackAfter(23 * HOUR_MS);
    expect(isOpen()).toBe(false);
    await comeBackAfter(HOUR_MS);
    expect(isOpen()).toBe(true);
  });

  it("checks again on return after 15 minutes and periodically every 15 minutes while open", async () => {
    getLatestStoreVersion.mockResolvedValue({ version: "0.1.224" });
    await launch();
    await comeBackAfter(14 * MINUTE_MS);
    expect(getLatestStoreVersion).toHaveBeenCalledTimes(1);
    getLatestStoreVersion.mockResolvedValue({ version: "0.1.230" });
    await comeBackAfter(MINUTE_MS);
    expect(isOpen()).toBe(true);
  });

  it("checks periodically every 15 minutes while staying open in the foreground", async () => {
    getLatestStoreVersion.mockResolvedValue({ version: "0.1.224" });
    await launch();
    expect(getLatestStoreVersion).toHaveBeenCalledTimes(1);
    getLatestStoreVersion.mockResolvedValue({ version: "0.1.230" });
    await act(async () => void (await vi.advanceTimersByTimeAsync(15 * MINUTE_MS)));
    expect(getLatestStoreVersion).toHaveBeenCalledTimes(2);
    expect(isOpen()).toBe(true);
  });

  it("never opens over playback and asks at the next return instead", async () => {
    playing = true;
    await launch();
    expect(isOpen()).toBe(false);
    playing = false;
    await comeBackAfter(HOUR_MS);
    expect(isOpen()).toBe(true);
  });

  it("leaves the update-required screen alone", async () => {
    device.forcedUpdate = {};
    await launch();
    expect(isOpen()).toBe(false);
  });

  it("a failed check is silent and is tried again at the next return", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    getLatestStoreVersion.mockRejectedValueOnce(new Error("offline"));
    await launch();
    expect(isOpen()).toBe(false);
    await comeBackAfter(HOUR_MS);
    expect(isOpen()).toBe(true);
  });

  it("says where to update when the store does not open", async () => {
    device.storeOpens = false;
    await launch();
    await press("store-update-open");
    expect(byId("store-update-body")!.children.join("")).toContain("appUpdate.how.appstore Badger");
  });
});

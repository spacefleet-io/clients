/**
 * @test-id BADGER-TV-SHARED-SCALE-001
 * @level component
 * @bugfix @regression-proof
 * @req UX-TV-13[badger-tv]
 * @why Badger's own components that the phone and the TV both show (loading screens, the "Preparing playback…" window,
 *   section headers, switch rows, the player's subtitle panel, the "update Badger" screen) are sized for a 960x540
 *   TV. Apple TV reports 1920x1080 points for the same screen, so they were drawn at half size there (#8003). Each is
 *   drawn in both windows: Apple TV's has to be Android TV's with every length doubled.
 * @covers apps/badger/mobile/src/components/LaunchingMascot.tsx apps/badger/mobile/src/components/LoadingModalProvider.tsx
 *   apps/badger/mobile/src/components/SectionHeader.tsx apps/badger/mobile/src/components/SettingsRows.tsx
 *   apps/badger/mobile/src/components/SubtitleFetchPanel.tsx apps/badger/mobile/src/navigation/AppLoadingScreen.tsx
 *   apps/badger/mobile/src/screens/LibraryFormatTooNewScreen.tsx
 */
import React, { useEffect } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { initI18n } from "@space/mobile-shell/i18n";
import type { SubtitleFetchFlowInput } from "@space/shared/subtitleFetchFlow";
import { ANDROID_TV_WINDOW, APPLE_TV_WINDOW, countLengths, drawnTree, twiceTree, unsizedTexts } from "../../../../../packages/mobile-shell/tests/tv-scale-kit";
import { LaunchingMascot } from "../components/LaunchingMascot";
import { LoadingModalProvider, useLoadingModal } from "../components/LoadingModalProvider";
import { SectionHeader } from "../components/SectionHeader";
import { SwitchRow } from "../components/SettingsRows";
import { SubtitleFetchPanel } from "../components/SubtitleFetchPanel";
import { AppLoadingScreen } from "../navigation/AppLoadingScreen";
import { LibraryFormatTooNewScreen } from "../screens/LibraryFormatTooNewScreen";

const screen = vi.hoisted(() => {
  // Metro turns `require("../assets/mascot.webp")` into an image reference; plain node would parse the bytes as JS.
  const { extensions } = process.getBuiltinModule("node:module").createRequire(import.meta.url);
  extensions[".webp"] = (m: { exports: unknown }) => {
    m.exports = 1;
  };
  return { window: { width: 960, height: 540 } };
});

vi.mock("react-native", async () => ({
  ...(await import("../../tests/setup/reactNativeMock")).reactNativeBase(),
  Platform: { isTV: true, OS: "android", constants: {}, select: (o: Record<string, unknown>) => o.android ?? o.default },
  useWindowDimensions: () => screen.window,
}));
vi.mock("react-native-svg", () => ({ default: "Svg", Circle: "Circle", Defs: "Defs", Ellipse: "Ellipse", G: "G", LinearGradient: "LinearGradient", Path: "Path", RadialGradient: "RadialGradient", Rect: "Rect", Stop: "Stop" }));
vi.mock("react-native-safe-area-context", () => ({ SafeAreaView: "SafeAreaView", useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock("lucide-react-native", () => ({ Check: "Check", ChevronRight: "ChevronRight" }));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: async () => null, setItem: async () => undefined, removeItem: async () => undefined },
}));
vi.mock("@space/mobile-shell/theme", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@space/mobile-shell/theme")>();
  return { ...actual, useMobileShellTheme: () => actual.mergeMobileShellTheme(null) };
});
vi.mock("@space/mobile-shell/i18n", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@space/mobile-shell/i18n")>();
  return { ...actual, useTranslation: () => ({ t: actual.translate, i18n: { language: "en" } }) };
});
// Scaled on their own, in mobile-shell's test of the same name.
vi.mock("@space/mobile-shell/components", () => ({ MobileScreen: "MobileScreen", SkyCover: "SkyCover" }));
vi.mock("@space/mobile-shell/update-required", () => ({ UpdateSourceHow: "UpdateSourceHow" }));
// Phone only, imported next to the switch row.
vi.mock("@space/mobile-shell/bottom-sheet", () => ({ MobileSheetScrollView: "MobileSheetScrollView" }));
vi.mock("../components/BottomSheet", () => ({ BottomSheet: "BottomSheet" }));
vi.mock("../components/usePickerSheet", () => ({ usePickerSheet: () => ({}) }));
vi.mock("../components/Panel", () => ({ panelCardStyle: {} }));
vi.mock("../components/PosterCard", () => ({ RIPPLE: {} }));

const T = "[BADGER-TV-SHARED-SCALE-001]";
const noop = () => undefined;
const never = () => new Promise<never>(noop);
const subtitles: SubtitleFetchFlowInput = { uiLanguage: "en", existingTracks: [], search: never, store: never, replace: never };

const Preparing = () => {
  const { showLoading } = useLoadingModal();
  useEffect(() => void showLoading({ title: "Preparing playback…", subtitle: "Blue Harbour" }), [showLoading]);
  return null;
};

const cases: Array<[string, () => React.ReactElement]> = [
  ["the app's loading screen", () => <AppLoadingScreen label="Opening your library…" />],
  ["the player's waiting badger", () => <LaunchingMascot>{null}</LaunchingMascot>],
  ["the Preparing playback window", () => <LoadingModalProvider><Preparing /></LoadingModalProvider>],
  ["a section header", () => <SectionHeader title="Reset key" subtitle="Change the key of this library" />],
  ["a switch row", () => <SwitchRow title="Use mobile data" description="Keep going without Wi-Fi" value onValueChange={noop} />],
  ["the subtitle panel, offline", () => <SubtitleFetchPanel input={subtitles} offline onClose={noop} />],
  ["the subtitle panel, searching", () => <SubtitleFetchPanel input={subtitles} offline={false} onClose={noop} />],
  ["the update Badger screen", () => <LibraryFormatTooNewScreen />],
];

let renderer: ReactTestRenderer | null = null;
const draw = async (element: React.ReactElement, window: { width: number; height: number }) => {
  screen.window = window;
  await act(async () => {
    renderer = create(element);
  });
  const tree = drawnTree(renderer!);
  act(() => renderer?.unmount());
  renderer = null;
  return tree;
};

describe("Badger's shared components on Apple TV (UX-TV-13)", () => {
  beforeAll(async () => {
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
    // The mascot's pose follows the clock: both windows have to be drawn at the same instant.
    vi.useFakeTimers({ toFake: ["Date", "performance"], now: Date.UTC(2026, 11, 1) });
    await initI18n("en");
  });
  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = null;
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  it.each(cases)("draws %s at twice Android TV's sizes", async (name, element) => {
    const androidTv = await draw(element(), ANDROID_TV_WINDOW);
    const appleTv = await draw(element(), APPLE_TV_WINDOW);
    const lengths = countLengths(androidTv);
    console.info(`${T} phase=drawn`, JSON.stringify({ name, lengths, unsized: unsizedTexts(androidTv) }));
    expect(lengths).toBeGreaterThan(0);
    expect(unsizedTexts(androidTv)).toEqual([]);
    expect(appleTv).toEqual(twiceTree(androidTv));
  });
});

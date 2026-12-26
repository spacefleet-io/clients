/**
 * @test-id MOBILE-SHELL-SETUP-STEP-HARDWARE-BACK-001
 * @level unit
 * @bugfix @regression-proof
 * @why Testers Community (Google Play closed test, relayed by Main 2026-12-03): "Pressing the Android back button on
 *   the 'Enter your media library key' screen exits the app instead of going back to the previous screen." The phone
 *   setup draws one screen at a time from state, with no navigator history, and no phone setup step listened to
 *   Android's Back, so Android closed the app. Chris approved the fix (2026-12-03): on every phone setup screen,
 *   Android's Back does what the screen's Back pill does (the key step's goes back to the sign-in). A screen with no
 *   Back pill leaves Android's Back alone; the TV setup is untouched.
 */
// @req UX-SETUP-11[badger-mobile,parrot]
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

const platform = vi.hoisted(() => ({ isTV: false }));
const back = vi.hoisted(() => {
  const listeners: Array<() => boolean | null | undefined> = [];
  return {
    listeners,
    // Android calls the newest listener first and stops at the first that returns true; none true closes the app.
    press: () => {
      for (const listener of [...listeners].reverse()) if (listener()) return true;
      return false;
    },
  };
});
vi.mock("react-native", () => ({
  Platform: platform,
  ActivityIndicator: "ActivityIndicator",
  BackHandler: {
    addEventListener: (event: string, listener: () => boolean | null | undefined) => {
      if (event === "hardwareBackPress") back.listeners.push(listener);
      return { remove: () => back.listeners.splice(back.listeners.indexOf(listener), 1) };
    },
  },
  Image: "Image",
  Modal: "Modal",
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  StyleSheet: { create: <T extends Record<string, unknown>>(styles: T) => styles, hairlineWidth: 1 },
  Text: "Text",
  View: "View",
  useWindowDimensions: () => ({ width: 960, height: 540 }),
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }));
vi.mock("react-native-svg", () => ({ SvgXml: "SvgXml" }));
vi.mock("lucide-react-native", () => ({ ArrowLeft: "ArrowLeft", Check: "Check", ChevronDown: "ChevronDown", ChevronRight: "ChevronRight", ChevronUp: "ChevronUp", Globe: "Globe" }));
vi.mock("../src/keyboard", () => ({ KeyboardAvoidingForm: "KeyboardAvoidingForm" }));
vi.mock("../src/i18n", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
  isMobileUiLanguage: () => true,
  MOBILE_UI_LANGUAGES: [{ code: "en", nativeName: "English" }],
}));
vi.mock("../src/components/mobile-render-boundary", () => ({
  MobileRenderBoundary: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("../src/theme", () => ({
  useMobileShellTheme: () => ({
    colors: { accent: "#ffb357", text: "#fff", textMuted: "#aaa", border: "#333", surface: "#111", surfaceRaised: "#222", controlBorder: "#444" },
    radius: { md: 12 },
    spacing: { sm: 8, md: 12, lg: 16 },
    font: { size: { md: 16, sm: 13 }, family: { sans: "Inter", display: "Inter" } },
    mascotSource: 1,
    accentTextHex: "#000",
  }),
}));

import { MobileSetupBackFooter, MobileSetupStep } from "../src/components/mobile-setup-step";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const SUITE = "[MOBILE-SHELL-SETUP-STEP-HARDWARE-BACK-001]";
let tree: ReactTestRenderer | null = null;

const mount = (element: React.ReactElement) => {
  act(() => {
    tree = create(element);
  });
  return tree!;
};
const pressBack = () => {
  let handled = false;
  act(() => {
    handled = back.press();
  });
  console.info(SUITE, "Android Back", JSON.stringify({ handled, listeners: back.listeners.length }));
  return handled;
};

afterEach(() => {
  platform.isTV = false;
  act(() => tree?.unmount());
  tree = null;
  back.listeners.length = 0;
});

describe("phone setup step: Android Back (MOBILE-SHELL-SETUP-STEP-HARDWARE-BACK-001)", () => {
  it("does what the Back pill does, and keeps the app open", () => {
    const onBack = vi.fn();
    mount(<MobileSetupStep step={1} total={3} title="Enter your library key" onBack={onBack} onNext={() => undefined} />);
    expect(pressBack()).toBe(true);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("follows the latest Back the screen hands it, without stacking a listener per render", () => {
    const first = vi.fn();
    const second = vi.fn();
    const root = mount(<MobileSetupStep step={1} total={3} title="Key" onBack={first} />);
    act(() => root.update(<MobileSetupStep step={1} total={3} title="Key" onBack={second} />));
    console.info(SUITE, "after rerender", JSON.stringify({ listeners: back.listeners.length }));
    expect(back.listeners).toHaveLength(1);
    expect(pressBack()).toBe(true);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("a later listener (a panel opened over the step) still comes first", () => {
    const onBack = vi.fn();
    mount(<MobileSetupStep step={1} total={3} title="Key" onBack={onBack} />);
    const panel = vi.fn(() => true);
    back.listeners.push(panel);
    expect(pressBack()).toBe(true);
    expect(panel).toHaveBeenCalledTimes(1);
    expect(onBack).not.toHaveBeenCalled();
  });

  it("a screen without Back leaves Android's Back alone, and the listener goes with the screen", () => {
    const root = mount(<MobileSetupStep step={0} total={3} title="Language" onNext={() => undefined} />);
    expect(pressBack()).toBe(false);
    act(() => root.update(<MobileSetupStep step={1} total={3} title="Key" onBack={() => undefined} />));
    expect(back.listeners).toHaveLength(1);
    act(() => root.unmount());
    tree = null;
    console.info(SUITE, "after unmount", JSON.stringify({ listeners: back.listeners.length }));
    expect(back.listeners).toHaveLength(0);
  });

  it("the sign-in's Back footer answers Android's Back too", () => {
    const onBack = vi.fn();
    mount(<MobileSetupBackFooter onBack={onBack} />);
    expect(pressBack()).toBe(true);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  // @req UX-TV-33[badger-tv]
  it("TV: the step adds no listener (the TV setup keeps its own Back handling)", () => {
    platform.isTV = true;
    mount(<MobileSetupStep step={1} total={3} title="Key" onBack={() => undefined} />);
    expect(back.listeners).toHaveLength(0);
  });
});

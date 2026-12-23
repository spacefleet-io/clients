/**
 * @test-id MOBILE-SETTINGS-PLAN-CARD-PADDING-001
 * @level unit
 * @bugfix @regression-proof Issue #7353, 2026-12-21: on the phone's Settings the PLAN and STORAGE cards drew their lines
 *   flush against the card border ("Free plan" touched its right edge), because Settings handed the shared plan panel
 *   the bare `SettingsGroup`, whose card has no padding (its rows pad themselves).
 * @why Renders the real Settings screen and the real `SettingsRows` (only native modules stubbed); the shared plan panel
 *   is stubbed to draw one line inside the `Group` Settings gives it, and the test measures the padding between that
 *   line and the card, on both sides: it must match the 16 the settings rows use.
 */
import { createElement, type ComponentType, type ReactNode } from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { initI18n } from "@space/mobile-shell/i18n";
import { SettingsScreen } from "../src/screens/SettingsScreen";

vi.mock("react-native", () => {
  const host = (name: string) => (props: { children?: ReactNode }) => createElement(name, props, props.children);
  return {
    View: host("View"),
    Text: host("Text"),
    TextInput: host("TextInput"),
    Pressable: host("Pressable"),
    ScrollView: host("ScrollView"),
    Switch: host("Switch"),
    Modal: host("Modal"),
    ActivityIndicator: host("ActivityIndicator"),
    StyleSheet: { create: <T>(styles: T): T => styles, hairlineWidth: 1, absoluteFillObject: {} },
    useWindowDimensions: () => ({ width: 390, height: 800 }),
    Alert: { alert: () => undefined },
    NativeModules: {},
    Platform: {
      OS: "android",
      Version: 35,
      isTV: false,
      constants: { Release: "15", Model: "Pixel 8", Manufacturer: "Google" },
      select: <T>(spec: { android?: T; default?: T }) => spec.android ?? spec.default,
    },
  };
});
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: (props: { children?: ReactNode }) => createElement("SafeAreaView", null, props.children),
}));
vi.mock("@space/mobile-shell/i18n", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@space/mobile-shell/i18n")>();
  return { ...actual, useTranslation: () => ({ t: actual.translate, i18n: { language: "en" } }) };
});
vi.mock("@space/mobile-shell/theme", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@space/mobile-shell/theme")>();
  return { ...actual, useMobileShellTheme: () => actual.defaultMobileShellTheme };
});
vi.mock("@space/mobile-shell/components", () => ({
  // The card surface of every settings group: a plain host that keeps its style, so the test can read it.
  SkyCover: (props: { style?: unknown; children?: ReactNode }) => createElement("SkyCover", { style: props.style }, props.children),
  MobileIconButton: (props: { children?: ReactNode }) => createElement("MobileIconButton", props, props.children),
  MobileCreditsPanel: () => null,
  MobileOpenSourceNotice: () => null,
  MobileErrorReportsLink: () => null,
  MobileFounderBadge: () => null,
  useSkyScroll: () => ({}),
}));
vi.mock("@space/mobile-shell/bottom-sheet", () => ({
  MobileBottomSheet: () => null,
  MobileSheetScrollView: (props: { children?: ReactNode }) => createElement("MobileSheetScrollView", null, props.children),
}));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate: () => undefined, goBack: () => undefined }) }));
vi.mock("lucide-react-native", () => ({ ArrowLeft: () => null, Check: () => null, ChevronRight: () => null, ChevronDown: () => null, ChevronUp: () => null }));
// The shared panel draws its lines inside the Group it is given; one line stands for them.
vi.mock("@space/mobile-shell/account-plan-panel", () => ({
  MobileAccountPlanPanel: ({ Group }: { Group: ComponentType<{ title: string; children: ReactNode }> }) =>
    createElement(Group, { title: "Plan", children: createElement("Text", { testID: "plan-line" }, "Free plan") }),
}));
vi.mock("../src/lib/metadata/runtime", () => ({ mobileCreditsSource: { load: null, store: null } }));
vi.mock("../src/components/AccountSecurity", () => ({ PasswordChangeSection: () => null }));
vi.mock("../src/components/DevicesSection", () => ({ DevicesSection: () => null }));
// The panel's title sizes come from the library store, which loads the phone's native storage.
vi.mock("../src/store/library", () => ({ useLibraryActions: () => ({ getStorageByTitle: async () => ({ totalBytes: 0, titles: [], otherBytes: 0 }) }) }));
vi.mock("../src/components/PosterCard", () => ({ RIPPLE: {} }));
vi.mock("../src/store/auth", () => ({ useAuth: () => ({ user: { email: "tester@example.test" }, token: "tok" }) }));
vi.mock("../src/lib/useSignOut", () => ({ useSignOut: () => async () => undefined }));
vi.mock("@space/shared/useKeyRotationReadiness", () => ({ useKeyRotationReadiness: () => null }));
vi.mock("../src/lib/apiConfig", () => ({
  getStoredApiHost: async () => null,
  serverPickerAllowed: () => false,
  setStoredApiHost: async () => undefined,
}));
vi.mock("../src/lib/appSettings", () => ({
  ANIMATED_BACKGROUND_CHOICES: [],
  AUDIO_LANGUAGE_ORIGINAL: "original",
  audioLanguageFromChoice: (choice: string) => choice,
  audioLanguageToChoice: () => "original",
  useAppSettings: () => [
    { defaultQuality: "1080p", errorReports: false, animatedBackground: "auto", showPlayRule: "continue" },
    () => undefined,
  ],
}));
vi.mock("../src/lib/skyMode", () => ({ automaticSkyMode: () => "static" }));
vi.mock("../src/lib/uiLanguage", () => ({ chooseUiLanguage: async () => undefined }));
vi.mock("../src/lib/profiles/profileStore", () => ({ useProfiles: () => ({ profiles: [], activeId: null }) }));

type Style = Record<string, unknown>;
const flatten = (style: unknown): Style =>
  Array.isArray(style) ? Object.assign({}, ...style.map(flatten)) : style && typeof style === "object" ? (style as Style) : {};
const num = (...values: unknown[]) => Number(values.find((v) => typeof v === "number") ?? 0);

/** Padding on each side between `node` and the nearest card (`SkyCover`) around it, the card's own padding included. */
const insetInCard = (node: ReactTestInstance) => {
  const inset = { left: 0, right: 0 };
  for (let at: ReactTestInstance | null = node.parent; at; at = at.parent) {
    // The mocks draw host elements under their component names ("SkyCover", "Text"), outside React Native's own list.
    const type: unknown = at.type;
    if (typeof type !== "string") continue;
    const s = flatten(at.props.style);
    inset.left += num(s.paddingLeft, s.paddingStart, s.paddingHorizontal, s.padding);
    inset.right += num(s.paddingRight, s.paddingEnd, s.paddingHorizontal, s.padding);
    if (type === "SkyCover") return inset;
  }
  throw new Error("the plan line is not inside a settings card");
};

beforeAll(async () => {
  await initI18n("en");
});

describe("Settings: the plan and storage cards (#7353)", () => {
  it("pads the plan panel's lines 16 from the card's edges, like the settings rows", () => {
    let tree!: ReactTestRenderer;
    act(() => {
      tree = create(createElement(SettingsScreen));
    });
    const line = tree.root.find((n) => (n.type as unknown) === "Text" && n.props.testID === "plan-line");
    const inset = insetInCard(line);
    console.log("[plan-card-padding] inset of the plan line in its card:", inset);
    expect(inset).toEqual({ left: 16, right: 16 });
  });
});

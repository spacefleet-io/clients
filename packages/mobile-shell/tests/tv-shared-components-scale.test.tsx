/**
 * @test-id MOBILE-SHELL-TV-SHARED-SCALE-001
 * @level component
 * @why Every form, dialog, notice and loading screen the TV apps take from this package was written in Android TV's
 *   numbers (960x540) and drawn unscaled on Apple TV, which reports 1920x1080 points: half the size (issue #8003).
 *   Each one is rendered in both windows and every length of the Apple TV tree has to be twice the Android TV one, so
 *   a size added later without the scale fails here too. A phone keeps its sizes whatever its window reports.
 *   Rendered with react-test-renderer: react-native is replaced by host-element stand-ins.
 *
 * @req UX-TV-13[badger-tv]
 * @bugfix @regression-proof
 */
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { StreamSlotGateState } from "@space/stream-slots";
import { countLengths, drawnTree, twiceTree, unsizedTexts } from "./tv-scale-kit";

const platform = vi.hoisted(() => ({ isTV: true, OS: "ios", select: <T,>(options: { ios?: T; default?: T }) => options.ios ?? options.default }));
const screen = vi.hoisted(() => ({ window: { width: 960, height: 540, scale: 1, fontScale: 1 } }));
vi.mock("react-native", () => {
  // Prototype methods: two values at rest compare equal, whatever tree they come from.
  class Value {
    constructor(public value: number) {}
    interpolate({ outputRange }: { outputRange: unknown[] }) {
      return outputRange[0];
    }
    setValue() {}
    stopAnimation() {}
  }
  const animation = { start: () => undefined, stop: () => undefined };
  return {
    AccessibilityInfo: { isReduceMotionEnabled: () => Promise.resolve(true), addEventListener: () => ({ remove: () => undefined }) },
    ActivityIndicator: "ActivityIndicator",
    Animated: { Value, View: "Animated.View", timing: () => animation, loop: () => animation },
    BackHandler: { addEventListener: () => ({ remove: () => undefined }) },
    Easing: { linear: 0 },
    Image: "Image",
    Keyboard: { dismiss: () => undefined, addListener: () => ({ remove: () => undefined }) },
    KeyboardAvoidingView: "KeyboardAvoidingView",
    Linking: { openURL: () => Promise.resolve() },
    Modal: "Modal",
    Platform: platform,
    Pressable: "Pressable",
    ScrollView: "ScrollView",
    StyleSheet: { create: <T,>(styles: T) => styles, absoluteFill: {}, absoluteFillObject: {}, hairlineWidth: 1 },
    Text: "Text",
    TextInput: "TextInput",
    TouchableOpacity: "TouchableOpacity",
    TVEventControl: undefined,
    TVFocusGuideView: "TVFocusGuideView",
    View: "View",
    useWindowDimensions: () => screen.window,
  };
});
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: "SafeAreaView",
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("react-native-reanimated", () => ({
  default: { View: "AnimatedView", createAnimatedComponent: (component: unknown) => component },
  useSharedValue: (value: number) => ({ value }),
  useAnimatedStyle: () => ({}),
  withSpring: () => 0,
  withTiming: () => 0,
}));
vi.mock("react-native-svg", () => ({ default: "Svg", Ellipse: "Ellipse", G: "G", Path: "Path", SvgXml: "SvgXml" }));
vi.mock("lucide-react-native", () =>
  Object.fromEntries(
    ["ArrowLeft", "ArrowRight", "ChevronDown", "ChevronUp", "Eye", "EyeOff", "Film", "Globe", "KeyRound", "Lock", "LogIn", "Mail", "Monitor", "MonitorSmartphone", "Settings", "Smartphone", "Tv", "UserRound", "X"].map(
      (name) => [name, name],
    ),
  ),
);
vi.mock("../src/i18n", () => {
  const t = (key: string) => key;
  return { DEFAULT_MOBILE_UI_LANGUAGE: "en", useTranslation: () => ({ t, i18n: { language: "en" } }) };
});
vi.mock("../src/logger", () => {
  const log = { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined };
  return { scopeLogger: () => log };
});
vi.mock("../src/components/mobile-app-backdrop", () => ({ default: "Backdrop", MobileAppBackdrop: "Backdrop" }));
vi.mock("../src/components/mobile-poster-waterfall", () => ({ default: "PosterWaterfall" }));
vi.mock("../src/components/mobile-sky-cover", () => ({ SkyCover: "SkyCover", SkyCoversProvider: "SkyCoversProvider" }));
vi.mock("../src/components/mobile-sky-covers", () => ({ createSkyCoverRegistry: () => ({}), createSkyScrollHandlers: () => ({}) }));
vi.mock("../src/components/use-sky-remote-input", () => ({ useSkyRemoteInput: () => undefined }));
vi.mock("../src/keyboard", () => ({ KeyboardAvoidingForm: "KeyboardAvoidingForm" }));
vi.mock("../src/updateSource", () => ({
  deviceUpdateSource: () => ({ kind: "appstore", url: "itms-apps://x", viaInstaller: false }),
  openUpdateSource: () => Promise.resolve(true),
}));
vi.mock("../src/founder", () => ({
  founderBadgeText: () => "Founder",
  founderNoticeText: () => ({ title: "t", body: "b", dismiss: "d" }),
  useFounderStatus: () => ({ founder: true, since: "2026-01-01" }),
}));
vi.mock("@space/shared/api", () => ({
  getSubscription: () => Promise.resolve({ plan: "tier2", storageLimitGb: 1000, storageUsedGb: 3, storageAddonCount: 0, paidUntil: "2099-01-01T00:00:00.000Z", access: { state: "paid" } }),
  getAccountStorage: () =>
    Promise.resolve({
      plan: "tier2",
      storageAddonCount: 0,
      limitBytes: 1_000_000_000_000,
      usedBytes: 3_000_000_000,
      reservedBytes: 0,
      usageRatio: 0.003,
      warningLevel: "ok",
      apps: [{ appId: "badger", label: "Badger", usedBytes: 3_000_000_000 }],
      lastReconciledAt: null,
    }),
}));

import { AccountLanguagePromptHost, askAccountLanguage } from "../src/AccountLanguagePrompt";
import { MobileAccountPlanPanel } from "../src/components/mobile-account-plan-panel";
import { MobileApiHostModal } from "../src/components/mobile-api-host-modal";
import { MobileArtworkImage } from "../src/components/mobile-artwork-image";
import { MobileAuthBrand } from "../src/components/mobile-auth-brand";
import { MobileAuthInput } from "../src/components/mobile-auth-form";
import { MobileAuthSettingsBar } from "../src/components/mobile-auth-settings-bar";
import { MobileButtonFace } from "../src/components/mobile-button-face";
import { MobileEraseLibraryDialog } from "../src/components/mobile-erase-library-dialog";
import { MobileInput } from "../src/components/mobile-input";
import { MobileKeySavedWarning } from "../src/components/mobile-key-saved-warning";
import { MobileLibraryLoading } from "../src/components/mobile-library-loading";
import { MobileMascotLoader } from "../src/components/mobile-mascot-loader";
import { MobileNoticeToast } from "../src/components/mobile-notice-toast";
import { MobilePasswordReset } from "../src/components/mobile-password-reset";
import { MobilePasswordSignInForm } from "../src/components/mobile-password-sign-in-form";
import { MobileRenderFallback } from "../src/components/mobile-render-boundary";
import { MobileScreen } from "../src/components/mobile-screen";
import { MobileStartupPage } from "../src/components/mobile-startup-page";
import { MobileStorageByTitleList, MobileStorageByTitleToggle } from "../src/components/mobile-storage-by-title";
import { MobileStreamSlotPrompt } from "../src/components/mobile-stream-slot-prompt";
import { MobileUpdateRequiredScreen } from "../src/components/mobile-update-required-screen";

const SUITE = "[MOBILE-SHELL-TV-SHARED-SCALE-001]";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const nothing = () => undefined;

const signInForm = {
  email: "a@b.c",
  setEmail: nothing,
  password: "secret",
  setPassword: nothing,
  code: "",
  setCode: nothing,
  codeMethod: null,
  working: false,
  notice: { kind: "error", key: "auth.failed" },
  setNotice: nothing,
  submit: () => Promise.resolve(),
} as unknown as React.ComponentProps<typeof MobilePasswordSignInForm>["form"];

const device = { deviceName: "Phone", deviceType: "phone" } as const;
const slotState = {
  kind: "asking",
  device,
  playingOn: [{ streamId: "s1", ...device, startedAt: "2026-12-01T00:00:00.000Z" }],
} as unknown as StreamSlotGateState;
const slotGate = { subscribe: () => nothing, getState: () => slotState, answer: nothing, dismiss: nothing };

const keyWarning = { stepLine: "Step", saved: "Saved?", title: "Title", needed: "Needed", noReset: "No reset", lost: "Lost", confirm: "Yes", back: "Back" };
const hostLabels = { title: "Server", subtitle: "Sub", label: "Host", placeholder: "x", hint: "Hint", useDefault: "Default", save: "Save", saving: "Saving", error: "Error" };
const storageView = {
  phase: "ready" as const,
  titles: [{ id: "1", title: "Film", detail: "2026", usedBytes: 2_000_000 }],
  otherBytes: 1_000_000,
  hasMore: true,
  toggle: nothing,
  retry: nothing,
  showMore: nothing,
};
const Group = ({ children }: { children: React.ReactNode }) => <>{children}</>;

const CASES: Array<[name: string, element: () => React.ReactElement, afterMount?: () => void]> = [
  ["password sign-in form", () => <MobilePasswordSignInForm form={signInForm} onForgot={nothing} />],
  ["password reset card", () => <MobilePasswordReset initialEmail="a@b.c" onDone={nothing} />],
  ["sign-in text field", () => <MobileAuthInput icon={"Mail" as never} value="" onChangeText={nothing} placeholder="Email" />],
  ["plain text field", () => <MobileInput label="Name" value="" onChangeText={nothing} />],
  ["button", () => <MobileButtonFace label="Go" onPress={nothing} />],
  ["button at work", () => <MobileButtonFace label="Go" onPress={nothing} loading variant="secondary" />],
  ["sign-in brand", () => <MobileAuthBrand iconSource={1} />],
  ["sign-in settings bar", () => <MobileAuthSettingsBar languageMenu={null} onApiHostPress={nothing} />],
  ["server dialog", () => <MobileApiHostModal visible onClose={nothing} currentHost="https://x" onSave={() => Promise.resolve()} labels={hostLabels} />],
  ["erase library dialog", () => <MobileEraseLibraryDialog visible onCancel={nothing} onConfirm={() => Promise.resolve()} onOtherDevice={nothing} />],
  ["key saved warning", () => <MobileKeySavedWarning visible text={keyWarning} onConfirm={nothing} onBack={nothing} />],
  ["stream limit question", () => <MobileStreamSlotPrompt gate={slotGate} />],
  ["account language prompt", () => <AccountLanguagePromptHost />, () => void askAccountLanguage({ device: "fr", account: "en" })],
  ["notice toast", () => <MobileNoticeToast title="T" hint="H" accessibilityLabel="T" closeLabel="Close" onOpen={nothing} onClose={nothing} />],
  ["crash notice in a page", () => <MobileRenderFallback name="page" onRetry={nothing} />],
  ["crash notice over the window", () => <MobileRenderFallback name="app" onRetry={nothing} window mascotSource={1} />],
  ["update required screen", () => <MobileUpdateRequiredScreen app="badger" />],
  ["startup page", () => <MobileStartupPage controls={<></>} footer={<></>}>{null}</MobileStartupPage>],
  ["screen frame", () => <MobileScreen>{null}</MobileScreen>],
  ["library loading", () => <MobileLibraryLoading app="badger" source={1} label="Loading" />],
  ["Parrot's loading mascot", () => <MobileMascotLoader app="parrot" source={1} />],
  ["poster without a picture", () => <MobileArtworkImage source={{ kind: "none" }} label="Film" />],
  ["account plan and storage", () => <MobileAccountPlanPanel token="tok" Group={Group} />],
  ["storage by title toggle", () => <MobileStorageByTitleToggle label="Badger" value="3 GB" open onToggle={nothing} />],
  ["storage by title list", () => <MobileStorageByTitleList view={storageView} size={(bytes) => `${bytes}`} />],
];

let renderer: ReactTestRenderer | null = null;
const unmount = () => {
  act(() => renderer?.unmount());
  renderer = null;
};
const draw = async (element: () => React.ReactElement, afterMount: (() => void) | undefined, isTV: boolean, width: number, height: number) => {
  platform.isTV = isTV;
  screen.window = { width, height, scale: 1, fontScale: 1 };
  await act(async () => {
    renderer = create(element());
  });
  if (afterMount) await act(async () => afterMount());
  const tree = drawnTree(renderer!);
  // The language prompt's question outlives its host: answer it, so the next window asks again.
  if (afterMount) act(() => (renderer!.root.findAll((node) => (node.type as unknown) === "Pressable")[0]!.props.onPress as () => void)());
  unmount();
  return tree;
};

// The mascot starts where its shared loop stands at mount: one instant for both windows.
beforeAll(() => vi.useFakeTimers({ toFake: ["Date", "performance"], now: Date.UTC(2026, 11, 1) }));
afterAll(() => vi.useRealTimers());
afterEach(unmount);

describe("the shared components a TV shows (UX-TV-13)", () => {
  it.each(CASES)("@bugfix @regression-proof @req UX-TV-13[badger-tv] %s: twice as many points on Apple TV", async (name, element, afterMount) => {
    const androidTv = await draw(element, afterMount, true, 960, 540);
    const appleTv = await draw(element, afterMount, true, 1920, 1080);
    const lengths = countLengths(androidTv);
    console.info(SUITE, name, JSON.stringify({ lengths, first: appleTv[0] }).slice(0, 400));
    expect(lengths).toBeGreaterThan(0);
    expect(appleTv).toEqual(twiceTree(androidTv));
    expect(unsizedTexts(androidTv)).toEqual([]);
  });

  it.each(CASES)("@req UX-TV-13[badger-tv] %s: a phone never follows its window", async (name, element, afterMount) => {
    const small = await draw(element, afterMount, false, 960, 540);
    const large = await draw(element, afterMount, false, 1920, 1080);
    console.info(SUITE, "phone", name);
    expect(large).toEqual(small);
  });
});

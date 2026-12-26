/**
 * @test-id BADGER-MOBILE-SETUP-SAFE-AREA-001
 * @level unit
 * @bugfix @regression-proof
 * @req UX-SETUP-02[badger-mobile]
 * @why Badger iPhone, build 17539 (2026-12 screenshot): the first setup screen's language button sat under the status
 *   bar, behind the battery icon. The shared setup step (`MobileSetupStep`) leaves the insets to the app; Parrot pads
 *   its own (PARROT-MOBILE-SETUP-TOP-INSET-001) and Badger's window pads neither the status bar nor the home
 *   indicator. Every phone setup screen Badger opens is mounted here, and the safe-area view above it read back.
 * @covers apps/badger/mobile/src/setup/PhoneSetupArea.tsx
 * @covers apps/badger/mobile/src/setup/BadgerSetupFlow.tsx
 * @covers apps/badger/mobile/src/setup/TitleLanguageQuestion.tsx
 * @covers apps/badger/mobile/src/setup/ProfileSetupQuestion.tsx
 * @covers apps/badger/mobile/src/screens/OnboardingKeyScreen.tsx
 */
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { INITIAL_PHONE_SETUP } from "@space/mobile-shell/setup";
import type * as SharedApi from "@space/shared/api";

const SUITE = "[BADGER-MOBILE-SETUP-SAFE-AREA-001]";

const ctl = vi.hoisted(() => ({ metaError: null as Error | null }));

vi.mock("@space/mobile-shell/setup-flow", () => ({ PhoneSetupFlow: "PhoneSetupFlow" }));
vi.mock("@space/mobile-shell/setup-step", () => ({
  MobileChoiceList: () => null,
  MobileSetupBackFooter: () => null,
  MobileSetupChoices: () => null,
  MobileSetupHeader: () => null,
  MobileSetupMascot: () => null,
  MobileSetupStep: "MobileSetupStep",
  TV_SETUP_CARD_TOP: 0,
  TV_SETUP_MASCOT_SIZE: 0,
}));
vi.mock("@space/mobile-shell/profile-setup-step", () => ({ PhoneSetupProfileStep: () => null, ProfileSetupStep: "ProfileSetupStep" }));
vi.mock("@space/mobile-shell/library-key-step", () => ({ MobileLibraryKeyStep: "MobileLibraryKeyStep" }));
vi.mock("@space/mobile-shell/unpaid-setup-step", () => ({ MobileUnpaidSetupStep: "MobileUnpaidSetupStep" }));
vi.mock("@space/mobile-shell/key-load-failed-step", () => ({ MobileKeyLoadFailedStep: "MobileKeyLoadFailedStep" }));
vi.mock("@space/mobile-shell/key-saved-warning", () => ({ MobileKeySavedWarning: () => null }));
vi.mock("@space/mobile-shell/components", () => ({ MobileAppBackdrop: () => null, MobileScreen: () => null }));
vi.mock("@space/mobile-shell/i18n", () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }) }));
vi.mock("@space/mobile-shell/logger", () => ({
  scopeLogger: () => ({ info: () => undefined, error: () => undefined, warn: () => undefined }),
}));
vi.mock("@space/mobile-shell/tv/TvText", () => ({ TvBody: () => null, TvTitle: () => null }));
vi.mock("@space/mobile-shell/tv/TvPillButton", () => ({ TvPillButton: () => null }));
vi.mock("../src/theme/theme", () => ({ theme: new Proxy({}, { get: () => new Proxy({}, { get: () => ({}) }) }) }));
vi.mock("../src/tv/lib/tvRuntime", () => ({ IS_TV: false }));
vi.mock("../src/tv/lib/tvSetupStore", () => ({ useTvProfileSetupPosition: () => undefined }));
vi.mock("../src/tv/ui/tokens", () => ({ tvCardStyle: {} }));
vi.mock("../src/tv/components/TvSetupStepHeader", () => ({ TvSetupStepHeader: () => null }));
vi.mock("../src/tv/screens/TvProfileSetupScreen", () => ({ TvProfileSetupScreen: () => null }));
vi.mock("../src/setup/phoneSetupStore", () => ({
  usePhoneSetup: () => ({ ...INITIAL_PHONE_SETUP }),
  savePhoneSetup: async () => undefined,
}));
vi.mock("../src/lib/titleLanguageQuestion", () => ({ useTitleLanguageQuestion: () => null, answerTitleLanguage: () => undefined }));
vi.mock("../src/lib/accountTitleLanguage", () => ({ useAccountTitleLanguageRead: () => ({ value: null, main: null, profiles: [] }) }));
vi.mock("../src/lib/profileSetupQuestion", () => ({ useActiveProfile: () => ({ id: "p1", name: "Chris" }) }));
vi.mock("../src/lib/uiLanguage", () => ({ chooseUiLanguage: async () => undefined }));
vi.mock("../src/lib/useAccountLanguageSync", () => ({ useSetupLanguageReconcile: () => undefined }));
vi.mock("../src/lib/appSettings", () => ({ getAppSettings: () => ({ errorReports: false }), updateAppSettings: async () => undefined }));
vi.mock("../src/store/auth", () => ({ useAuth: () => ({ token: "token-1", user: null }) }));
vi.mock("../src/store/library", () => ({
  useLibrary: () => ({ acknowledgeKey: async () => undefined, error: null }),
  useLibraryStatus: () => ({ needsKey: true }),
}));
vi.mock("../src/lib/useSignOut", () => ({ useSignOut: () => async () => undefined }));
vi.mock("../src/screens/KeyFromAnotherDevice", () => ({ KeyFromAnotherDevice: () => null }));
vi.mock("../src/lib/onboarding", () => ({
  getStoredLibraryKey: async () => null,
  setStoredLibraryKey: async () => undefined,
  clearLibraryKey: async () => undefined,
}));
vi.mock("../src/lib/crypto", () => ({ decryptBase64ToBytes: async () => new Uint8Array(32) }));
vi.mock("../src/lib/libraryDb", () => ({ LibraryDb: {} }));
vi.mock("@space/shared/api", async (importOriginal) => ({
  ...(await importOriginal<typeof SharedApi>()),
  getLibraryMetaForKeyStep: async () => {
    if (ctl.metaError) throw ctl.metaError;
    return { exists: true, bootstrapRequired: false, keyProbe: "probe" };
  },
}));

import { BadgerSetupFlow } from "../src/setup/BadgerSetupFlow";
import { TitleLanguageScreen } from "../src/setup/TitleLanguageQuestion";
import { ProfileSetupScreen } from "../src/setup/ProfileSetupQuestion";
import { OnboardingKeyScreen } from "../src/screens/OnboardingKeyScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let renderer: ReactTestRenderer | null = null;

/** The edges of every safe-area view above the shared step `inner` that `screen` draws. */
const edgesAbove = async (screen: React.ComponentType, inner: string) => {
  await act(async () => {
    renderer = create(React.createElement(screen));
  });
  // The key screen reads the account's library first (a loader shows until then).
  for (let i = 0; i < 10; i += 1) await act(async () => undefined);
  const edges: string[][] = [];
  for (let node = renderer!.root.find((n) => (n.type as unknown) === inner).parent; node; node = node.parent) {
    if ((node.type as unknown) === "SafeAreaView") edges.push([node.props.edges].flat().map(String));
  }
  console.info(SUITE, inner, JSON.stringify({ edges }));
  return edges;
};

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  ctl.metaError = null;
});

describe("@req UX-SETUP-02[badger-mobile] Badger phone: the setup stands between the status bar and the home indicator", () => {
  // Exactly one safe-area view each: two would pad the screen twice.
  it("the walkthrough, from its first screen", async () => {
    expect(await edgesAbove(BadgerSetupFlow, "PhoneSetupFlow")).toEqual([["top", "bottom"]]);
  });

  it("the library key screen", async () => {
    expect(await edgesAbove(OnboardingKeyScreen, "MobileLibraryKeyStep")).toEqual([["top", "bottom"]]);
  });

  it("the key screen when the account could not be read", async () => {
    ctl.metaError = new Error("offline");
    expect(await edgesAbove(OnboardingKeyScreen, "MobileKeyLoadFailedStep")).toEqual([["top", "bottom"]]);
  });

  it("'How should titles appear?' and 'Your profile' on their own screens", async () => {
    expect(await edgesAbove(TitleLanguageScreen, "MobileSetupStep")).toEqual([["top", "bottom"]]);
    act(() => renderer?.unmount());
    expect(await edgesAbove(ProfileSetupScreen, "ProfileSetupStep")).toEqual([["top", "bottom"]]);
  });
});

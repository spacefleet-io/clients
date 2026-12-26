/**
 * @test-id PARROT-MOBILE-LOGIN-TV-SIGN-IN-ONLY-001
 * @level unit
 * @req ACCT-AUTH-10[parrot] @req ACCT-SIGNIN-05[parrot]
 * @why Parrot Apple TV build 17498 showed "Don't have an account? Create account" (a working sign-up) and Google, Apple
 *   and Microsoft buttons that failed with "Could not start the sign-in" on its email sign-in, which Apple TV review
 *   blocks (5.1.1(v): an app that creates accounts must delete them, and the TV has no Delete account). ACCT-AUTH-10:
 *   "The TV apps only sign in"; ACCT-SIGNIN-05 platform-only: the TV gets no provider rows. The real LoginScreen is
 *   rendered on a phone and on a TV with the server offering all three providers: the TV shows the email form and
 *   "Forgot password?" only (no provider rows or their terms line, no create-account link, no "Sign in with another
 *   device" card, no sister-app offer, the provider hook off) and its password sign-in names the TV; the phone keeps
 *   everything.
 */
import { createElement, type ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type * as SignInForm from "@space/mobile-shell/password-sign-in-form";
import type * as SharedApi from "@space/shared/api";

const h = vi.hoisted(() => ({
  platform: { OS: "ios", isTV: false },
  providerOptions: [] as Array<{ enabled: boolean }>,
  login: vi.fn(),
}));

vi.mock("react-native", () => ({
  useWindowDimensions: () => ({ width: 960, height: 540 }),
  Platform: h.platform,
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
  StyleSheet: { create: <T,>(s: T) => s, hairlineWidth: 1 },
}));
vi.mock("lucide-react-native", () => ({ ArrowRight: "Icon", Lock: "Icon", Mail: "Icon" }));
// The shared form is real (its fields are what the screen shows); its inputs and buttons are host elements.
vi.mock("@space/mobile-shell/auth-form", () => ({
  MobileAuthInput: "MobileAuthInput",
  MobileAuthButton: "MobileAuthButton",
  MobileAuthLink: "MobileAuthLink",
}));
vi.mock("@space/mobile-shell/components", async () => {
  const passthrough = (name: string) => (props: { children?: ReactNode }) => createElement(name, props, props.children);
  const form = await vi.importActual<typeof SignInForm>("../../../../packages/mobile-shell/src/components/mobile-password-sign-in-form");
  return {
    MobilePasswordSignInForm: form.MobilePasswordSignInForm,
    useMobilePasswordSignIn: form.useMobilePasswordSignIn,
    MobileStartupPage: passthrough("MobileStartupPage"),
    MobileAuthBrand: "MobileAuthBrand",
    MobileAuthLink: "MobileAuthLink",
    MobileAuthSettingsBar: passthrough("MobileAuthSettingsBar"),
    MobileLanguageMenu: "MobileLanguageMenu",
    MobilePasswordReset: "MobilePasswordReset",
    MobilePhoneSignInCard: ({ onPress }: { onPress: () => void }) => createElement("Pressable", { testID: "login-qr-card", onPress }),
    MobileOrDivider: "MobileOrDivider",
    MobileProviderSignInRows: "MobileProviderSignInRows",
    MobileSignUp: "MobileSignUp",
    MobileSignUpTermsNotice: "MobileSignUpTermsNotice",
  };
});
// The server offers all three providers; the hook records whether the screen turned it on.
vi.mock("@space/mobile-shell/provider-sign-in", () => ({
  useMobileProviderSignIn: (options: { enabled: boolean }) => {
    h.providerOptions.push(options);
    return { providers: ["google", "apple", "microsoft"], busy: null, finishing: false, secondStep: null, start: vi.fn(), submitSecondStep: vi.fn() };
  },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: {} }));
vi.mock("@space/mobile-shell/theme", () => ({
  useMobileShellTheme: () => ({ colors: { accent: "#3ddc84", text: "#fff", textMuted: "#aaa", bg: "#000", border: "#333", danger: "#f00" } }),
}));
vi.mock("@space/mobile-shell/i18n", () => ({
  getCurrentLanguage: () => "en",
  isMobileUiLanguage: () => true,
  MOBILE_UI_LANGUAGES: [{ code: "en", nativeName: "English" }],
  useTranslation: () => ({ t: (k: string) => k }),
}));
vi.mock("@space/mobile-shell/setup-step", () => ({ MobileSetupBackFooter: "MobileSetupBackFooter" }));
vi.mock("@space/mobile-shell/logger", () => ({ scopeLogger: () => ({ info: () => undefined, warn: () => undefined, error: () => undefined }) }));
vi.mock("@space/mobile-shell/pairing-device", () => ({
  currentPhoneDeviceName: (app: string) => `${app} (iPhone)`,
  currentTvDeviceName: () => "Apple TV",
}));
vi.mock("@space/shared/api", async (importOriginal) => ({
  ...(await importOriginal<typeof SharedApi>()),
  login: (...a: unknown[]) => h.login(...a),
}));
vi.mock("../src/state/session", () => ({ useSession: () => ({ signIn: async () => undefined, signInNotice: null }) }));
vi.mock("../src/lib/i18n", () => ({ setParrotLanguage: async () => undefined }));
vi.mock("../src/brand", () => ({ PARROT_MASCOT: 1 }));
vi.mock("@space/mobile-shell/pair-sign-in", () => ({ MobilePairSignIn: "MobilePairSignIn" }));
vi.mock("@space/mobile-shell/pairing", () => ({ completePairing: vi.fn() }));
vi.mock("../src/setup/pairing", () => ({
  createParrotCompletionDeps: vi.fn(),
  createParrotPairingClient: vi.fn(),
  PARROT_PAIRING_LOG_TAG: "parrot.pairing",
}));
vi.mock("../src/screens/SiblingOffer", () => ({ SiblingOffer: "SiblingOffer" }));

import { LoginScreen } from "../src/screens/LoginScreen";

const say = (line: string, extra?: unknown) => console.info(`[PARROT-MOBILE-LOGIN-TV-SIGN-IN-ONLY-001] ${line}`, extra ?? "");

const render = async (isTV: boolean) => {
  h.platform.isTV = isTV;
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(createElement(LoginScreen));
  });
  return tree;
};

const count = (tree: ReactTestRenderer, test: (type: string, props: Record<string, unknown>) => boolean) =>
  tree.root.findAll((n) => typeof n.type === "string" && test(n.type, n.props)).length;

const shown = (tree: ReactTestRenderer) => ({
  inputs: count(tree, (type) => type === "MobileAuthInput"),
  submit: count(tree, (_, props) => props.testID === "login-submit"),
  forgot: count(tree, (_, props) => props.testID === "login-forgot"),
  createAccount: count(tree, (_, props) => props.testID === "login-create-account"),
  providerRows: count(tree, (type) => type === "MobileProviderSignInRows"),
  orLine: count(tree, (type) => type === "MobileOrDivider"),
  termsNotice: count(tree, (type) => type === "MobileSignUpTermsNotice"),
  qrCard: count(tree, (_, props) => props.testID === "login-qr-card"),
  siblingOffer: count(tree, (type) => type === "SiblingOffer"),
});

const signInWithPassword = async (tree: ReactTestRenderer) => {
  const inputs = tree.root.findAll((n) => String(n.type) === "MobileAuthInput");
  await act(async () => {
    inputs[0]!.props.onChangeText("listener@example.test");
    inputs[1]!.props.onChangeText("secret-password");
  });
  await act(async () => {
    tree.root.find((n) => n.props.testID === "login-submit" && typeof n.type === "string").props.onPress();
  });
};

describe("Parrot sign-in: the TV only signs in, the phone also creates accounts", () => {
  beforeAll(() => {
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  });
  beforeEach(() => {
    h.providerOptions.length = 0;
    h.login.mockReset();
    h.login.mockResolvedValue({ token: "t", user: { id: "u1", email: "listener@example.test", emailVerified: true } });
  });

  it("on the TV: the email form and Forgot password only, no provider rows, no create account, the TV's name", async () => {
    const tree = await render(true);
    const tv = shown(tree);
    say("tv", { ...tv, providerHookEnabled: h.providerOptions.map((o) => o.enabled) });
    expect(tv).toEqual({ inputs: 2, submit: 1, forgot: 1, createAccount: 0, providerRows: 0, orLine: 0, termsNotice: 0, qrCard: 0, siblingOffer: 0 });
    expect(h.providerOptions.length).toBeGreaterThan(0);
    expect(h.providerOptions.every((o) => o.enabled === false)).toBe(true);

    await signInWithPassword(tree);
    say("tv login", h.login.mock.calls[0]);
    expect(h.login).toHaveBeenCalledWith("listener@example.test", "secret-password", undefined, undefined, { deviceType: "tv", deviceName: "Apple TV" });
  });

  it("on the phone: the provider rows, their terms line, create account, the QR card and the sister-app offer stay", async () => {
    const tree = await render(false);
    const phone = shown(tree);
    say("phone", { ...phone, providerHookEnabled: h.providerOptions.map((o) => o.enabled) });
    expect(phone).toEqual({ inputs: 2, submit: 1, forgot: 1, createAccount: 1, providerRows: 1, orLine: 1, termsNotice: 1, qrCard: 1, siblingOffer: 1 });
    expect(h.providerOptions.every((o) => o.enabled === true)).toBe(true);

    await signInWithPassword(tree);
    expect(h.login).toHaveBeenCalledWith("listener@example.test", "secret-password", undefined, undefined, {
      deviceType: "mobile",
      deviceName: "Parrot (iPhone)",
    });

    await act(async () => {
      tree.root.find((n) => n.props.testID === "login-create-account" && typeof n.type === "string").props.onPress();
    });
    expect(count(tree, (type) => type === "MobileSignUp")).toBe(1);
  });
});

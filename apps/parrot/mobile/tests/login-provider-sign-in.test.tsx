/**
 * @test-id PARROT-MOBILE-LOGIN-PROVIDER-SIGNIN-001
 * @level unit
 * @req ACCT-SIGNIN-05[parrot]
 * @req ACCT-SIGNIN-07[parrot]
 * @why ACCT-SIGNIN-05 / ACCT-SIGNIN-07 on the Parrot phone: under the email form, the sign-in screen draws an "or" line
 *   and the Google, Apple and Microsoft buttons the server offers, each a 54 square named "Sign in with …" with the
 *   provider's name captioned under it; a button opens the provider in the browser with the SHA-256 of a stored secret,
 *   and the browser's way back (`parrot://auth/provider?...`, handed over by App.tsx) trades the code and the secret for
 *   a session, asks for the account's second step, or says why there is no sign-in. The real LoginScreen and the real
 *   buttons are rendered; native modules are host stand-ins.
 */
import { createHash } from "node:crypto";
import { createElement } from "react";
import type { ReactNode } from "react";
import { act, create } from "react-test-renderer";
import type { ReactTestInstance, ReactTestRenderer } from "react-test-renderer";
import i18next from "i18next";
import type { i18n as I18n } from "i18next";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type * as SharedApi from "@space/shared/api";
import type * as ProviderRows from "@space/mobile-shell/provider-sign-in-rows";
import type * as SignInForm from "@space/mobile-shell/password-sign-in-form";
import { withSignInErrorTexts } from "@space/shared/signInError";
import { providerSignInTexts, withProviderSignInTexts } from "@space/shared/providerSignIn";
import en from "@space/mobile-shell/i18n/en.json";
import parrotEn from "../src/i18n/en.json";

const h = vi.hoisted(() => ({
  i18n: null as I18n | null,
  store: new Map<string, string>(),
  openURL: vi.fn(),
  signIn: vi.fn(),
  login: vi.fn(),
  listSignInProviders: vi.fn(),
  startProviderSignIn: vi.fn(),
  completeProviderSignIn: vi.fn(),
}));

vi.mock("react-native", () => ({
  Platform: { OS: "android", isTV: false },
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
  StyleSheet: { create: <T,>(s: T) => s, hairlineWidth: 1 },
  Linking: { openURL: (...a: unknown[]) => h.openURL(...a), addEventListener: () => ({ remove: () => undefined }), getInitialURL: async () => null },
}));
vi.mock("react-native-svg", () => ({ default: "Svg", Path: "Path", Rect: "Rect" }));
vi.mock("lucide-react-native", () => ({ ArrowRight: "Icon", Lock: "Icon", Mail: "Icon" }));
// The shared form is real (its fields are what the screen shows); its inputs and buttons are host elements.
vi.mock("@space/mobile-shell/auth-form", () => ({
  MobileAuthInput: "MobileAuthInput",
  MobileAuthButton: "MobileAuthButton",
  MobileAuthLink: "MobileAuthLink",
}));
vi.mock("@space/mobile-shell/components", async () => {
  const passthrough = (name: string) => (props: { children?: ReactNode }) => createElement(name, props, props.children);
  // The real rows: their order, testIDs and sizes are what is under test (ACCT-SIGNIN-07).
  const rows = await vi.importActual<typeof ProviderRows>("../../../../packages/mobile-shell/src/components/mobile-provider-sign-in-rows");
  const form = await vi.importActual<typeof SignInForm>("../../../../packages/mobile-shell/src/components/mobile-password-sign-in-form");
  return {
    MobilePasswordSignInForm: form.MobilePasswordSignInForm,
    useMobilePasswordSignIn: form.useMobilePasswordSignIn,
    MobileStartupPage: passthrough("MobileStartupPage"),
    MobileAuthBrand: "MobileAuthBrand",
    MobileAuthInput: "MobileAuthInput",
    MobileAuthButton: "MobileAuthButton",
    MobileAuthLink: "MobileAuthLink",
    MobileAuthSettingsBar: passthrough("MobileAuthSettingsBar"),
    MobileLanguageMenu: "MobileLanguageMenu",
    MobilePasswordReset: "MobilePasswordReset",
    MobilePhoneSignInCard: ({ onPress, testID = "login-qr-card" }: { onPress: () => void; testID?: string }) =>
      createElement("Pressable", { testID, onPress }),
    MobileOrDivider: "MobileOrDivider",
    MobileProviderSignInRows: rows.MobileProviderSignInRows,
    MobileSignUp: "MobileSignUp",
    MobileSignUpTermsNotice: "MobileSignUpTermsNotice",
  };
});
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: async (key: string) => h.store.get(key) ?? null,
    setItem: async (key: string, value: string) => void h.store.set(key, value),
    removeItem: async (key: string) => void h.store.delete(key),
  },
}));
vi.mock("@space/mobile-shell/theme", () => ({
  useMobileShellTheme: () => ({ colors: { accent: "#3ddc84", text: "#fff", textMuted: "#aaa", bg: "#000", border: "#333", danger: "#f00" } }),
}));
vi.mock("@space/mobile-shell/i18n", () => ({
  getCurrentLanguage: () => h.i18n!.language,
  isMobileUiLanguage: () => true,
  MOBILE_UI_LANGUAGES: [{ code: "en", nativeName: "English", flag: "" }],
  useTranslation: () => ({ t: h.i18n!.t.bind(h.i18n) }),
}));
vi.mock("@space/mobile-shell/setup-step", () => ({ MobileSetupBackFooter: "MobileSetupBackFooter" }));
vi.mock("@space/mobile-shell/logger", () => ({
  scopeLogger: (scope: string) => ({
    info: (event: string, data?: unknown) => console.info(`[${scope}] ${event}`, data ?? ""),
    warn: (event: string, data?: unknown) => console.info(`[${scope}] WARN ${event}`, data ?? ""),
    error: (event: string, data?: unknown) => console.info(`[${scope}] ERROR ${event}`, data ?? ""),
  }),
}));
vi.mock("@space/mobile-shell/pairing-device", () => ({ currentPhoneDeviceName: (app: string) => `${app} (Pixel 8)` }));
vi.mock("@space/shared/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@space/shared/api")>()),
  ApiError: (await vi.importActual<typeof SharedApi>("@space/shared/api")).ApiError,
  login: (...a: unknown[]) => h.login(...a),
  listSignInProviders: (...a: unknown[]) => h.listSignInProviders(...a),
  startProviderSignIn: (...a: unknown[]) => h.startProviderSignIn(...a),
  completeProviderSignIn: (...a: unknown[]) => h.completeProviderSignIn(...a),
}));
vi.mock("../src/state/session", () => ({ useSession: () => ({ signIn: h.signIn, signInNotice: null }) }));
vi.mock("../src/lib/i18n", () => ({ setParrotLanguage: async () => undefined }));
vi.mock("../src/brand", () => ({ PARROT_MASCOT: 1 }));
// The shared "Sign in with another device" page (UX-PHONE-10) is covered by packages/mobile-shell/tests/mobile-pair-sign-in.test.tsx.
vi.mock("@space/mobile-shell/pair-sign-in", () => ({ MobilePairSignIn: "MobilePairSignIn" }));
vi.mock("@space/mobile-shell/pairing", () => ({ completePairing: vi.fn() }));
vi.mock("../src/setup/pairing", () => ({
  createParrotCompletionDeps: vi.fn(),
  createParrotPairingClient: vi.fn(),
  PARROT_PAIRING_LOG_TAG: "parrot.pairing",
}));
vi.mock("../src/screens/SiblingOffer", () => ({ SiblingOffer: () => null }));

import { ApiError } from "@space/shared/api";
import { handOffProviderReturn, PROVIDER_VERIFIER_KEY } from "@space/mobile-shell/provider-sign-in";
import { LoginScreen } from "../src/screens/LoginScreen";

const SUITE = "PARROT-MOBILE-LOGIN-PROVIDER-SIGNIN";
const CODE = "handoffCode_0123456789abcdef";
const USER = { id: "u1", email: "listener@example.test" };
const SESSION = { token: "session-token", user: { id: "u1", email: "listener@example.test", emailVerified: false } };

const texts = (tree: ReactTestRenderer) =>
  tree.root.findAll((n) => String(n.type) === "Text").map((n) => [n.props.children].flat().join(""));
const byType = (tree: ReactTestRenderer, type: string) => tree.root.findAll((n) => n.type === type);
const byTestId = (tree: ReactTestRenderer, testID: string) => tree.root.findAll((n) => n.props.testID === testID && typeof n.type === "string");
const rowIds = (tree: ReactTestRenderer) =>
  tree.root
    .findAll((n) => String(n.type) === "Pressable" && typeof n.props.testID === "string" && n.props.testID.startsWith("provider-sign-in-"))
    .map((n: ReactTestInstance) => n.props.testID as string);
const flat = (style: unknown) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean)) as Record<string, unknown>;
const sha256url = (value: string) => createHash("sha256").update(value).digest("base64url");

const render = async () => {
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(createElement(LoginScreen));
  });
  return tree;
};

/** App.tsx's link handler, as it runs for every link Parrot receives. */
const deliver = async (url: string) => {
  let handled = false;
  await act(async () => {
    handled = handOffProviderReturn("parrot", url);
  });
  return handled;
};

describe(`[${SUITE}] Google, Apple and Microsoft on the Parrot phone`, () => {
  beforeAll(async () => {
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
    const i18n = i18next.createInstance();
    await i18n.init({
      lng: "en",
      fallbackLng: "en",
      interpolation: { escapeValue: false },
      resources: { en: { translation: { ...withProviderSignInTexts(withSignInErrorTexts(en, "en"), "en"), ...parrotEn } } },
    });
    h.i18n = i18n;
  });

  beforeEach(() => {
    h.store.clear();
    h.signIn.mockReset();
    h.completeProviderSignIn.mockReset();
    h.startProviderSignIn.mockReset();
    h.listSignInProviders.mockResolvedValue({ providers: ["microsoft", "apple", "google"] });
    h.startProviderSignIn.mockResolvedValue({ url: "https://accounts.google.test/o/oauth2/auth?state=s" });
    h.openURL.mockResolvedValue(undefined);
    h.signIn.mockResolvedValue(undefined);
  });

  afterEach(() => {
    console.info(`[${SUITE}] verifier stored after test:`, h.store.has(PROVIDER_VERIFIER_KEY));
  });

  // @req ACCT-SIGNIN-05[parrot]
  it("@req ACCT-SIGNIN-05[parrot] draws no rows and no divider when the server offers no provider", async () => {
    h.listSignInProviders.mockResolvedValue({ providers: [] });
    const tree = await render();
    console.info(`[${SUITE}] rows (none listed)`, rowIds(tree));
    expect(rowIds(tree)).toEqual([]);
    expect(byType(tree, "MobileOrDivider")).toHaveLength(0);
    expect(byType(tree, "MobileAuthInput").length).toBeGreaterThanOrEqual(2);
  });

  // @req ACCT-SIGNIN-05[parrot]
  it("@req ACCT-SIGNIN-05[parrot] the email form, then the 'or' line, then buttons in Google, Apple, Microsoft order", async () => {
    const tree = await render();
    console.info(`[${SUITE}] rows`, rowIds(tree), texts(tree));
    expect(rowIds(tree)).toEqual(["provider-sign-in-google", "provider-sign-in-apple", "provider-sign-in-microsoft"]);
    expect(rowIds(tree).map((id) => byTestId(tree, id)[0]!.props.accessibilityLabel)).toEqual([
      "Sign in with Google",
      "Sign in with Apple",
      "Sign in with Microsoft",
    ]);
    expect(texts(tree)).toEqual(expect.arrayContaining(["Google", "Apple", "Microsoft"]));
    const divider = byType(tree, "MobileOrDivider")[0]!;
    expect(divider.props).toMatchObject({ label: "or", testID: "provider-sign-in-divider" });
    // Document order: the email fields, the divider, then the buttons.
    const order = tree.root
      .findAll((n) => ["MobileOrDivider", "MobileAuthInput"].includes(String(n.type)) || (String(n.type) === "Pressable" && n.props.testID === "provider-sign-in-google"))
      .map((n) => (String(n.type) === "Pressable" ? "rows" : String(n.type)));
    console.info(`[${SUITE}] order`, order);
    expect(order.slice(0, 4)).toEqual(["MobileAuthInput", "MobileAuthInput", "MobileOrDivider", "rows"]);
  });

  // @req ACCT-SIGNIN-05[parrot]
  it("@req ACCT-SIGNIN-05[parrot] 'Forgot password?' sits with the email form, under its button and before the 'or' line", async () => {
    const tree = await render();
    const order = tree.root
      .findAll((n) => ["MobileAuthButton", "MobileOrDivider"].includes(String(n.type)) || (String(n.type) === "MobileAuthLink" && /forgot/i.test(String(n.props.label))))
      .map((n) => (String(n.type) === "MobileAuthLink" ? `forgot:${n.props.label}` : String(n.type)));
    console.info(`[${SUITE}] forgot order`, order);
    expect(order).toEqual(["MobileAuthButton", expect.stringMatching(/^forgot:/), "MobileOrDivider"]);
  });

  // @req ACCT-SIGNIN-07[parrot]
  it("@req ACCT-SIGNIN-07[parrot] each button is a 54 square with radius 13, the name captioned under it; Apple's is black", async () => {
    const tree = await render();
    for (const id of rowIds(tree)) {
      const style = flat(byTestId(tree, id)[0]!.props.style);
      const caption = byTestId(tree, `${id}-caption`)[0]!;
      console.info(`[${SUITE}] ${id} button`, style, "caption", flat(caption.props.style));
      expect(style).toMatchObject({ width: 54, height: 54, borderRadius: 13, borderColor: "#444a5b" });
      expect(flat(caption.props.style)).toMatchObject({ fontSize: 13 });
    }
    expect(flat(byTestId(tree, "provider-sign-in-apple")[0]!.props.style).backgroundColor).toBe("#000000");
  });

  // @req ACCT-SIGNIN-05[parrot]
  it("@req ACCT-SIGNIN-05[parrot] a row starts at parrot://auth/provider with the hash of a stored secret and opens the browser", async () => {
    const tree = await render();
    await act(async () => {
      byTestId(tree, "provider-sign-in-google")[0]!.props.onPress();
    });
    const [provider, body] = h.startProviderSignIn.mock.calls[0]!;
    const verifier = h.store.get(PROVIDER_VERIFIER_KEY);
    console.info(`[${SUITE}] start`, provider, { ...body, clientChallenge: "<hash>" }, "verifier stored:", Boolean(verifier));
    expect(provider).toBe("google");
    expect(body).toMatchObject({ returnTo: "parrot://auth/provider", surface: "phone", uiLanguage: "en" });
    expect(verifier).toBeTruthy();
    expect(body.clientChallenge).toBe(sha256url(verifier!));
    expect(h.openURL).toHaveBeenCalledWith("https://accounts.google.test/o/oauth2/auth?state=s");
    expect(texts(tree)).toContain(en.login.provider.continueInBrowser);
  });

  // @req ACCT-SIGNIN-05[parrot]
  it("@req ACCT-SIGNIN-05[parrot] the way back trades the code and the secret for a Parrot session", async () => {
    h.completeProviderSignIn.mockResolvedValue({ token: "session-token", user: USER });
    await render();
    h.store.set(PROVIDER_VERIFIER_KEY, "stored-verifier");
    expect(await deliver(`parrot://auth/provider?signinCode=${CODE}`)).toBe(true);
    console.info(`[${SUITE}] complete args`, h.completeProviderSignIn.mock.calls[0]?.slice(2));
    expect(h.completeProviderSignIn).toHaveBeenCalledWith(CODE, "stored-verifier", undefined, undefined, {
      deviceType: "mobile",
      deviceName: "Parrot (Pixel 8)",
    });
    expect(h.signIn).toHaveBeenCalledWith(SESSION);
    expect(h.store.has(PROVIDER_VERIFIER_KEY)).toBe(false);
  });

  // @req ACCT-SIGNIN-05[parrot]
  it("@req ACCT-SIGNIN-05[parrot] a link that came before the screen (cold start) is finished once it mounts", async () => {
    h.completeProviderSignIn.mockResolvedValue({ token: "session-token", user: USER });
    h.store.set(PROVIDER_VERIFIER_KEY, "stored-verifier");
    expect(handOffProviderReturn("parrot", `parrot://auth/provider?signinCode=${CODE}`)).toBe(true);
    await render();
    expect(h.signIn).toHaveBeenCalledWith(SESSION);
    expect(handOffProviderReturn("parrot", "spacebadger://auth/provider?signinCode=" + CODE)).toBe(false);
  });

  // @req ACCT-SIGNIN-05[parrot]
  it("@req ACCT-SIGNIN-05[parrot] an account with a second step asks for it and sends the same code with it", async () => {
    h.completeProviderSignIn
      .mockRejectedValueOnce(new ApiError(401, { error: "two_factor_required", method: "email" }))
      .mockResolvedValueOnce({ token: "session-token", user: USER });
    const tree = await render();
    h.store.set(PROVIDER_VERIFIER_KEY, "stored-verifier");
    await deliver(`parrot://auth/provider?signinCode=${CODE}`);
    console.info(`[${SUITE}] after two_factor_required`, texts(tree));
    expect(texts(tree)).toContain(en.login.infoEmail);
    const field = byTestId(tree, "login-two-factor")[0]!;
    expect(field.props.placeholder).toBe(en.login.twoFactorPlaceholder);
    await act(async () => {
      field.props.onChangeText(" 123456 ");
    });
    await act(async () => {
      byTestId(tree, "login-submit")[0]!.props.onPress();
    });
    console.info(`[${SUITE}] second completion args`, h.completeProviderSignIn.mock.calls[1]?.slice(2));
    expect(h.completeProviderSignIn).toHaveBeenLastCalledWith(CODE, "stored-verifier", "123456", undefined, expect.anything());
    expect(h.signIn).toHaveBeenCalledWith(SESSION);
  });

  // @req ACCT-SIGNIN-05[parrot]
  it("@req ACCT-SIGNIN-05[parrot] a cancelled sign-in says so in words and drops the secret", async () => {
    const tree = await render();
    // Even with the pairing panel open, the answer brings the form back with the words.
    await act(async () => {
      byTestId(tree, "login-qr-card")[0]!.props.onPress();
    });
    h.store.set(PROVIDER_VERIFIER_KEY, "stored-verifier");
    await deliver("parrot://auth/provider?signinError=cancelled");
    console.info(`[${SUITE}] cancelled texts`, texts(tree));
    expect(texts(tree)).toContain(providerSignInTexts.en.errors.cancelled);
    expect(byType(tree, "MobilePairSignIn")).toHaveLength(0);
    expect(h.completeProviderSignIn).not.toHaveBeenCalled();
    expect(h.store.has(PROVIDER_VERIFIER_KEY)).toBe(false);
  });
});

/**
 * @bugfix #8205
 * @regression-proof before the fix, the first completion that failed on the network dropped the secret and showed the
 *   generic failure: every test here that keeps, retries or offers Retry failed.
 */
describe(`[${SUITE}] a completion that fails on the network keeps the sign-in (ACCT-SIGNIN-09)`, () => {
  const LINK = `parrot://auth/provider?signinCode=${CODE}`;
  /** What the phone's fetch threw in the report: the request never left. */
  const offline = () => new TypeError("Network request failed");
  /** Longer than all the automatic retries together. */
  const ALL_RETRIES_MS = 30_000;
  const wait = async (ms: number) => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  };
  const retryLink = (tree: ReactTestRenderer) => byTestId(tree, "login-notice-retry")[0];
  const pressRetry = async (tree: ReactTestRenderer) => {
    await act(async () => {
      retryLink(tree)!.props.onPress();
    });
  };
  const arrive = async () => {
    const tree = await render();
    h.store.set(PROVIDER_VERIFIER_KEY, "stored-verifier");
    await deliver(LINK);
    return tree;
  };
  const report = (step: string, tree: ReactTestRenderer) =>
    console.info(`[${SUITE}] ${step}`, { calls: h.completeProviderSignIn.mock.calls.length, stored: h.store.has(PROVIDER_VERIFIER_KEY), texts: texts(tree) });

  beforeEach(() => {
    vi.useFakeTimers();
    h.store.clear();
    h.signIn.mockReset().mockResolvedValue(undefined);
    h.completeProviderSignIn.mockReset();
    h.startProviderSignIn.mockReset().mockResolvedValue({ url: "https://accounts.google.test/o/oauth2/auth?state=s" });
    h.listSignInProviders.mockResolvedValue({ providers: ["microsoft", "apple", "google"] });
    h.openURL.mockResolvedValue(undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  // @req ACCT-SIGNIN-09[parrot]
  it("@req ACCT-SIGNIN-09[parrot] sends the same code and secret again by itself, and signs in", async () => {
    h.completeProviderSignIn.mockRejectedValueOnce(offline()).mockResolvedValueOnce({ token: "session-token", user: USER });
    const tree = await arrive();
    report("after the failed request", tree);
    expect(h.signIn).not.toHaveBeenCalled();
    expect(h.store.get(PROVIDER_VERIFIER_KEY)).toBe("stored-verifier");
    await wait(ALL_RETRIES_MS);
    report("after the wait", tree);
    expect(h.completeProviderSignIn).toHaveBeenCalledTimes(2);
    expect(h.completeProviderSignIn.mock.calls[1]!.slice(0, 2)).toEqual([CODE, "stored-verifier"]);
    expect(h.signIn).toHaveBeenCalledWith(SESSION);
    expect(h.store.has(PROVIDER_VERIFIER_KEY)).toBe(false);
  });

  // @req ACCT-SIGNIN-09[parrot]
  it("@req ACCT-SIGNIN-09[parrot] still offline: says the server cannot be reached and Retry finishes the same sign-in", async () => {
    h.completeProviderSignIn.mockImplementation(async () => {
      throw offline();
    });
    const tree = await arrive();
    await wait(ALL_RETRIES_MS);
    report("retries used up", tree);
    expect(h.completeProviderSignIn.mock.calls.length).toBeGreaterThan(2);
    expect(texts(tree)).toContain(h.i18n!.t("login.errors.unreachable"));
    expect(retryLink(tree)?.props.label).toBe("Retry");
    expect(h.store.get(PROVIDER_VERIFIER_KEY)).toBe("stored-verifier");

    h.completeProviderSignIn.mockReset().mockResolvedValue({ token: "session-token", user: USER });
    await pressRetry(tree);
    report("after Retry", tree);
    expect(h.completeProviderSignIn.mock.calls[0]!.slice(0, 2)).toEqual([CODE, "stored-verifier"]);
    expect(h.signIn).toHaveBeenCalledWith(SESSION);
    expect(retryLink(tree)).toBeUndefined();
  });

  // @req ACCT-SIGNIN-09[parrot]
  it.each([
    ["no answer in time", new ApiError(0, { error: "timeout" }), "login.errors.timeout"],
    ["a server error", new ApiError(500, { error: "login_failed" }), "login.errors.serverError"],
    ["an answer that is not the API", new ApiError(200, { error: "invalid_response" }), "login.errors.unreachable"],
  ])("@req ACCT-SIGNIN-09[parrot] %s: names the cause and offers Retry at once", async (_name, error, key) => {
    h.completeProviderSignIn.mockRejectedValue(error);
    const tree = await arrive();
    await wait(ALL_RETRIES_MS);
    report(key, tree);
    expect(h.completeProviderSignIn).toHaveBeenCalledTimes(1);
    expect(texts(tree)).toContain(h.i18n!.t(key));
    expect(retryLink(tree)).toBeDefined();
    expect(h.store.has(PROVIDER_VERIFIER_KEY)).toBe(true);
  });

  // @req ACCT-SIGNIN-09[parrot]
  it("@req ACCT-SIGNIN-09[parrot] a refused code ends the sign-in, on the first try and on Retry", async () => {
    const refused = new ApiError(401, { error: "invalid_code" });
    h.completeProviderSignIn.mockRejectedValueOnce(refused);
    const first = await arrive();
    report("refused at once", first);
    expect(texts(first)).toContain(providerSignInTexts.en.errors.invalid_code);
    expect(retryLink(first)).toBeUndefined();
    expect(h.store.has(PROVIDER_VERIFIER_KEY)).toBe(false);

    h.completeProviderSignIn.mockRejectedValueOnce(new ApiError(0, { error: "timeout" })).mockRejectedValueOnce(refused);
    h.store.set(PROVIDER_VERIFIER_KEY, "stored-verifier");
    await deliver(LINK);
    await pressRetry(first);
    report("refused on Retry", first);
    expect(texts(first)).toContain(providerSignInTexts.en.errors.invalid_code);
    expect(retryLink(first)).toBeUndefined();
    expect(h.store.has(PROVIDER_VERIFIER_KEY)).toBe(false);
  });

  // @req ACCT-SIGNIN-09[parrot]
  it("@req ACCT-SIGNIN-09[parrot] Retry after the second step sends the same second-step code", async () => {
    h.completeProviderSignIn
      .mockRejectedValueOnce(new ApiError(401, { error: "two_factor_required", method: "totp" }))
      .mockRejectedValueOnce(new ApiError(0, { error: "timeout" }))
      .mockResolvedValueOnce({ token: "session-token", user: USER });
    const tree = await arrive();
    await act(async () => {
      byTestId(tree, "login-two-factor")[0]!.props.onChangeText("123456");
    });
    await act(async () => {
      byTestId(tree, "login-submit")[0]!.props.onPress();
    });
    await pressRetry(tree);
    report("after Retry", tree);
    expect(h.completeProviderSignIn.mock.calls[2]!.slice(0, 3)).toEqual([CODE, "stored-verifier", "123456"]);
    expect(h.signIn).toHaveBeenCalledWith(SESSION);
  });

  // @req ACCT-SIGNIN-09[parrot]
  it("@req ACCT-SIGNIN-09[parrot] another provider tapped meanwhile: the old sign-in stops and leaves the new secret alone", async () => {
    const pending = Promise.withResolvers<unknown>();
    h.completeProviderSignIn.mockRejectedValueOnce(offline()).mockImplementationOnce(() => pending.promise);
    const tree = await arrive();
    await wait(1_000);
    expect(h.completeProviderSignIn).toHaveBeenCalledTimes(2);
    await act(async () => {
      byTestId(tree, "provider-sign-in-apple")[0]!.props.onPress();
    });
    const secret = h.store.get(PROVIDER_VERIFIER_KEY);
    await act(async () => {
      pending.resolve({ token: "session-token", user: USER });
    });
    await wait(ALL_RETRIES_MS);
    report("after the late answer", tree);
    expect(secret).not.toBe("stored-verifier");
    expect(h.store.get(PROVIDER_VERIFIER_KEY)).toBe(secret);
    expect(h.signIn).not.toHaveBeenCalled();
    expect(texts(tree)).toContain(en.login.provider.continueInBrowser);
    expect(byTestId(tree, "login-submit")[0]!.props.disabled).toBeFalsy();
  });

  // @req ACCT-SIGNIN-09[parrot]
  it("@req ACCT-SIGNIN-09[parrot] leaving the screen stops the retries", async () => {
    h.completeProviderSignIn.mockImplementation(async () => {
      throw offline();
    });
    const tree = await arrive();
    await act(async () => {
      tree.unmount();
    });
    await wait(ALL_RETRIES_MS);
    console.info(`[${SUITE}] calls after leaving`, h.completeProviderSignIn.mock.calls.length);
    expect(h.completeProviderSignIn).toHaveBeenCalledTimes(1);
  });

  // @req ACCT-SIGNIN-09[parrot]
  it("@req ACCT-SIGNIN-09[parrot] the same link handed over twice signs in once", async () => {
    const pending = Promise.withResolvers<unknown>();
    h.completeProviderSignIn.mockImplementation(() => pending.promise);
    const tree = await arrive();
    await deliver(LINK);
    await act(async () => {
      pending.resolve({ token: "session-token", user: USER });
    });
    report("after the answer", tree);
    expect(h.completeProviderSignIn).toHaveBeenCalledTimes(1);
    expect(h.signIn).toHaveBeenCalledTimes(1);
  });
});

describe(`[${SUITE}] creating an account on the Parrot phone (ACCT-AUTH-10)`, () => {
  beforeEach(() => {
    h.signIn.mockReset().mockResolvedValue(undefined);
    h.login.mockReset();
    h.listSignInProviders.mockResolvedValue({ providers: ["google", "apple", "microsoft"] });
  });

  const signUp = (tree: ReactTestRenderer) => byType(tree, "MobileSignUp");

  // @req ACCT-AUTH-12[parrot]
  it("@req ACCT-AUTH-10[parrot] the sign-in screen offers a free account; the code it emails signs this phone in", async () => {
    const tree = await render();
    const link = byTestId(tree, "login-create-account")[0]!;
    console.info(`[${SUITE}] create-account link`, link.props.label);
    expect(link.props.label).toBe(`${en.login.noAccountPrompt} ${en.login.createAccount}`.toUpperCase());
    // The provider rows create an account for a new email, so the sign-up line sits under them.
    expect(byTestId(tree, "provider-terms-notice")).toHaveLength(1);

    await act(async () => {
      link.props.onPress();
    });
    const card = signUp(tree)[0]!;
    console.info(`[${SUITE}] sign-up props`, { initialStep: card.props.initialStep, device: card.props.device });
    expect(card.props.initialStep).toBe("form");
    expect(card.props.device).toEqual({ deviceType: "mobile", deviceName: "Parrot (Pixel 8)" });
    let rows!: ReactTestRenderer;
    await act(async () => {
      rows = create(card.props.providerRows);
    });
    const labels = rows.root.findAll((n) => String(n.type) === "Pressable" && typeof n.props.accessibilityLabel === "string").map((n) => n.props.accessibilityLabel as string);
    console.info(`[${SUITE}] sign-up rows`, labels);
    expect(labels).toEqual(["Sign up with Google", "Sign up with Apple", "Sign up with Microsoft"]);

    await act(async () => {
      await card.props.onSignedIn("session-token", { ...USER, emailVerified: true });
    });
    expect(h.signIn).toHaveBeenCalledWith({ token: "session-token", user: { id: "u1", email: USER.email, emailVerified: true } });

    await act(async () => {
      card.props.onSignIn("new@example.test");
    });
    expect(signUp(tree)).toHaveLength(0);
    expect(byTestId(tree, "login-email")[0]!.props.value).toBe("new@example.test");
  });

  it("@req ACCT-AUTH-10[parrot] signing in to an unverified account opens the emailed-code step", async () => {
    h.login.mockRejectedValueOnce(new ApiError(403, { error: "email_not_verified" }));
    const tree = await render();
    await act(async () => {
      byTestId(tree, "login-email")[0]!.props.onChangeText("new@example.test");
      byTestId(tree, "login-password")[0]!.props.onChangeText("long-enough-1");
    });
    await act(async () => {
      byTestId(tree, "login-submit")[0]!.props.onPress();
    });
    const card = signUp(tree)[0]!;
    console.info(`[${SUITE}] unverified → step`, card?.props.initialStep);
    expect(card.props.initialStep).toBe("verify");
    expect(card.props.initialEmail).toBe("new@example.test");
  });
});

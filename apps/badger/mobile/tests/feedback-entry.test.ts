/**
 * @test-id MOBILE-FEEDBACK-ENTRY-001
 * @level unit
 * @why The Play closed test needs the phone's "Send feedback" entry (UX-SUP-05): Settings must lead to it and the form
 *   must reach the API's feedback inbox as `badger-mobile`, with the session token, the app version and the kind of
 *   phone, and the error log, which always goes along (UX-SUP-02). The test renders the real Settings and
 *   Feedback screens with react-test-renderer and the real translation files; the network is a stubbed `fetch`.
 */
import { createElement, type ReactElement, type ReactNode } from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { initI18n, translate } from "@space/mobile-shell/i18n";
import { setApiBaseUrl } from "@space/shared/api";
import { SettingsScreen } from "../src/screens/SettingsScreen";
import { FeedbackScreen } from "../src/screens/FeedbackScreen";
import packageJson from "../package.json";
import type { KeyRotationReadiness } from "@space/shared/keyChange";

const ctl = vi.hoisted(() => ({ navigate: vi.fn(), goBack: vi.fn(), update: vi.fn() }));
// ACCT-KEYCHG-04: the server's answer to "would a key rotation be accepted now", driven per case.
const server = vi.hoisted(() => ({ readiness: null as KeyRotationReadiness | null }));
vi.mock("@space/shared/useKeyRotationReadiness", () => ({ useKeyRotationReadiness: () => server.readiness }));

vi.mock("react-native", () => {
  const host = (name: string) => (props: { children?: ReactNode }) => createElement(name, props, props.children);
  return {
    View: host("View"),
    Text: host("Text"),
    TextInput: host("TextInput"),
    Pressable: host("Pressable"),
    ScrollView: host("ScrollView"),
    Switch: host("Switch"),
    ActivityIndicator: host("ActivityIndicator"),
    StyleSheet: { create: <T>(styles: T): T => styles, hairlineWidth: 1, absoluteFillObject: {} },
    useWindowDimensions: () => ({ width: 390, height: 800 }),
    Alert: { alert: () => undefined },
    // No native module linked: Settings' self-update block (REL-UPD-06) stays empty.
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
// The shell package ships its own copy of React, so react-i18next's hook cannot run inside this app's renderer; the
// real i18next instance and the real translation files stay, only the hook is bound to them directly.
vi.mock("@space/mobile-shell/i18n", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@space/mobile-shell/i18n")>();
  return { ...actual, useTranslation: () => ({ t: actual.translate, i18n: { language: "en" } }) };
});
vi.mock("@space/mobile-shell/theme", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@space/mobile-shell/theme")>();
  return { ...actual, useMobileShellTheme: () => actual.defaultMobileShellTheme };
});
// The real shared form; the rest of the components barrel pulls native animation modules. (vi.mock factories are
// hoisted above the static imports, so the form module is loaded inside the factory.)
vi.mock("@space/mobile-shell/components", async () => {
  const { MobileFeedbackForm } = await import("@space/mobile-shell/feedback-form");
  // Settings → About credits the outside data sources (UX-SET-02); not under test here.
  return {
    MobileFeedbackForm,
    MobileIconButton: (props: { children?: ReactNode }) => createElement("MobileIconButton", props, props.children),
    MobileCreditsPanel: () => null,
    MobileOpenSourceNotice: () => null,
    MobileErrorReportsLink: () => null,
    MobileFounderBadge: () => null,
    useSkyScroll: () => ({}),
  };
});
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ctl }));
vi.mock("lucide-react-native", () => ({ ArrowLeft: () => null, ChevronDown: () => null, ChevronUp: () => null }));
vi.mock("../src/components/SettingsRows", () => {
  const passthrough = (props: { title?: string; children?: ReactNode }) =>
    createElement("Group", { title: props.title }, props.children);
  return {
    SettingsGroup: passthrough,
    PaddedSettingsGroup: passthrough,
    LinkRow: (props: object) => createElement("LinkRow", props),
    ChoiceRow: (props: object) => createElement("ChoiceRow", props),
    SwitchRow: () => null,
    Divider: () => null,
  };
});
// The shared plan and storage panel (its own tests cover it); here only where Settings puts it (UX-SET-04).
vi.mock("@space/mobile-shell/account-plan-panel", () => ({
  MobileAccountPlanPanel: (props: { token: string }) => createElement("MobileAccountPlanPanel", { token: props.token }),
}));
vi.mock("../src/lib/metadata/runtime", () => ({ mobileCreditsSource: { load: null, store: null } }));
vi.mock("../src/components/AccountSecurity", () => ({ PasswordChangeSection: () => null }));
vi.mock("../src/components/DevicesSection", () => ({ DevicesSection: () => null }));
// The panel's title sizes come from the library store, which loads the phone's native storage.
vi.mock("../src/store/library", () => ({ useLibraryActions: () => ({ getStorageByTitle: async () => ({ totalBytes: 0, titles: [], otherBytes: 0 }) }) }));
vi.mock("../src/components/PosterCard", () => ({ RIPPLE: {} }));
vi.mock("../src/store/auth", () => ({ useAuth: () => ({ user: { email: "tester@example.test" }, token: "tok" }) }));
vi.mock("../src/lib/useSignOut", () => ({ useSignOut: () => async () => undefined }));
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
    ctl.update,
  ],
}));
vi.mock("../src/lib/skyMode", () => ({ automaticSkyMode: () => "static" }));
vi.mock("../src/lib/uiLanguage", () => ({ chooseUiLanguage: async () => undefined }));
vi.mock("../src/lib/profiles/profileStore", () => ({ useProfiles: () => ({ profiles: [], activeId: null }) }));

const render = (element: ReactElement) => {
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(element);
  });
  return tree;
};

const text = (node: ReactTestInstance): string => node.children.map((c) => (typeof c === "string" ? c : text(c))).join("");

const stubFetch = (status: number, body: unknown) => {
  const calls: Request[] = [];
  vi.stubGlobal("fetch", async (input: Request) => {
    calls.push(input);
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  });
  return calls;
};

/** Types the message, presses Send and waits for the form's answer (`outcome` is the testID it shows). */
const sendFrom = async (tree: ReactTestRenderer, message: string, outcome: "feedback-sent" | "feedback-error") => {
  const input = tree.root.find((n) => n.props.testID === "feedback-message" && typeof n.props.onChangeText === "function");
  act(() => input.props.onChangeText(message));
  const send = tree.root.find((n) => n.props.testID === "feedback-send" && typeof n.props.onPress === "function");
  await act(async () => send.props.onPress());
  return vi.waitFor(() => tree.root.find((n) => n.props.testID === outcome && typeof n.type === "string"));
};

beforeAll(async () => {
  await initI18n("en");
  setApiBaseUrl("https://api.lane.test");
});
afterEach(() => vi.unstubAllGlobals());

describe("@req UX-SUP-05[badger-mobile] Badger phone Send feedback", () => {
  it("Settings → Support has a Send feedback entry that opens the Feedback screen", () => {
    const tree = render(createElement(SettingsScreen));
    const entry = tree.root.find((n) => String(n.type) === "LinkRow" && n.props.title === "Send feedback");
    expect(entry.props.description).toBe("Ideas, what you like, what bothers you");
    act(() => entry.props.onPress());
    expect(ctl.navigate).toHaveBeenCalledWith("Feedback");
  });

  it("sends the message to POST /feedback as badger-mobile with the token, the version and the phone, then thanks", async () => {
    const calls = stubFetch(201, { id: "f1" });
    const tree = render(createElement(FeedbackScreen));
    expect(text(tree.root.find((n) => n.props.accessibilityRole === "header" && typeof n.type === "string"))).toBe("Send feedback");
    const thanks = await sendFrom(tree, "  the cast button is hard to find  ", "feedback-sent");

    expect(calls).toHaveLength(1);
    const request = calls[0];
    expect(request.method).toBe("POST");
    expect(request.url).toBe("https://api.lane.test/feedback");
    expect(request.headers.get("authorization")).toBe("Bearer tok");
    const sent = await request.json();
    console.info(`[badger-feedback] body=${JSON.stringify(sent)}`);
    expect(sent).toEqual({
      message: "the cast button is hard to find",
      app: "badger-mobile",
      appVersion: packageJson.version,
      platform: "android 15",
      deviceModel: "Google Pixel 8",
      log: null,
      requestIds: [],
    });
    expect(text(thanks)).toBe("Thank you! Your message has been sent.");
  });

  it("says so when the API refuses (10 messages an hour)", async () => {
    stubFetch(429, { error: "rate_limited" });
    const tree = render(createElement(FeedbackScreen));
    const refusal = await sendFrom(tree, "again", "feedback-error");
    expect(text(refusal)).toBe("You've sent many messages in the last hour. Please try again later.");
  });
});

describe("@req ACCT-KEYCHG-04[badger-mobile] Badger phone Settings offer a key change only when the server accepts it", () => {
  const advancedRows = (readiness: KeyRotationReadiness | null) => {
    server.readiness = readiness;
    const tree = render(createElement(SettingsScreen));
    const toggle = tree.root.find((n) => n.props.accessibilityLabel === "Advanced" && typeof n.props.onPress === "function");
    act(() => toggle.props.onPress());
    expect(tree.root.find((n) => n.props.accessibilityLabel === "Advanced" && typeof n.props.onPress === "function").props.accessibilityState).toEqual({ expanded: true });
    const rows = tree.root.findAll((n) => String(n.type) === "LinkRow").map((n) => String(n.props.title));
    console.info(`[key-change-hidden] readiness=${JSON.stringify(readiness)} rows=${JSON.stringify(rows)}`);
    expect(rows).toContain("Send feedback");
    return { tree, rows };
  };

  it("offers no way to change the media library key while the server's answer is not known, even with Advanced open", () => {
    const { rows } = advancedRows(null);
    expect(rows).not.toContain("Replace media library key");
    expect(ctl.navigate).not.toHaveBeenCalledWith("ResetKey");
  });

  it.each([
    ["without media", { needsMediaReseal: false }],
    ["with media (the phone re-seals it, STOR-RESEAL-01)", { needsMediaReseal: true }],
  ])("offers Replace media library key to an account %s", (_label, readiness) => {
    const { tree, rows } = advancedRows(readiness);
    expect(rows).toContain("Replace media library key");
    const row = tree.root.find((n) => String(n.type) === "LinkRow" && n.props.title === "Replace media library key");
    act(() => row.props.onPress());
    expect(ctl.navigate).toHaveBeenCalledWith("ResetKey");
  });
});

describe("@req UX-SET-04[badger-mobile] Badger phone Settings follows the common order", () => {
  it("puts Account first with the plan and storage panel, then Profiles, Playback, Downloads, Language, Privacy, Help, Advanced", () => {
    server.readiness = null;
    const tree = render(createElement(SettingsScreen));
    const isMark = (n: ReactTestInstance) =>
      (String(n.type) === "Group" && typeof n.props.title === "string") ||
      String(n.type) === "MobileAccountPlanPanel" ||
      n.props.accessibilityLabel === "Advanced";
    const marks = tree.root
      .findAll(isMark)
      .filter((n) => typeof n.type === "string")
      .map((n) => (String(n.type) === "Group" ? n.props.title : String(n.type) === "MobileAccountPlanPanel" ? "<plan panel>" : "<advanced>"));
    console.info(`[settings-order-phone] groups=${JSON.stringify(marks)}`);
    expect(marks).toEqual([
      translate("settings.account.title"),
      "<plan panel>",
      translate("profiles.settingsGroup"),
      translate("settings.playback.title"),
      translate("settings.downloads.title"),
      translate("settings.language.title"),
      translate("settings.privacy.title"),
      translate("feedback.settingsGroup"),
      "<advanced>",
    ]);
    expect(tree.root.find((n) => String(n.type) === "MobileAccountPlanPanel").props.token).toBe("tok");
  });
});

describe("@req PLAY-RESUME-03[badger-mobile] Badger phone Settings → Advanced holds the show Play button choice", () => {
  it("lists Continue where I left off (selected by default) and In show order, and a pick saves to the profile", () => {
    server.readiness = null;
    const tree = render(createElement(SettingsScreen));
    expect(tree.root.findAll((n) => n.props.testID === "settings-show-play-rule"), "closed Advanced hides it").toHaveLength(0);
    const toggle = tree.root.find((n) => n.props.accessibilityLabel === "Advanced" && typeof n.props.onPress === "function");
    act(() => toggle.props.onPress());
    const row = tree.root.find((n) => String(n.type) === "ChoiceRow" && n.props.testID === "settings-show-play-rule");
    console.info(`[show-play-rule-phone] title=${row.props.title} options=${JSON.stringify(row.props.options)} value=${row.props.value}`);
    expect(row.props.title).toBe("Play button on a show");
    expect(row.props.options).toEqual([
      { value: "continue", label: "Continue where I left off" },
      { value: "show-order", label: "In show order" },
    ]);
    expect(row.props.value).toBe("continue");
    act(() => row.props.onChange("show-order"));
    expect(ctl.update).toHaveBeenCalledWith({ showPlayRule: "show-order" });
  });
});

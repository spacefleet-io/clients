/**
 * @test-id MOBILE-SHELL-SETUP-ERROR-REPORTS-TONE-001
 * @level component
 * @why Chris 2026-12-09 (chat): the phone's "Send error reports?" setup step looks like the computer's (PR #6194).
 *   "Don't send" stays preselected (reporting is opt-in, REL-LOG-06) but is drawn grey; "Send" is always in the app's
 *   accent, whichever is picked, with no "Recommended" badge: the radio alone shows the pick. Badger and Parrot phones
 *   both show this step through the shared `PhoneSetupFlow`, so it is rendered here once for both.
 * @covers packages/mobile-shell/src/setup/PhoneSetupFlow.tsx
 * @covers packages/mobile-shell/src/components/mobile-setup-step.tsx
 */
// @req REL-LOG-06[badger-mobile,parrot]
// @req UX-SETUP-03[badger-mobile]
// @req UX-SETUP-06[parrot]
import React from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({
  Platform: { isTV: false, OS: "android" },
  ActivityIndicator: "ActivityIndicator",
  BackHandler: { addEventListener: () => ({ remove: () => undefined }) },
  Image: "Image",
  Linking: { openURL: async () => undefined },
  Modal: "Modal",
  PermissionsAndroid: { request: async () => "granted", PERMISSIONS: {}, RESULTS: { GRANTED: "granted" } },
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  StyleSheet: { create: <T extends Record<string, unknown>>(styles: T) => styles, hairlineWidth: 1 },
  Text: "Text",
  View: "View",
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }));
vi.mock("react-native-svg", () => ({ SvgXml: "SvgXml" }));
vi.mock("lucide-react-native", () => ({ ArrowLeft: "ArrowLeft", Check: "Check", ChevronDown: "ChevronDown", ChevronRight: "ChevronRight", ChevronUp: "ChevronUp", Globe: "Globe" }));
vi.mock("../src/keyboard", () => ({ KeyboardAvoidingForm: "KeyboardAvoidingForm" }));
vi.mock("../src/logger", () => ({ scopeLogger: () => ({ info: (...args: unknown[]) => console.info("[setup-log]", ...args), warn: () => undefined }) }));
vi.mock("../src/i18n", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
  isMobileUiLanguage: () => true,
  MOBILE_UI_LANGUAGES: [{ code: "en", nativeName: "English" }],
}));
vi.mock("../src/components/mobile-render-boundary", () => ({
  MobileRenderBoundary: ({ children }: { children: React.ReactNode }) => children,
}));
const THEME = vi.hoisted(() => ({
  colors: { accent: "#ffb357", text: "#ffffff", textMuted: "#aaaaaa", textDim: "#777777", border: "#333333", surface: "#111111", surfaceRaised: "#222222", controlBorder: "#444444" },
  radius: { md: 12 },
  spacing: { sm: 8, md: 12, lg: 16 },
  font: { size: { md: 16, sm: 13 }, family: { sans: "Inter", display: "Inter" } },
  mascotSource: 1,
  accentTextHex: "#000000",
}));
vi.mock("../src/theme", () => ({ useMobileShellTheme: () => THEME }));

import { PhoneSetupFlow } from "../src/setup/PhoneSetupFlow";
import type { PhoneSetupProgress } from "../src/setup/phoneSetup";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const LOG = "[MOBILE-SHELL-SETUP-ERROR-REPORTS-TONE-001]";

const PROGRESS: PhoneSetupProgress = {
  step: "errorReports",
  done: false,
  pairedKey: true,
  language: "en",
  notifications: true,
  languageReconciled: true,
  titleLanguageAnswered: true,
  profileSetupAnswered: true,
};

const flat = (style: unknown): Record<string, unknown> =>
  Array.isArray(style) ? Object.assign({}, ...style.flat(Infinity).filter(Boolean)) : ((style ?? {}) as Record<string, unknown>);

let root: ReactTestRenderer;
const one = (testID: string): ReactTestInstance => {
  const found = root.root.findAll((n) => n.props.testID === testID && typeof n.type === "string");
  if (found.length !== 1) throw new Error(`expected one ${testID}, found ${found.length}`);
  return found[0];
};
/** The row's card, its label and its radio as drawn now. */
const look = (value: "send" | "decline") => {
  const row = one(`setup-choice-${value}`);
  const card = flat(row.props.style);
  const label = row.findAll((n) => (n.type as unknown) === "Text" && n.props.children === `errorReports.${value}`)[0];
  const dot = row.findAll((n) => n.props.testID === `setup-choice-${value}-dot`);
  return {
    checked: row.props.accessibilityState?.checked === true,
    border: String(card.borderColor),
    background: String(card.backgroundColor),
    label: String(flat(label.props.style).color),
    dot: dot.length === 1,
  };
};

const mount = async (sent: boolean[]) => {
  await act(async () => {
    root = create(
      <PhoneSetupFlow
        progress={PROGRESS}
        save={async () => undefined}
        onLanguage={() => undefined}
        notificationsBodyKey="setup.notifications.body"
        errorReports={{ initial: () => false, save: (send) => void sent.push(send) }}
      />,
    );
  });
};

const expectTones = (when: string) => {
  const send = look("send");
  const decline = look("decline");
  console.info(LOG, when, JSON.stringify({ send, decline }));
  // "Send": the app's accent on the border, the tint and the label, picked or not.
  expect(send.border.startsWith(THEME.colors.accent)).toBe(true);
  expect(send.background.startsWith(THEME.colors.accent)).toBe(true);
  expect(send.label).toBe(THEME.colors.accent);
  // "Don't send": grey, picked or not; no accent anywhere on the card or its label.
  expect(decline.border).toBe(THEME.colors.border);
  expect(decline.background.startsWith(THEME.colors.accent)).toBe(false);
  expect(decline.label).toBe(THEME.colors.textMuted);
  // No "Recommended" badge: only the two answers' own labels are on the step.
  const texts = root.root.findAll((n) => (n.type as unknown) === "Text").map((n) => [n.props.children].flat().join(""));
  expect(texts.some((text) => /recommend/i.test(text))).toBe(false);
};

describe("the phone setup's error-reports step (Badger and Parrot phones)", () => {
  it("preselects Don't send, drawn grey, while Send stays in the accent; the radio alone shows the pick", async () => {
    await mount([]);
    expect(look("decline").checked).toBe(true);
    expect(look("decline").dot).toBe(true);
    expect(look("send").checked).toBe(false);
    expect(look("send").dot).toBe(false);
    expectTones("decline picked");
  });

  it("picking Send moves only the radio, and Finish saves Send", async () => {
    const sent: boolean[] = [];
    await mount(sent);
    await act(async () => one("setup-choice-send").props.onPress());
    expect(look("send").checked).toBe(true);
    expect(look("send").dot).toBe(true);
    expect(look("decline").checked).toBe(false);
    expect(look("decline").dot).toBe(false);
    expectTones("send picked");
    await act(async () => one("setup-next").props.onPress());
    console.info(LOG, "saved", JSON.stringify(sent));
    expect(sent).toEqual([true]);
  });

  it("Finish without touching anything saves Don't send", async () => {
    const sent: boolean[] = [];
    await mount(sent);
    await act(async () => one("setup-next").props.onPress());
    expect(sent).toEqual([false]);
  });
});

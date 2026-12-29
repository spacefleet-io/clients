/**
 * @test-id MOBILE-SHELL-PHONE-LANGUAGE-CHOICE-001
 * @level unit
 * @req UX-I18N-07
 * @bugfix
 * @why The language list in a phone app's Settings ticks the language the app shows. It kept its own copy, read once
 *   when Settings opened, so a language changed on another device (applied by the next `/auth/me` while Settings is
 *   open) changed every text but left the tick on the old language.
 */
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const TAG = "[MOBILE-SHELL-PHONE-LANGUAGE-CHOICE-001]";

vi.mock("react-native", () => ({
  StyleSheet: { create: <T,>(styles: T) => styles, hairlineWidth: 1 },
  Switch: "Switch",
  Text: "Text",
  View: "View",
}));
vi.mock("../src/components", () => ({ MobileButton: "MobileButton", MobileErrorReportsLink: "MobileErrorReportsLink", SkyCover: "SkyCover" }));
vi.mock("../src/components/mobile-flag", () => ({ MobileFlag: "MobileFlag" }));
vi.mock("../src/components/mobile-setup-step", () => ({ MobileChoiceList: "MobileChoiceList" }));
vi.mock("../src/logger", () => ({ scopeLogger: () => ({ info: () => undefined, warn: () => undefined, error: () => undefined }) }));
vi.mock("../src/theme", () => ({ useMobileShellTheme: () => ({ colors: { text: "#fff", textMuted: "#aaa", border: "#333" } }) }));

import { changeLanguage, initI18n } from "../src/i18n";
import { PhoneLanguageChoice } from "../src/phone-app/settings-blocks";

let renderer: ReactTestRenderer | null = null;
const list = () => renderer!.root.find((node) => node.props.testID === "settings-language-list");
const ticked = (step: string): unknown => {
  const { selected } = list().props;
  console.info(TAG, step, { selected });
  return selected;
};

const mount = async (pick: (token: string | null, code: string) => Promise<void>) => {
  await act(async () => {
    renderer = create(<PhoneLanguageChoice body="body" token="t" pickSignedInLanguage={pick} />);
  });
};

beforeEach(async () => {
  // React's act() reads this flag off the global; the global type has no such field.
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  await initI18n("en");
  await changeLanguage("en");
});

afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = null;
});

describe("the language list in a phone app's Settings", () => {
  it("moves the tick when the account's language changes while Settings is open", async () => {
    await mount(async () => undefined);
    expect(ticked("mounted")).toBe("en");
    await act(async () => {
      await changeLanguage("fr");
    });
    expect(ticked("changed from another device")).toBe("fr");
  });

  it("saves a pick with the session's token and ticks it once the app shows it", async () => {
    const picks: Array<[string | null, string]> = [];
    await mount(async (token, code) => {
      picks.push([token, code]);
      await changeLanguage(code);
    });
    await act(async () => {
      list().props.onSelect("de");
    });
    console.info(TAG, "picks", picks);
    expect(picks).toEqual([["t", "de"]]);
    expect(ticked("picked")).toBe("de");
  });
});

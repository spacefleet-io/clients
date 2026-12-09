/**
 * "How should titles appear?" (ACCT-PROF-03) in Badger phone and TV: asked once per ACCOUNT, at first setup, only of
 * an account whose main profile was created since the question exists and that never answered it (on any profile);
 * outside the phone's first setup on its own screen right after the profile is picked (the TV), never over the first
 * setup (where it is a numbered step).
 *
 * @req ACCT-PROF-03[badger-mobile,badger-tv]
 */
import { describe, expect, it, vi } from "vitest";
import { TITLE_LANGUAGE_ASKED_SINCE } from "@space/shared/titleLanguage";
import { resolveNavigatorScreen } from "../src/navigation/resolveScreen";
import { accountNeedsTitleLanguage } from "../src/lib/titleLanguageQuestion";
import type { AccountTitleLanguageRead } from "../src/lib/accountTitleLanguage";
import { createFakeAsyncStorage } from "./harness";

const fakeStorage = createFakeAsyncStorage();

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: (key: string) => fakeStorage.getItem(key),
    setItem: (key: string, value: string) => fakeStorage.setItem(key, value),
    removeItem: (key: string) => fakeStorage.removeItem(key),
  },
}));
vi.mock("react-native", () => ({ Platform: { isTV: false, OS: "android" } }));

const NEW = { id: "p-new", name: "Kid", avatar: 1, avatarId: "fox" as const, createdAt: TITLE_LANGUAGE_ASKED_SINCE, isMain: false, features: {} };
const OLD = { id: "p-old", name: "Main", avatar: 0, avatarId: "raccoon" as const, createdAt: "2026-01-02T00:00:00.000Z", isMain: true, features: {} };

const NEW_MAIN = { ...OLD, id: "p-new-main", createdAt: TITLE_LANGUAGE_ASKED_SINCE };

describe("who is asked", () => {
  it("only an account created since the question exists that never answered, once; unknown until its settings are read", () => {
    const read = (value: string | null, ...answers: Array<unknown>): AccountTitleLanguageRead => ({
      value,
      main: null,
      profiles: answers.map((titleLanguage) => (titleLanguage === undefined ? null : ({ titleLanguage } as never))),
    });
    const cases: Array<[string, Array<typeof OLD | typeof NEW>, AccountTitleLanguageRead | null, boolean | null]> = [
      ["no profile listed yet", [], read(null), null],
      ["library settings not read", [NEW_MAIN], null, null],
      ["new account, never answered", [NEW_MAIN, NEW], read(null, undefined, undefined), true],
      ["answered on the account key", [NEW_MAIN, NEW], read("original", undefined, undefined), false],
      ["answered app on the account key", [NEW_MAIN, NEW], read("app"), false],
      ["a profile answered before it was account-wide", [NEW_MAIN, NEW], read(null, undefined, "original"), false],
      ["garbage answers", [NEW_MAIN, NEW], read("klingon", "klingon"), true],
      ["account from before the question", [OLD, NEW], read(null, undefined, undefined), false],
    ];
    for (const [label, profiles, answer, expected] of cases) {
      const got = accountNeedsTitleLanguage({ profiles }, answer);
      console.info("[title-language] needs", { label, got });
      expect(got, label).toBe(expected);
    }
  });
});

const gates = (patch: Partial<Parameters<typeof resolveNavigatorScreen>[0]> = {}) =>
  resolveNavigatorScreen({
    authLoading: false,
    user: { id: "u1" },
    contractIssue: null,
    formatTooNew: false,
    needsKey: false,
    errorReportsAnswered: true,
    initializing: false,
    datasetStatus: { core: true },
    profiles: "ready",
    ...patch,
  });

describe("where the standalone question shows", () => {
  it("right after the profile is picked and the library opens, before the app", () => {
    expect(gates({ titleLanguageQuestion: true })).toBe("title-language");
    expect(gates({ titleLanguageQuestion: false })).toBe("main");
    expect(gates({ titleLanguageQuestion: true, profiles: "choose" })).toBe("profiles");
    expect(gates({ titleLanguageQuestion: true, datasetStatus: { core: false } })).toBe("loading-library");
    expect(gates({ titleLanguageQuestion: true, needsKey: true })).toBe("onboarding");
  });

  it("never over the phone's open first setup, which asks it as a numbered step", () => {
    const setup = { done: false, step: "titleLanguage" as const, languageReconciled: true };
    expect(gates({ titleLanguageQuestion: true, setup })).toBe("setup");
    expect(gates({ titleLanguageQuestion: true, setup: { ...setup, done: true } })).toBe("title-language");
  });

  it("on the TV (no phone setup), the same screen once its profile is picked", () => {
    expect(gates({ titleLanguageQuestion: true, setup: undefined, tvLanguagePending: false })).toBe("title-language");
  });
});

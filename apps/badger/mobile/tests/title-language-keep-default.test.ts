/**
 * @test-id MOBILE-TITLE-LANGUAGE-KEEP-DEFAULT-001
 * @level integration
 * @bugfix @regression-proof
 *
 * "How should titles appear?" (ACCT-PROF-03) on Badger phone and TV (same code): keeping the preselected "App
 * language everywhere" and pressing Next is an answer, and it is saved (UX-SETUP-09). Found on the iPhone 0.1.2
 * Release build bd8ad72d9: the preselected value already read "app", nothing was written, the navigator still saw an
 * unanswered account and asked again forever (Next did nothing). The answer is now the account's synced library
 * setting `title_language_v2`; the real account-option store and question gate run, the library is an in-memory
 * stand-in with LibraryDb's `readSetting` / `writeSetting` / `getProfileSettings` / `onDataChanged` contract.
 *
 * @req UX-SETUP-09[badger-mobile,badger-tv]
 * @req ACCT-PROF-03[badger-mobile,badger-tv]
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseProfileSettings, scopedProfileSettingsKey, type ProfileSettings } from "@space/shared/profileSettings";
import type { ViewingScope } from "@space/shared/profileViewing";
import { TITLE_LANGUAGE_ASKED_SINCE } from "@space/shared/titleLanguage";
import { TITLE_LANGUAGE_SETTING_KEY } from "@space/shared/titleSets";
import {
  __resetAccountTitleLanguageForTests,
  accountTitleLanguageIdle,
  attachAccountTitleLanguage,
  getAccountTitleLanguageRead,
  type AccountTitleLanguageDb,
} from "../src/lib/accountTitleLanguage";
import { accountNeedsTitleLanguage, answerTitleLanguage } from "../src/lib/titleLanguageQuestion";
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

const TAG = "[title-language-keep-default]";
const log = (phase: string, data?: unknown) =>
  console.info(`${TAG} ${phase}${data === undefined ? "" : ` ${JSON.stringify(data)}`}`);

const createLibrary = () => {
  const values = new Map<string, string>();
  const writes: Array<{ key: string; value: string }> = [];
  return {
    values,
    writes,
    async readSetting(key: string): Promise<string | null> {
      return values.get(key) ?? null;
    },
    async writeSetting(key: string, value: string): Promise<void> {
      writes.push({ key, value });
      values.set(key, value);
    },
    async getProfileSettings(target: ViewingScope): Promise<ProfileSettings | null> {
      return parseProfileSettings(values.get(scopedProfileSettingsKey(target)));
    },
    onDataChanged: () => () => undefined,
  };
};

/** An account whose main profile was created after the question exists: it must answer once. */
const MAIN = { id: "main", createdAt: TITLE_LANGUAGE_ASKED_SINCE, isMain: true };
const snapshot = { profiles: [MAIN] } as unknown as Parameters<typeof accountNeedsTitleLanguage>[0];
const needsQuestion = () => accountNeedsTitleLanguage(snapshot, getAccountTitleLanguageRead());

const start = async (library: AccountTitleLanguageDb) => {
  const detach = attachAccountTitleLanguage({ db: library, profiles: () => [MAIN], subscribeProfiles: () => () => undefined });
  await accountTitleLanguageIdle();
  return detach;
};

beforeEach(() => {
  __resetAccountTitleLanguageForTests();
});

describe("@req UX-SETUP-09 keeping the preselected title language is an answer (phone and TV)", () => {
  it("Next on the preselected 'App language everywhere' saves it on the account and the question is not asked again", async () => {
    const library = createLibrary();
    const detach = await start(library);
    log("phase=before-answer", { needs: needsQuestion(), values: Object.fromEntries(library.values) });
    expect(needsQuestion(), "a new account that never answered is asked").toBe(true);

    log("phase=answer keep-default");
    answerTitleLanguage("app");
    await accountTitleLanguageIdle();
    log("phase=after-answer", { needs: needsQuestion(), writes: library.writes });
    expect(library.writes, "the kept default reaches the synced account setting").toEqual([{ key: TITLE_LANGUAGE_SETTING_KEY, value: "app" }]);
    expect(needsQuestion(), "the navigator moves on").toBe(false);

    log("phase=restart");
    detach();
    expect(needsQuestion(), "detached: unknown again").toBeNull();
    await start(library);
    log("phase=after-restart", { needs: needsQuestion() });
    expect(needsQuestion(), "answered for good: a restart does not ask again").toBe(false);
  });
});

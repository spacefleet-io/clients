/**
 * "How should titles appear?" is ONE value for the whole account (ACCT-PROF-03): the synced library setting
 * `title_language_v2`, written by the Settings control and the first-setup question, read back after a sync, with the
 * main profile's old per-profile answer as the fallback and no migration write. Asked once per account.
 *
 * @req ACCT-PROF-03[badger-mobile,badger-tv]
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProfileSettings } from "@space/shared/profileSettings";
import type { ViewingScope } from "@space/shared/profileViewing";
import { TITLE_LANGUAGE_SETTING_KEY } from "@space/shared/titleSets";
import {
  __resetAccountTitleLanguageForTests,
  accountTitleLanguageIdle,
  attachAccountTitleLanguage,
  getAccountTitleLanguage,
  getAccountTitleLanguageRead,
  setAccountTitleLanguage,
  type AccountTitleLanguageDb,
} from "../src/lib/accountTitleLanguage";

const log = (...args: unknown[]) => console.info("[account-title-language.test]", ...args);

const MAIN = { id: "main-id", isMain: true, createdAt: "2026-12-01T00:00:00.000Z" };
const KID = { id: "kid", isMain: false, createdAt: "2026-12-02T00:00:00.000Z" };

/** A library with `title_language_v2` and profile settings by profile id ("main" = the main scope). */
const fakeDb = (initial: { v2?: string | null; settings?: Record<string, ProfileSettings | null> }) => {
  const rows = new Map<string, string>();
  if (initial.v2) rows.set(TITLE_LANGUAGE_SETTING_KEY, initial.v2);
  const listeners = new Set<() => void>();
  const writes: Array<{ key: string; value: string }> = [];
  const db: AccountTitleLanguageDb = {
    readSetting: async (key) => rows.get(key) ?? null,
    writeSetting: async (key, value) => {
      writes.push({ key, value });
      rows.set(key, value);
    },
    getProfileSettings: async (scope: ViewingScope) => initial.settings?.[scope.prefix === "" ? "main" : scope.profileId!] ?? null,
    onDataChanged: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    db,
    writes,
    /** A sync brought this value for the account key. */
    syncIn: (value: string) => {
      rows.set(TITLE_LANGUAGE_SETTING_KEY, value);
      for (const listener of listeners) listener();
    },
  };
};

const attach = (db: AccountTitleLanguageDb, profiles = [MAIN, KID]) => attachAccountTitleLanguage({ db, profiles: () => profiles, subscribeProfiles: () => () => undefined });

beforeEach(() => __resetAccountTitleLanguageForTests());
afterEach(() => __resetAccountTitleLanguageForTests());

describe("account option", () => {
  it("is unknown until the library is read, then the account key", async () => {
    const { db } = fakeDb({ v2: "original" });
    expect(getAccountTitleLanguage()).toBeNull();
    attach(db);
    await accountTitleLanguageIdle();
    log("read", getAccountTitleLanguage());
    expect(getAccountTitleLanguage()).toBe("original");
  });

  it("falls back to the main profile's old answer, never another profile's, with no write", async () => {
    const { db, writes } = fakeDb({ settings: { main: { titleLanguage: "original" } as ProfileSettings, kid: { titleLanguage: "app" } as ProfileSettings } });
    attach(db);
    await accountTitleLanguageIdle();
    expect(getAccountTitleLanguage()).toBe("original");
    expect(writes).toEqual([]);
  });

  it("is the app language when nothing was ever answered", async () => {
    const { db } = fakeDb({});
    attach(db);
    await accountTitleLanguageIdle();
    expect(getAccountTitleLanguage()).toBe("app");
  });

  it("writes the library-wide key (never a profile-prefixed one), shows it at once and keeps it", async () => {
    const { db, writes } = fakeDb({});
    attach(db);
    await accountTitleLanguageIdle();
    setAccountTitleLanguage("original");
    expect(getAccountTitleLanguage()).toBe("original");
    await accountTitleLanguageIdle();
    log("writes", writes);
    expect(writes).toEqual([{ key: TITLE_LANGUAGE_SETTING_KEY, value: "original" }]);
    expect(getAccountTitleLanguage()).toBe("original");
  });

  it("follows a value that arrives through the sync", async () => {
    const { db, syncIn } = fakeDb({ v2: "app" });
    attach(db);
    await accountTitleLanguageIdle();
    expect(getAccountTitleLanguage()).toBe("app");
    syncIn("original");
    await vi.waitFor(() => expect(getAccountTitleLanguage()).toBe("original"));
  });

  it("drops a write made with no library open", () => {
    setAccountTitleLanguage("original");
    expect(getAccountTitleLanguage()).toBeNull();
  });
});

describe("first-setup question state", () => {
  it("hands the answers of every profile and the account key to the question", async () => {
    const { db } = fakeDb({ settings: { main: null, kid: { titleLanguage: "original" } as ProfileSettings } });
    attach(db);
    await accountTitleLanguageIdle();
    const read = getAccountTitleLanguageRead();
    log("read", read);
    expect(read?.value).toBeNull();
    expect(read?.profiles.map((settings) => settings?.titleLanguage)).toEqual([undefined, "original"]);
  });

  it("is not known (null) until the library is read, so the question never flashes", async () => {
    expect(getAccountTitleLanguageRead()).toBeNull();
    const { db } = fakeDb({});
    attach(db);
    expect(getAccountTitleLanguageRead()).toBeNull();
    await accountTitleLanguageIdle();
    expect(getAccountTitleLanguageRead()).not.toBeNull();
  });
});

/**
 * The phone and TV's background title-sets pass (ACCT-PROF-03, LIB-LANG-03): the account option and the ACCOUNT
 * language (never the screen's), the old library-wide language only as the old rows' language, one pass at a time
 * with one more after a request made while it runs, and nothing more once the library closed.
 *
 * @req ACCT-PROF-03[badger-mobile,badger-tv]
 * @req LIB-LANG-03[badger-mobile,badger-tv]
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FillTitleSetsDeps, FillTitleSetsResult } from "@space/metadata-client";
import type { ProfileSettings } from "@space/shared/profileSettings";
import type { ViewingScope } from "@space/shared/profileViewing";
import { TITLE_LANGUAGE_SETTING_KEY } from "@space/shared/titleSets";
import { LEGACY_LIBRARY_LANGUAGE_KEY, startTitleSets, type TitleSetsDb } from "../src/lib/titleSetsRunner";

/** Each pass the runner started, held open until the test finishes it. */
const passes: Array<{ deps: FillTitleSetsDeps; finish: (result: FillTitleSetsResult) => void }> = [];

vi.mock("@space/metadata-client", () => ({
  fillTitleSets: (deps: FillTitleSetsDeps) => {
    const { promise, resolve } = Promise.withResolvers<FillTitleSetsResult>();
    passes.push({ deps, finish: resolve });
    return promise;
  },
}));

const RESULT: FillTitleSetsResult = {
  checked: 0,
  lookups: 0,
  uploads: 0,
  setsWritten: 0,
  editsWritten: 0,
  notesCleared: 0,
  failed: 0,
  stopped: false,
};

type Stored = { v2?: string | null; legacy?: string | null; main?: ProfileSettings | null; caughtUp?: Promise<void> };

const fakeDb = ({ v2 = null, legacy = null, main = null, caughtUp = Promise.resolve() }: Stored): TitleSetsDb => ({
  listMedia: async () => [],
  readSetting: async (key) => (key === TITLE_LANGUAGE_SETTING_KEY ? v2 : key === LEGACY_LIBRARY_LANGUAGE_KEY ? legacy : null),
  writeSetting: async () => undefined,
  getProfileSettings: async (scope: ViewingScope) => (scope.prefix === "" ? main : null),
  whenCaughtUp: () => caughtUp,
});

beforeEach(() => {
  passes.length = 0;
});

describe("background runner", () => {
  const start = (db: TitleSetsDb, accountLanguage = () => "fr") => {
    const onChanged = vi.fn();
    const runner = startTitleSets({
      db,
      accountLanguage,
      details: vi.fn(),
      canSpend: async () => true,
      uploadArtwork: vi.fn(),
      onChanged,
      log: (event, detail) => console.info("[title-sets-runner]", event, JSON.stringify(detail)),
    });
    return { runner, onChanged };
  };

  it("passes the account language and the account option; the account key wins over the old main-profile answer", async () => {
    const { runner } = start(fakeDb({ v2: "original", legacy: "fr", main: { titleLanguage: "app" } as ProfileSettings }));
    runner.request("open");
    await vi.waitFor(() => expect(passes).toHaveLength(1));
    const { deps } = passes[0]!;
    console.info("[title-sets-runner] deps", deps.accountLanguage, deps.titleLanguage, deps.legacyLibraryLanguage);
    expect(deps.accountLanguage).toBe("fr");
    expect(deps.titleLanguage).toBe("original");
    expect(deps.legacyLibraryLanguage).toBe("fr");
    passes[0]!.finish(RESULT);
    await runner.idle();
  });

  it("falls back to the main profile's old answer, then to the app language", async () => {
    const old = start(fakeDb({ main: { titleLanguage: "original" } as ProfileSettings }));
    old.runner.request("open");
    await vi.waitFor(() => expect(passes).toHaveLength(1));
    expect(passes[0]!.deps.titleLanguage).toBe("original");
    passes[0]!.finish(RESULT);
    await old.runner.idle();

    const fresh = start(fakeDb({}));
    fresh.runner.request("open");
    await vi.waitFor(() => expect(passes).toHaveLength(2));
    expect(passes[1]!.deps.titleLanguage).toBe("app");
    passes[1]!.finish(RESULT);
    await fresh.runner.idle();
  });

  it("asks for the account language at each pass, so a changed account language is used by the next one", async () => {
    let language = "fr";
    const { runner } = start(fakeDb({}), () => language);
    runner.request("open");
    await vi.waitFor(() => expect(passes).toHaveLength(1));
    expect(passes[0]!.deps.accountLanguage).toBe("fr");
    language = "en";
    runner.request("account-language");
    passes[0]!.finish(RESULT);
    await vi.waitFor(() => expect(passes).toHaveLength(2));
    expect(passes[1]!.deps.accountLanguage).toBe("en");
    passes[1]!.finish(RESULT);
    await runner.idle();
  });

  it("re-reads the screens only when a pass wrote a set, an edit or cleared a note", async () => {
    const { runner, onChanged } = start(fakeDb({}));
    runner.request("open");
    await vi.waitFor(() => expect(passes).toHaveLength(1));
    passes[0]!.finish({ ...RESULT, setsWritten: 2 });
    await runner.idle();
    expect(onChanged).toHaveBeenCalledTimes(1);

    runner.request("option");
    await vi.waitFor(() => expect(passes).toHaveLength(2));
    passes[1]!.finish({ ...RESULT, checked: 5, lookups: 3 });
    await runner.idle();
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("runs one more pass, once, for requests made while one runs", async () => {
    const { runner, onChanged } = start(fakeDb({}));
    runner.request("open");
    await vi.waitFor(() => expect(passes).toHaveLength(1));
    runner.request("option");
    runner.request("tickets");
    passes[0]!.finish(RESULT);
    await vi.waitFor(() => expect(passes).toHaveLength(2));
    passes[1]!.finish(RESULT);
    await runner.idle();
    expect(passes).toHaveLength(2);
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("stops at the next title once the library closed and runs nothing more", async () => {
    const { runner } = start(fakeDb({}));
    runner.request("open");
    await vi.waitFor(() => expect(passes).toHaveLength(1));
    expect(passes[0]!.deps.shouldYield?.()).toBe(false);
    runner.request("option");
    runner.stop();
    expect(passes[0]!.deps.shouldYield?.()).toBe(true);
    passes[0]!.finish(RESULT);
    await runner.idle();
    runner.request("option");
    await runner.idle();
    expect(passes).toHaveLength(1);
  });

  it("@bugfix runs nothing until the library has caught up with the server once, then runs once for every request held", async () => {
    // #6314 review: a pass on the saved copy, before the first sync, stamped the title rows with a newer clock and
    // undid a newer edit or option made on another device while this one was closed.
    const caughtUp = Promise.withResolvers<void>();
    const { runner } = start(fakeDb({ caughtUp: caughtUp.promise }));
    runner.request("open");
    runner.request("option");
    await Promise.resolve();
    await new Promise((resolve) => setImmediate(resolve));
    console.info("[title-sets-runner] passes before the first sync", passes.length);
    expect(passes, "no pass before the first sync").toHaveLength(0);
    caughtUp.resolve();
    await vi.waitFor(() => expect(passes).toHaveLength(1));
    passes[0]!.finish(RESULT);
    await runner.idle();
    expect(passes, "the held requests ran as one pass").toHaveLength(1);
  });

  it("runs nothing once the library closed before its first sync", async () => {
    const caughtUp = Promise.withResolvers<void>();
    const { runner } = start(fakeDb({ caughtUp: caughtUp.promise }));
    runner.request("open");
    runner.stop();
    caughtUp.resolve();
    await caughtUp.promise;
    await new Promise((resolve) => setImmediate(resolve));
    await runner.idle();
    expect(passes).toHaveLength(0);
  });
});

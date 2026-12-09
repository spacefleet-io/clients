// @req ACCT-PROF-03
// @req LIB-LANG-03
// The per-film title sets, the user's edit and the account-wide "how titles appear" setting (Chris 2026-12-09):
// what each screen shows is picked at draw time, so no device ever rewrites a film's name.
import { describe, expect, it } from "vitest";
import {
  accountTitleLanguage,
  isCatalogueName,
  needsAccountTitleLanguageQuestion,
  parseTitleEdit,
  parseTitleSets,
  pickTitleArt,
  serializeTitleEdit,
  serializeTitleSets,
  shownSetLanguage,
  TITLE_LANGUAGE_SETTING_KEY,
  titleEditKey,
  titleSetsKey,
  wantedSetLanguages,
  withTitleSet,
  type TitleSets,
} from "../src/titleSets";
import { TITLE_LANGUAGE_ASKED_SINCE } from "../src/titleLanguage";

const log = (label: string, value: unknown) => console.log(`[title-sets.test] ${label}`, JSON.stringify(value));

// Black Hawk Down: the row holds the French title an fr device fetched; the Apple TV (en) used to put
// "Black Hawk Down" back, and the phone put the French one back, forever.
const blackHawk = {
  id: "9a794c6a",
  title: "La Chute du faucon noir",
  originalTitle: "Black Hawk Down",
  originalLanguage: "en",
  posterPath: "asset:row-poster",
  backdropPath: "asset:row-backdrop",
};

const blackHawkSets: TitleSets = {
  sets: {
    fr: { title: "La Chute du faucon noir", posterPath: "asset:fr-poster", backdropPath: "asset:fr-backdrop" },
    en: { title: "Black Hawk Down", posterPath: "asset:en-poster", backdropPath: "/catalog-en-backdrop.jpg" },
  },
  fetchedAt: "2026-12-09T10:00:00.000Z",
};

describe("keys", () => {
  it("are library-wide, never profile-prefixed", () => {
    expect(titleSetsKey("m1")).toBe("title_sets_v2:m1");
    expect(titleEditKey("m1")).toBe("title_edit_v2:m1");
    expect(TITLE_LANGUAGE_SETTING_KEY).toBe("title_language_v2");
  });
});

describe("title sets record", () => {
  it("round-trips and drops unreadable sets", () => {
    const text = serializeTitleSets(blackHawkSets);
    log("serialized", text);
    expect(parseTitleSets(text)).toEqual(blackHawkSets);
    expect(parseTitleSets("")).toBeNull();
    expect(parseTitleSets("{bad")).toBeNull();
    expect(parseTitleSets(JSON.stringify({ v: 3, sets: {} }))).toBeNull();
    expect(
      parseTitleSets(JSON.stringify({ v: 2, sets: { fr: { title: "", posterPath: null }, EN: { title: "X" } }, fetchedAt: "t" }))
    ).toEqual({ sets: { en: { title: "X", posterPath: null, backdropPath: null } }, fetchedAt: "t" });
  });

  it("is serialized in a stable order, so two devices writing the same facts write the same text", () => {
    const a = serializeTitleSets({ sets: { fr: blackHawkSets.sets.fr, en: blackHawkSets.sets.en }, fetchedAt: "t" });
    const b = serializeTitleSets({ sets: { en: blackHawkSets.sets.en, fr: blackHawkSets.sets.fr }, fetchedAt: "t" });
    expect(a).toBe(b);
  });

  it("adds a set without losing the others", () => {
    const next = withTitleSet(blackHawkSets, "de", { title: "Black Hawk Down", posterPath: null, backdropPath: null }, "t2");
    expect(Object.keys(next.sets).sort()).toEqual(["de", "en", "fr"]);
    expect(next.fetchedAt).toBe("t2");
    expect(withTitleSet(null, "fr", blackHawkSets.sets.fr, "t3").sets).toEqual({ fr: blackHawkSets.sets.fr });
  });
});

describe("the user's edit", () => {
  it("round-trips; a cleared edit reads as none", () => {
    const edit = { title: "BHD (director's cut)", posterPath: null, backdropPath: null, updatedAt: "t" };
    expect(parseTitleEdit(serializeTitleEdit(edit))).toEqual(edit);
    expect(parseTitleEdit("")).toBeNull();
    expect(parseTitleEdit(JSON.stringify({ v: 2, title: "", posterPath: null, backdropPath: null }))).toBeNull();
  });
});

describe("pickTitleArt", () => {
  it("shows the account language's set, whatever the device's screen language", () => {
    const shown = pickTitleArt(blackHawk, { sets: blackHawkSets, edit: null, titleLanguage: "app", accountLanguage: "fr" });
    log("fr app", shown);
    expect(shown).toMatchObject({ title: "La Chute du faucon noir", posterPath: "asset:fr-poster", backdropPath: "asset:fr-backdrop" });
  });

  it("an English account sees the English set from the same stored facts", () => {
    const shown = pickTitleArt(blackHawk, { sets: blackHawkSets, edit: null, titleLanguage: "app", accountLanguage: "en" });
    log("en app", shown);
    // The English backdrop is still a catalog path (not copied yet): the row's picture stays until it is.
    expect(shown).toMatchObject({ title: "Black Hawk Down", posterPath: "asset:en-poster", backdropPath: "asset:row-backdrop" });
  });

  it("Original version shows the original set for a Latin original", () => {
    const shown = pickTitleArt(blackHawk, { sets: blackHawkSets, edit: null, titleLanguage: "original", accountLanguage: "fr" });
    expect(shown.title).toBe("Black Hawk Down");
  });

  it("Original version keeps the account set for a non-Latin original", () => {
    const bardock = { ...blackHawk, id: "b", title: "x", originalTitle: "ドラゴンボールZ", originalLanguage: "ja" };
    const sets: TitleSets = {
      sets: {
        fr: { title: "Dragon Ball Z - Le Père de Son Gokû", posterPath: null, backdropPath: null },
        ja: { title: "ドラゴンボールZ", posterPath: null, backdropPath: null },
      },
      fetchedAt: "t",
    };
    expect(pickTitleArt(bardock, { sets, edit: null, titleLanguage: "original", accountLanguage: "fr" }).title).toBe(
      "Dragon Ball Z - Le Père de Son Gokû"
    );
  });

  it("an account-language title in non-Latin letters falls back to the English set", () => {
    const sets: TitleSets = {
      sets: {
        ru: { title: "Чёрный ястреб", posterPath: null, backdropPath: null },
        en: { title: "Black Hawk Down", posterPath: null, backdropPath: null },
      },
      fetchedAt: "t",
    };
    expect(pickTitleArt(blackHawk, { sets, edit: null, titleLanguage: "app", accountLanguage: "ru" }).title).toBe("Black Hawk Down");
  });

  it("without a set for the language, the row is shown", () => {
    const shown = pickTitleArt(blackHawk, { sets: null, edit: null, titleLanguage: "app", accountLanguage: "de" });
    expect(shown).toEqual(blackHawk);
  });

  it("the user's edit always wins, with either option", () => {
    const edit = { title: "Mon film", posterPath: "asset:mine", backdropPath: null, updatedAt: "t" };
    for (const titleLanguage of ["app", "original"] as const) {
      const shown = pickTitleArt(blackHawk, { sets: blackHawkSets, edit, titleLanguage, accountLanguage: "fr" });
      log(`edit ${titleLanguage}`, shown);
      expect(shown.title).toBe("Mon film");
      expect(shown.posterPath).toBe("asset:mine");
    }
  });

  it("keeps every other field of the item", () => {
    const item = { ...blackHawk, year: 2001 };
    expect(pickTitleArt(item, { sets: blackHawkSets, edit: null, titleLanguage: "app", accountLanguage: "en" }).year).toBe(2001);
  });
});

describe("which sets a film needs", () => {
  it("account language and the Latin original; English only when the account title is not Latin", () => {
    expect(wantedSetLanguages(blackHawk, "fr")).toEqual(["fr", "en"]);
    expect(wantedSetLanguages(blackHawk, "en")).toEqual(["en"]);
    expect(wantedSetLanguages({ originalTitle: "ドラゴンボールZ", originalLanguage: "ja" }, "fr")).toEqual(["fr"]);
    expect(wantedSetLanguages(blackHawk, "ru", { title: "Чёрный ястреб" })).toEqual(["ru", "en"]);
    expect(wantedSetLanguages({ originalTitle: "La Haine", originalLanguage: "fr" }, "ru", { title: "Ненависть" })).toEqual([
      "ru",
      "fr",
      "en",
    ]);
  });

  it("names the set language each option shows, for the picture copy", () => {
    expect(shownSetLanguage(blackHawk, blackHawkSets, "app", "fr")).toBe("fr");
    expect(shownSetLanguage(blackHawk, blackHawkSets, "original", "fr")).toBe("en");
    expect(shownSetLanguage(blackHawk, null, "app", "fr")).toBeNull();
  });
});

describe("rename detection", () => {
  it("a catalogue name, whatever its case or spacing, is not a rename", () => {
    expect(isCatalogueName("La Chute du faucon noir", ["Black Hawk Down", "La Chute du faucon noir"])).toBe(true);
    expect(isCatalogueName("  black hawk  down ", ["Black Hawk Down"])).toBe(true);
    expect(isCatalogueName("Mon film à moi", ["Black Hawk Down", null, undefined])).toBe(false);
  });
});

describe("account-wide setting", () => {
  it("reads the account key, else the main profile's old answer, else the default", () => {
    expect(accountTitleLanguage("original", { titleLanguage: "app" })).toBe("original");
    expect(accountTitleLanguage(null, { titleLanguage: "original" })).toBe("original");
    expect(accountTitleLanguage("garbage", null)).toBe("app");
  });

  it("asks once per account: a recent account with no answer anywhere", () => {
    const recent = { createdAt: TITLE_LANGUAGE_ASKED_SINCE };
    const old = { createdAt: "2026-01-01T00:00:00.000Z" };
    expect(needsAccountTitleLanguageQuestion(recent, null, [])).toBe(true);
    expect(needsAccountTitleLanguageQuestion(recent, "app", [])).toBe(false);
    expect(needsAccountTitleLanguageQuestion(recent, null, [{ titleLanguage: "original" }])).toBe(false);
    expect(needsAccountTitleLanguageQuestion(old, null, [])).toBe(false);
  });
});

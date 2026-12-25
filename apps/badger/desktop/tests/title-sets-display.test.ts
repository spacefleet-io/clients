/**
 * @test-id LIB-LANG-03-DESKTOP-001
 * @level unit (the display helper every desktop screen goes through)
 * @req LIB-LANG-03
 * @req ACCT-PROF-03
 *
 * Why this exists: Black Hawk Down (an English film) was shown "La Chute du faucon noir" on the phone (French) and
 * "Black Hawk Down" on the Apple TV (English), and each device rewrote the one synced row to its own language
 * (issue #6314). A screen now picks the shown title from the film's per-language sets, the user's edit and the
 * account-wide option plus the ACCOUNT language; the row is never rewritten.
 */
import { describe, expect, it } from "vitest";
import { parseTitleEdit, serializeTitleEdit, serializeTitleSets, titleEditKey, titleSetsKey } from "@space/shared/titleSets";
import { accountTitleOptionOf, displayedTitleArt, titleEditChange, titleSetsOf } from "../src/renderer/src/lib/titleSetsDisplay";

const T = "[title-sets-display]";

const ROW = {
  id: "m1",
  title: "Black Hawk Down",
  originalTitle: "Black Hawk Down",
  originalLanguage: "en",
  posterPath: "asset:image/jpeg::assets/row-poster",
  backdropPath: "asset:image/jpeg::assets/row-backdrop",
};

const setting = (value: string) => ({ value, updatedAt: "2026-12-09T00:00:00.000Z" });

const SETTINGS = {
  [titleSetsKey("m1")]: setting(
    serializeTitleSets({
      sets: {
        fr: { title: "La Chute du faucon noir", posterPath: "asset:image/jpeg::assets/fr-poster", backdropPath: "/catalogueOnly.jpg" },
        en: { title: "Black Hawk Down", posterPath: "asset:image/jpeg::assets/en-poster", backdropPath: null },
      },
      fetchedAt: "2026-12-09T00:00:00.000Z",
    })
  ),
};

describe("title sets display", () => {
  it("@req LIB-LANG-03 option app + account language fr shows the French set, the row stays untouched", () => {
    const shown = displayedTitleArt(ROW, SETTINGS, "app", "fr");
    console.info(`${T} app/fr`, shown.title, shown.posterPath, shown.backdropPath);
    expect(shown.title).toBe("La Chute du faucon noir");
    expect(shown.posterPath).toBe("asset:image/jpeg::assets/fr-poster");
    // A catalogue path is not a copied picture: the row's own backdrop stays.
    expect(shown.backdropPath).toBe(ROW.backdropPath);
    expect(ROW.title).toBe("Black Hawk Down");
  });

  it("@req LIB-LANG-03 option original shows the film's own title whatever the account language", () => {
    const shown = displayedTitleArt(ROW, SETTINGS, "original", "fr");
    console.info(`${T} original/fr`, shown.title, shown.posterPath);
    expect(shown.title).toBe("Black Hawk Down");
    expect(shown.posterPath).toBe("asset:image/jpeg::assets/en-poster");
  });

  it("@req ACCT-PROF-03 the user's edit always wins, field by field, under both options", () => {
    const withEdit = {
      ...SETTINGS,
      [titleEditKey("m1")]: setting(serializeTitleEdit({ title: "Ma version", posterPath: null, backdropPath: "asset:image/jpeg::assets/my-backdrop", updatedAt: "2026-12-09T01:00:00.000Z" })),
    };
    for (const option of ["app", "original"] as const) {
      const shown = displayedTitleArt(ROW, withEdit, option, "fr");
      console.info(`${T} edit/${option}`, shown.title, shown.posterPath, shown.backdropPath);
      expect(shown.title).toBe("Ma version");
      expect(shown.backdropPath).toBe("asset:image/jpeg::assets/my-backdrop");
    }
    // The poster the user did not touch still follows the option.
    expect(displayedTitleArt(ROW, withEdit, "app", "fr").posterPath).toBe("asset:image/jpeg::assets/fr-poster");
  });

  it("@req LIB-LANG-03 a restored edit (\"\") shows the set again; a film without sets shows its row", () => {
    const cleared = { ...SETTINGS, [titleEditKey("m1")]: setting("") };
    expect(displayedTitleArt(ROW, cleared, "app", "fr").title).toBe("La Chute du faucon noir");
    const none = displayedTitleArt(ROW, {}, "app", "fr");
    expect(none).toBe(ROW);
    expect(titleSetsOf({}, "m1")).toBeNull();
  });

  it("@req ACCT-PROF-03 the option is the account key, else the main profile's earlier answer, else app", () => {
    expect(accountTitleOptionOf({ title_language_v2: setting("original") }, null)).toBe("original");
    expect(accountTitleOptionOf({}, { titleLanguage: "original" })).toBe("original");
    expect(accountTitleOptionOf({ title_language_v2: setting("app") }, { titleLanguage: "original" })).toBe("app");
    expect(accountTitleOptionOf({}, null)).toBe("app");
  });

  it("@req ACCT-PROF-03 the edit form stores only what the user changed against the shown values", () => {
    const shown = { title: "La Chute du faucon noir", posterPath: "p-fr", backdropPath: "b-fr" };
    const now = "2026-12-09T10:00:00.000Z";
    const untouched = titleEditChange(shown, { ...shown }, now, null);
    console.log(T, "untouched", untouched);
    expect(untouched.record).toBeNull();

    const renamed = titleEditChange(shown, { ...shown, title: "  Mon titre " }, now, null);
    console.log(T, "renamed", renamed);
    expect(renamed.title).toBe("Mon titre");
    expect(parseTitleEdit(renamed.record)).toEqual({ title: "Mon titre", posterPath: null, backdropPath: null, updatedAt: now, confirmed: true });

    const repainted = titleEditChange(shown, { ...shown, posterPath: "new-poster" }, now, null);
    expect(parseTitleEdit(repainted.record)).toEqual({ title: null, posterPath: "new-poster", backdropPath: null, updatedAt: now });
  });

  it("@req ACCT-PROF-03 saving the edit form keeps the parts of an earlier edit the user did not touch", () => {
    const now = "2026-12-09T11:00:00.000Z";
    const stored = { title: "Foo", posterPath: null, backdropPath: "b-edit", updatedAt: "2026-12-01T00:00:00.000Z" };
    // The form shows the picked values, which already include the stored edit.
    const shown = { title: "Foo", posterPath: "p-fr", backdropPath: "b-edit" };
    const repainted = titleEditChange(shown, { ...shown, posterPath: "new-poster" }, now, stored);
    console.log(T, "repainted over edit", repainted);
    expect(parseTitleEdit(repainted.record)).toEqual({ title: "Foo", posterPath: "new-poster", backdropPath: "b-edit", updatedAt: now });

    const untouched = titleEditChange(shown, { ...shown }, now, stored);
    expect(untouched.record).toBeNull();

    const renamed = titleEditChange(shown, { ...shown, title: "Bar" }, now, stored);
    expect(parseTitleEdit(renamed.record)).toEqual({ title: "Bar", posterPath: null, backdropPath: "b-edit", updatedAt: now, confirmed: true });
  });
});

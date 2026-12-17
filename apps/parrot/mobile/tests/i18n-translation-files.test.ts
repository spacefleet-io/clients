/**
 * @test-id PARROT-MOBILE-I18N-FILES-001
 * @level unit
 * @bugfix @regression-proof
 * @why Found on the emulator (2026-11-08, PixelAndroidQA): about 30 texts of Parrot phone (sign-in, library key,
 *   library, player, Settings and navigation titles) were written in English in the code, so a French phone showed
 *   them in English. Every word now comes from the translation files, and this guard fails on a key the code asks
 *   for that a file lacks, or on text written straight into a screen.
 *   Chris (2026-12-12, chat, jobs panel): "make sure all text in all apps is translated". French still showed
 *   "Aucun titre liké" (an anglicism), so the guard now also checks the wording rules of UX-I18N-02 over Parrot's
 *   files and the shared Parrot shell texts: French accents and plain words, German "du", Dutch "je", Spanish "tú".
 *
 * Parrot's words are the shared phone texts (packages/mobile-shell/src/i18n) plus its own `parrot.*` texts
 * (src/i18n), in English, French, Dutch, German and Spanish (UX-I18N-01, UX-I18N-02):
 *  - Parrot's five files define the same keys (plural forms compared by base key) with the same `{{placeholders}}`,
 *    and no French, Dutch, German or Spanish value is empty or left in English,
 *  - every key the code asks for (`t("a.b")`, `translate("a.b")`, and the prefix of a `t(\`a.${x}\`)` template) exists
 *    in English, so in all five,
 *  - no screen, setup step or App.tsx writes user-facing text directly in the code (JSX text, text props),
 *  - every value follows the wording rules of `@space/parrot-core/wording-rules`.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import sharedEn from "@space/mobile-shell/i18n/en.json";
import { SHELL_DE, SHELL_EN, SHELL_ES, SHELL_FR, SHELL_NL } from "@space/parrot-core/shell-strings";
import { wordingProblems, type WordingLanguage } from "@space/parrot-core/wording-rules";
import { frenchTypographyProblems } from "@space/shared/frenchTypography";
import { profilesTexts } from "@space/shared/profileTexts";
import { withAccountDeletionLabels } from "@space/shared/accountDeletionLabels";
import de from "../src/i18n/de.json";
import en from "../src/i18n/en.json";
import es from "../src/i18n/es.json";
import fr from "../src/i18n/fr.json";
import nl from "../src/i18n/nl.json";
import { withProviderSignInTexts } from "@space/shared/providerSignIn";

type Tree = { [key: string]: string | Tree };

const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;
const APP = resolve(__dirname, "..");
const REPO = resolve(APP, "../../..");

const flatten = (tree: Tree, prefix = ""): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(tree)) {
    if (typeof value === "string") out[`${prefix}${key}`] = value;
    else Object.assign(out, flatten(value, `${prefix}${key}.`));
  }
  return out;
};

const enFlat = flatten(en);
const TRANSLATIONS: ReadonlyArray<readonly [string, Record<string, string>]> = [
  ["fr", flatten(fr)],
  ["nl", flatten(nl)],
  ["de", flatten(de)],
  ["es", flatten(es)],
];
const baseKeys = (flat: Record<string, string>) => new Set(Object.keys(flat).map((k) => k.replace(PLURAL_SUFFIX, "")));
const placeholders = (value: string) => [...value.matchAll(/\{\{\s*(\w+)[^}]*\}\}/g)].map((m) => m[1]!).sort();

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return walk(full);
    return /\.(ts|tsx)$/.test(name) ? [full] : [];
  });

const SOURCES = [join(APP, "App.tsx"), ...walk(join(APP, "src"))];
// Test files (src/tv/*.test.tsx) hold fixtures, not text a user sees: skipped as in Badger's scan (UX-I18N-02).
const UI_SOURCES = SOURCES.filter((f) => f.endsWith(".tsx") && !f.endsWith(".test.tsx"));
const stripComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

describe("Parrot phone translation files", () => {
  /** @req UX-I18N-01[parrot] */
  it("English, French, Dutch, German and Spanish define the same Parrot keys", () => {
    const enKeys = baseKeys(enFlat);
    for (const [language, flat] of TRANSLATIONS) {
      const keys = baseKeys(flat);
      const missing = [...enKeys].filter((k) => !keys.has(k));
      const extra = [...keys].filter((k) => !enKeys.has(k));
      console.info(`[PARROT-I18N] en keys=${enKeys.size} ${language} keys=${keys.size} missing=${JSON.stringify(missing)} extra=${JSON.stringify(extra)}`);
      expect({ language, missing, extra }).toEqual({ language, missing: [], extra: [] });
    }
  });

  /** @req UX-I18N-01[parrot] */
  it("no French, Dutch, German or Spanish value is empty or left in English", () => {
    // Words that are the same in both languages, checked by hand.
    const COGNATES: Record<string, true> = {
      "fr parrot.player.position": true,
      "de parrot.player.position": true,
      // The tab bar's "Playlists" is the word French, Dutch, German and Spanish music apps use (UX-PHONE-12).
      ...Object.fromEntries(["fr", "nl", "de", "es"].map((language) => [`${language} parrot.nav.playlistsTab`, true as const])),
      ...Object.fromEntries(
        ["fr", "nl"].flatMap((language) =>
          ["parrot.library.view.albums", "parrot.library.albums_one", "parrot.library.albums_other"].map((key) => [`${language} ${key}`, true as const])
        )
      ),
      // The artist page's release kinds (PAR-LOOK-06): French, Dutch and German music apps say "Album" and "Single".
      ...Object.fromEntries(
        ["fr", "nl", "de"].flatMap((language) => ["parrot.artist.album", "parrot.artist.single"].map((key) => [`${language} ${key}`, true as const]))
      ),
    };
    for (const [language, flat] of TRANSLATIONS) {
      const empty = Object.entries(flat).filter(([, v]) => v.trim() === "").map(([k]) => k);
      const sameAsEnglish = Object.keys(flat).filter(
        (k) => enFlat[k] === flat[k] && /[A-Za-z]{4,}/.test(flat[k]!.replace(/\{\{[^}]*\}\}/g, "")) && !COGNATES[`${language} ${k}`]
      );
      console.info(`[PARROT-I18N] ${language} empty=${JSON.stringify(empty)} sameAsEnglish=${JSON.stringify(sameAsEnglish)}`);
      expect({ language, empty, sameAsEnglish }).toEqual({ language, empty: [], sameAsEnglish: [] });
    }
  });

  /** @req UX-I18N-02[parrot] */
  it("every translation keeps the {{placeholders}} of the English text", () => {
    const mismatches: string[] = [];
    for (const [language, flat] of TRANSLATIONS) {
      for (const [key, value] of Object.entries(flat)) {
        const english = enFlat[key] ?? enFlat[key.replace(PLURAL_SUFFIX, "_other")];
        if (english === undefined) continue;
        if (JSON.stringify(placeholders(english)) !== JSON.stringify(placeholders(value))) mismatches.push(`${language} ${key}`);
      }
    }
    expect(mismatches).toEqual([]);
  });

  /** @req UX-I18N-02[parrot] */
  it("every key the code looks up exists in the shared or Parrot English file", () => {
    // `shell.*`: the Parrot texts every surface shares (@space/parrot-core), which `src/lib/i18n.ts` nests under `shell.`.
    const shellKeys = Object.keys(SHELL_EN).map((key) => `shell.${key}`);
    // `profiles.*`, the labels on the way to account deletion (`settings.account.deleteAccount`) and the Google, Apple
    // and Microsoft sign-in words (`login.provider.*`): texts every app shares, added by the phone shell's i18n
    // (`withProfilesTexts`, `withAccountDeletionLabels`, `withProviderSignInTexts`).
    const sharedKeys = baseKeys(flatten(withProviderSignInTexts(withAccountDeletionLabels({ profiles: profilesTexts.en }, "mobile", "en"), "en") as Tree));
    const known = new Set([...baseKeys(flatten(sharedEn as Tree)), ...baseKeys(enFlat), ...shellKeys, ...sharedKeys]);
    const missing: string[] = [];
    let lookups = 0;
    for (const file of SOURCES) {
      const text = stripComments(readFileSync(file, "utf8"));
      for (const m of text.matchAll(/(?<![\w.])(?:t|translate)\(\s*["']([A-Za-z][\w.]*)["']/g)) {
        lookups += 1;
        if (!known.has(m[1]!)) missing.push(`${relative(REPO, file)}: ${m[1]}`);
      }
      // `t(\`parrot.key.errors.${result}\`)`: the prefix must hold keys.
      for (const m of text.matchAll(/(?<![\w.])(?:t|translate)\(\s*`([A-Za-z][\w.]*\.)\$\{/g)) {
        lookups += 1;
        if (![...known].some((key) => key.startsWith(m[1]!))) missing.push(`${relative(REPO, file)}: ${m[1]}*`);
      }
    }
    console.info(`[PARROT-I18N] lookups=${lookups} missing=${JSON.stringify(missing)}`);
    expect(lookups).toBeGreaterThan(60);
    expect(missing).toEqual([]);
  });

  /** @req UX-I18N-02[parrot] */
  it("no screen, setup step or App.tsx writes user-facing text directly in the code", () => {
    const TEXT_PROP = "title|label|placeholder|accessibilityLabel|accessibilityHint|message|subtitle|hint|description|body|text";
    const offenders: string[] = [];
    for (const file of UI_SOURCES) {
      const text = stripComments(readFileSync(file, "utf8"));
      const where = (index: number) => `${relative(REPO, file)}:${text.slice(0, index).split("\n").length}`;
      for (const m of text.matchAll(/(?<!=)>\s*([A-Za-zÀ-ÿ][^<>{}=;]*[A-Za-zÀ-ÿ?!.:])\s*</g)) {
        if (/[a-z]\s+[a-z]|^[A-Z][a-z]{3,}/.test(m[1]!)) offenders.push(`${where(m.index!)} jsx text "${m[1]!.trim()}"`);
      }
      for (const m of text.matchAll(new RegExp(`\\b(?:${TEXT_PROP})=\\"([^\\"]*[a-zà-ÿ]{3}[^\\"]*)\\"`, "g"))) offenders.push(`${where(m.index!)} prop "${m[1]}"`);
      for (const m of text.matchAll(/\b(?:title|accessibilityLabel):\s*["']([^"']*[a-z]{3}[^"']*)["']/g)) offenders.push(`${where(m.index!)} option "${m[1]}"`);
    }
    console.info(`[PARROT-I18N] ui files scanned=${UI_SOURCES.length} offenders=${JSON.stringify(offenders, null, 1)}`);
    expect(offenders).toEqual([]);
  });

  /** @req UX-I18N-02[parrot] */
  it("every Parrot phone text follows the wording rules: accents and plain words in French, du, je and tú", () => {
    const files: [WordingLanguage, Tree, Record<string, string>][] = [
      ["en", en as Tree, SHELL_EN],
      ["fr", fr as Tree, SHELL_FR],
      ["nl", nl as Tree, SHELL_NL],
      ["de", de as Tree, SHELL_DE],
      ["es", es as Tree, SHELL_ES],
    ];
    const problems = files.flatMap(([language, file, shell]) => [
      ...wordingProblems(language, flatten(file), language),
      ...wordingProblems(language, shell, `shell.${language}`),
    ]);
    console.info(`[PARROT-MOBILE-I18N-FILES-001] wording problems=${JSON.stringify(problems, null, 1)}`);
    expect(problems).toEqual([]);
  });

  /** @req UX-I18N-15[parrot] */
  it("French phone text puts a narrow no-break space before : ; ? ! % and inside « »", () => {
    const problems = [...frenchTypographyProblems(flatten(fr as Tree), "fr"), ...frenchTypographyProblems(SHELL_FR, "shell.fr")];
    console.info(`[PARROT-MOBILE-I18N-FILES-001] french typography problems=${JSON.stringify(problems, null, 1)}`);
    expect(problems).toEqual([]);
  });
});

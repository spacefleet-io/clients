/**
 * @test-id PARROT-DESKTOP-I18N-001
 * @level unit
 * @bugfix @regression-proof
 * @why Chris 2026-12-12 (chat, jobs panel): "make sure all text in all apps is translated". Parrot desktop speaks
 *   English, French, Dutch, German and Spanish (UX-I18N-02): every language has every key with the same `{name}`
 *   placeholders and is really translated, every key the screens ask for exists, no screen writes English of its own
 *   (JSX text, text props, the main process's file-dialog names), dates follow the chosen language, and the words
 *   are right: French accented, plain and free of anglicisms ("likés", "tags"), German "du" with real umlauts,
 *   Dutch "je", Spanish "tú", and SpaceFleet in one word (`@space/parrot-core/wording-rules`).
 * @covers apps/parrot/desktop/src/renderer/src/i18n.ts
 * @covers packages/parrot-core/src/shellStrings.ts
 * @covers packages/parrot-core/src/importStrings.ts
 * @covers apps/parrot/desktop/src/main/dialogStrings.ts
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { wordingProblems } from "@space/parrot-core/wording-rules";
import { keyChangeStrings } from "@space/shared/keyChangeText";
import { describe, expect, it } from "vitest";
import { DIALOG_STRINGS } from "../src/main/dialogStrings";
import { PARROT_STRINGS } from "../src/renderer/src/i18n";

const ID = "PARROT-DESKTOP-I18N-001";
const ROOT = join(__dirname, "..");
const LANGUAGES = ["en", "fr", "nl", "de", "es"] as const;
const en = PARROT_STRINGS.en as Record<string, string>;
const placeholders = (value: string) => [...value.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();
const stripComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
const sources = (dir: string, ext: RegExp) =>
  walk(join(ROOT, dir))
    .filter((path) => ext.test(path))
    .map((path) => ({ name: relative(ROOT, path), text: stripComments(readFileSync(path, "utf8")) }));
/** The screens, with the import cards every desktop app shares: they look up this app's words. */
const RENDERER = [...sources("src/renderer/src", /\.(ts|tsx)$/), ...sources("../../../packages/desktop-shell/src/import-jobs", /list\.tsx$/)];
const MAIN = sources("src/main", /\.ts$/);
/** Brand names are never translated (UX-I18N-02). */
const BRANDS = new Set(["Parrot", "Badger", "SpaceFleet"]);

describe("Parrot desktop translations @req UX-I18N-02[parrot]", () => {
  /** @req UX-I18N-02[parrot] */
  it("every language has every English key, the same placeholders and no empty value", () => {
    for (const language of LANGUAGES) {
      const values = PARROT_STRINGS[language] as Record<string, string>;
      const missing = Object.keys(en).filter((key) => !(key in values));
      const extra = Object.keys(values).filter((key) => !(key in en));
      const wrong = Object.keys(en).filter((key) => JSON.stringify(placeholders(values[key] ?? "")) !== JSON.stringify(placeholders(en[key]!)));
      const empty = Object.keys(values).filter((key) => !values[key]!.trim());
      console.info(`[${ID}] ${language}: keys=${Object.keys(values).length} missing=${JSON.stringify(missing)} extra=${JSON.stringify(extra)} placeholders=${JSON.stringify(wrong)} empty=${JSON.stringify(empty)}`);
      expect({ missing, extra, wrong, empty }).toEqual({ missing: [], extra: [], wrong: [], empty: [] });
    }
  });

  /** @req UX-I18N-02[parrot] */
  it("every other language is really translated: few values are the English word, and only shared words", () => {
    for (const language of LANGUAGES.filter((code) => code !== "en")) {
      const values = PARROT_STRINGS[language] as Record<string, string>;
      const same = Object.keys(en).filter((key) => values[key] === en[key] && /[a-z]{3}/i.test(en[key]!.replace(/\{\w+\}/g, "")) && !BRANDS.has(en[key]!));
      console.info(`[${ID}] ${language}: same as English=${same.length}/${Object.keys(en).length} ${JSON.stringify(same.map((key) => `${key}=${en[key]}`))}`);
      expect(same.length / Object.keys(en).length).toBeLessThan(0.08);
    }
  });

  /** @req UX-I18N-02[parrot] */
  it("every key a screen looks up exists", () => {
    const missing: string[] = [];
    let lookups = 0;
    for (const { name, text } of RENDERER) {
      for (const m of text.matchAll(/(?<![\w.])(t|keyChangeT)\(\s*"([A-Za-z][\w.-]*)"/g)) {
        lookups += 1;
        // `keyChangeT` reads the account-key words shared with Badger (`@space/shared/keyChangeText`).
        if (!(m[2]! in (m[1] === "t" ? en : keyChangeStrings.en))) missing.push(`${name}: ${m[1]}("${m[2]}")`);
      }
      for (const m of text.matchAll(/(?<![\w.])t\(\s*`([A-Za-z][\w.]*\.)\$\{/g)) {
        lookups += 1;
        if (!Object.keys(en).some((key) => key.startsWith(m[1]!))) missing.push(`${name}: ${m[1]}*`);
      }
    }
    console.info(`[${ID}] lookups=${lookups} missing=${JSON.stringify(missing)}`);
    expect(lookups).toBeGreaterThan(500);
    expect(missing).toEqual([]);
  });

  /** @req UX-I18N-02[parrot] */
  it("no screen writes user-facing text directly: no JSX text, text props, raw error messages or file-dialog names in the code", () => {
    const offenders: string[] = [];
    for (const { name, text } of RENDERER.filter(({ name }) => name.endsWith(".tsx"))) {
      const where = (index: number) => `${name}:${text.slice(0, index).split("\n").length}`;
      for (const m of text.matchAll(/(?<!=)>\s*([A-Za-zÀ-ÿ][^<>{}=;()]*[A-Za-zÀ-ÿ?!.:])\s*<\//g)) {
        if (/[a-z]\s+[a-z]|^[A-Z][a-z]{3,}/.test(m[1]!) && !BRANDS.has(m[1]!.trim())) offenders.push(`${where(m.index!)} jsx text "${m[1]!.trim()}"`);
      }
      for (const m of text.matchAll(/\b(?:aria-label|title|placeholder|alt|label)=["']([^"']*[A-Za-zà-ÿ]{3}[^"']*)["']/g)) {
        if (!BRANDS.has(m[1]!)) offenders.push(`${where(m.index!)} prop "${m[1]}"`);
      }
      // An error's own message is English from the code or the OS: the screen shows a translated sentence instead.
      for (const m of text.matchAll(/\b(?:setError|toast\.\w+)\(\s*\w+ instanceof Error \? \w+\.message/g)) offenders.push(`${where(m.index!)} raw error "${m[0]}"`);
    }
    for (const { name, text } of MAIN) {
      for (const m of text.matchAll(/\bname:\s*["'`]([A-Z][a-z][^"'`]*)["'`]\s*,\s*extensions/g)) offenders.push(`${name} dialog filter "${m[1]}"`);
    }
    console.info(`[${ID}] files scanned=${RENDERER.length + MAIN.length} offenders=${JSON.stringify(offenders, null, 1)}`);
    expect(offenders).toEqual([]);
  });

  /** @req UX-I18N-02[parrot] */
  it("dates and numbers are written the way the chosen language writes them, never the system's", () => {
    const offenders = RENDERER.flatMap(({ name, text }) =>
      [...text.matchAll(/\.toLocale(?:Date|Time)?String\(\s*\)/g)].map((m) => `${name}:${text.slice(0, m.index).split("\n").length} ${m[0]}`)
    );
    console.info(`[${ID}] locale-less date calls=${JSON.stringify(offenders)}`);
    expect(offenders).toEqual([]);
  });

  /** @req UX-I18N-02[parrot] */
  it("the main process's file-dialog names exist in every language and are translated", () => {
    for (const language of LANGUAGES) {
      expect(Object.keys(DIALOG_STRINGS[language]).sort()).toEqual(Object.keys(DIALOG_STRINGS.en).sort());
      for (const value of Object.values(DIALOG_STRINGS[language])) expect(value.trim()).not.toBe("");
    }
    const same = LANGUAGES.filter((language) => language !== "en" && DIALOG_STRINGS[language].audioFiles === DIALOG_STRINGS.en.audioFiles);
    console.info(`[${ID}] dialog names=${JSON.stringify(DIALOG_STRINGS)} same as English=${JSON.stringify(same)}`);
    expect(same).toEqual([]);
  });

  /** @req UX-I18N-02[parrot] */
  it("the words are right: accented plain French, German du with umlauts, Dutch je, Spanish tú, SpaceFleet in one word", () => {
    const problems = LANGUAGES.flatMap((language) => [
      ...wordingProblems(language, PARROT_STRINGS[language], language),
      ...wordingProblems(language, DIALOG_STRINGS[language], `dialog.${language}`),
      ...wordingProblems(language, keyChangeStrings[language], `keyChange.${language}`),
    ]);
    console.info(`[${ID}] wording problems=${problems.length} ${JSON.stringify(problems, null, 1)}`);
    expect(problems).toEqual([]);
  });
});

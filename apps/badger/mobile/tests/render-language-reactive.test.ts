/**
 * @test-id MOBILE-I18N-REACTIVE-001
 * @level unit
 * @why #6439: Badger phone and TV texts stayed in the phone's language after the account's was applied. The React
 *   Compiler (babel-plugin-react-compiler, on for every Badger phone/TV module and the shared mobile shell) caches a
 *   `getCurrentLanguage()` call made while rendering on the component's other inputs, so the call keeps answering the
 *   first render's language; a plain `useMemo` without the language does the same. What a component shows reads the
 *   language from `useTranslation().i18n.language`, which re-renders and re-keys on a language change. Only the modules
 *   below, which never render, may import `getCurrentLanguage`.
 * @req UX-I18N-07[badger-mobile,badger-tv]
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const TAG = "[MOBILE-I18N-REACTIVE-001]";
const REPO = resolve(__dirname, "../../../..");
const ROOTS = ["apps/badger/mobile/src", "packages/mobile-shell/src"];

/** Modules that never render: each reads the language at call time on purpose. */
const NON_RENDER: Record<string, string> = {
  "packages/mobile-shell/src/i18n/index.ts": "defines it",
  "packages/mobile-shell/src/errorReporting.ts": "error report detail, read when a report is sent",
  "packages/mobile-shell/src/phone-app/account-language.ts": "account language sync and picks, read when they run",
  "apps/badger/mobile/src/lib/uiLanguage.ts": "start-up language store, outside React",
  "apps/badger/mobile/src/lib/useAccountLanguageSync.ts": "the setup's reconcile callback reads the device's language when it runs",
};

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "__tests__" ? [] : sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) ? [path] : [];
  });

const IMPORTS_IT = /import\s*\{[^}]*\bgetCurrentLanguage\b[^}]*\}\s*from/;

describe("render-time language reads follow the account language", () => {
  it("only non-render modules import getCurrentLanguage", () => {
    const files = ROOTS.flatMap((root) => sourceFiles(join(REPO, root))).map((path) => relative(REPO, path));
    const importers = files.filter((file) => IMPORTS_IT.test(readFileSync(join(REPO, file), "utf8")));
    console.info(TAG, `scanned ${files.length} modules; importers: ${JSON.stringify(importers)}`);
    const offenders = importers.filter((file) => !(file in NON_RENDER));
    console.info(TAG, `render-reachable importers: ${JSON.stringify(offenders)}`);
    expect(files.length).toBeGreaterThan(100);
    expect(offenders).toEqual([]);
  });
});

// Parrot's language (UX-I18N-01): the shared phone texts (`@space/mobile-shell/i18n`: sign-in, setup, error reports,
// feedback) plus Parrot's own (`src/i18n/*.json`, the `parrot.*` keys), in English, French, Dutch, German and Spanish.
// App.tsx starts it before the first render: a screen that mounts first without it (Settings, after a restart with a
// saved session) showed the raw keys while only LoginScreen started it.
import { createPhoneI18n } from "@space/mobile-shell/phone-app/app-i18n";
import { IMPORT_DE, IMPORT_EN, IMPORT_ES, IMPORT_FR, IMPORT_NL } from "@space/parrot-core/import-strings";
import { SHELL_DE, SHELL_EN, SHELL_ES, SHELL_FR, SHELL_NL } from "@space/parrot-core/shell-strings";
import de from "../i18n/de.json";
import en from "../i18n/en.json";
import es from "../i18n/es.json";
import fr from "../i18n/fr.json";
import nl from "../i18n/nl.json";

/**
 * The language this phone shows, remembered for the next starts: the one picked before sign-in, then the account's one
 * language while signed in (UX-I18N-07, `./accountLanguage`).
 */
export const PARROT_LANGUAGE_KEY = "parrot.uiLanguage";

type Tree = { [key: string]: string | Tree };

/**
 * The shared Parrot shell texts (`home.*`, `player.*`, `account.*`, `settings.*`, `nav.*`: the desktop's and the web
 * player's, REL-FAM-02) and those of adding music (`import.*`, `addMusic.*`: the desktop's too) as i18next reads them:
 * nested under `shell.`, so they never collide with the phone shell's own keys, and with i18next's `{{name}}` placeholders for the desktop's `{name}`.
 */
export const shellTree = (flat: Record<string, string>): Tree => {
  const root: Tree = {};
  for (const [key, text] of Object.entries(flat)) {
    const path = key.split(".");
    let node = root;
    for (const part of path.slice(0, -1)) node = (node[part] ??= {}) as Tree;
    node[path[path.length - 1]!] = text.replace(/\{(\w+)\}/g, "{{$1}}");
  }
  return root;
};

export const PARROT_TRANSLATIONS = {
  en: { ...en, shell: shellTree({ ...SHELL_EN, ...IMPORT_EN }) },
  fr: { ...fr, shell: shellTree({ ...SHELL_FR, ...IMPORT_FR }) },
  nl: { ...nl, shell: shellTree({ ...SHELL_NL, ...IMPORT_NL }) },
  de: { ...de, shell: shellTree({ ...SHELL_DE, ...IMPORT_DE }) },
  es: { ...es, shell: shellTree({ ...SHELL_ES, ...IMPORT_ES }) },
};

/** `setParrotLanguage` changes this phone only; the account's language is `./accountLanguage`'s. */
export const { startI18n, setLanguage: setParrotLanguage } = createPhoneI18n({
  languageKey: PARROT_LANGUAGE_KEY,
  translations: PARROT_TRANSLATIONS,
});

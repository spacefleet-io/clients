// Parrot's language (UX-I18N-01): the shared phone texts (`@space/mobile-shell/i18n`: sign-in, setup, error reports,
// feedback) plus Parrot's own (`src/i18n/*.json`, the `parrot.*` keys), in English, French, Dutch, German and Spanish.
// App.tsx starts it before the first render: a screen that mounts first without it (Settings, after a restart with a
// saved session) showed the raw keys while only LoginScreen started it.
import { createPhoneI18n } from "@space/mobile-shell/phone-app/app-i18n";
import { shellTree } from "@space/mobile-upload/import-words";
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

/** With the texts every Parrot surface shares (REL-FAM-02) and those of adding music, the desktop's too, under `shell.`. */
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

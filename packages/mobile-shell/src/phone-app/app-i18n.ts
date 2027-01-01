// A phone app's language (UX-I18N-01): the shared phone texts plus the app's own, in English, French, Dutch, German and
// Spanish. `App.tsx` starts it before the first render, or a screen that mounts first shows raw text keys.
import { durableStorage } from "../durableStorage";
import {
  addAppTranslations,
  changeLanguage,
  initI18n,
  isMobileUiLanguage,
  setKeyStepWords,
  type KeyStepWords,
  type MobileUiLanguage,
} from "../i18n";
import { isTablet, pickStartLanguage, readDeviceLocale } from "../i18n/deviceLanguage";

export type PhoneAppTranslations = Record<MobileUiLanguage, Record<string, unknown> & { keyStepWords: KeyStepWords }>;

/**
 * `languageKey` keeps the language this phone shows for the next starts: the one picked before sign-in, then the
 * account's one language while signed in (UX-I18N-07, `./account-language`).
 */
export const createPhoneI18n = ({ languageKey, translations }: { languageKey: string; translations: PhoneAppTranslations }) => ({
  /** Starts i18next in the remembered language, else the phone's when the app has it, else English. */
  startI18n: async (): Promise<void> => {
    const saved = await durableStorage.getItem(languageKey).catch(() => null);
    await initI18n(pickStartLanguage(isMobileUiLanguage(saved) ? saved : null, readDeviceLocale()), isTablet());
    addAppTranslations(translations);
    const { en, fr, nl, de, es } = translations;
    setKeyStepWords({ en: en.keyStepWords, fr: fr.keyStepWords, nl: nl.keyStepWords, de: de.keyStepWords, es: es.keyStepWords });
  },
  /** Switches the language on this phone now and remembers it for the next starts (never the account's). */
  setLanguage: async (code: string): Promise<void> => {
    if (!isMobileUiLanguage(code)) return;
    await changeLanguage(code);
    await durableStorage.setItem(languageKey, code);
  },
});

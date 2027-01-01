// What the phone apps' texts take from the device: the start language (UX-I18N-01) and whether it is a tablet (UX-I18N-18).
import { Dimensions, I18nManager, Platform, Settings } from "react-native";
import { pickStartLanguage as pickAppStartLanguage } from "@space/shared/i18n";
import { DEFAULT_MOBILE_UI_LANGUAGE, isMobileUiLanguage, type MobileUiLanguage } from "./index";

/**
 * The device's language as a locale tag ("nl-NL", "de_DE"): the first preferred language on iOS (the locale the app
 * gets there is narrowed to the languages the app bundle declares), the app locale on Android, else Intl's default.
 */
export const readDeviceLocale = (): string | null => {
  if (Platform.OS === "ios") {
    const preferred: unknown = Settings.get("AppleLanguages");
    if (Array.isArray(preferred) && typeof preferred[0] === "string") return preferred[0];
  }
  const androidLocale = I18nManager.getConstants().localeIdentifier;
  if (androidLocale) return androidLocale;
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale;
  } catch {
    return null;
  }
};

/** An iPad, or an Android screen whose short side is 600 dp or more, Android's own line between phone and tablet. */
export const isTablet = (): boolean => {
  if (Platform.OS === "ios") return Platform.isPad;
  if (Platform.isTV) return false;
  const { width, height } = Dimensions.get("screen");
  return Math.min(width, height) >= 600;
};

/**
 * Start language (UX-I18N-01): the remembered choice, else the device's language when the app has it, else English
 * (the shared rule, `pickStartLanguage` in `@space/shared/i18n`, over the phone's five languages).
 */
export const pickStartLanguage = (saved: string | null, deviceLocale: string | null): MobileUiLanguage =>
  pickAppStartLanguage(saved, [deviceLocale], isMobileUiLanguage, DEFAULT_MOBILE_UI_LANGUAGE);

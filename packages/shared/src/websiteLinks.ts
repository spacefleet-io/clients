/** Website pages the Badger apps link to (phone, TV, web player), in the app's language (the website serves `/:lang/...` for en, fr, de, nl, es). */
const WEBSITE = "https://spacebadger.io";
const WEBSITE_LANGUAGES = ["en", "fr", "de", "nl", "es"] as const;

export type WebsitePage = "downloads";

/** `https://spacebadger.io/<lang>/<page>`; a language the website lacks falls back to English. */
export const websiteUrl = (page: WebsitePage, language: string): string => {
  const lang = (WEBSITE_LANGUAGES as readonly string[]).includes(language) ? language : "en";
  return `${WEBSITE}/${lang}/${page}`;
};

/** The legal pages (privacy policy, terms) live on spacefleet.io, in the same four languages (WEB-LEGAL-13). */
export const LEGAL_WEBSITE = "https://spacefleet.io";

/**
 * REL-LOG-06: the "What's in a report?" link next to the error-reports line in every app's settings and first-launch
 * question: the error-reports part of the privacy policy (`id="error-reports"` in `@space/legal`), in the app's language.
 */
export const errorReportsPrivacyUrl = (language: string): string => {
  const base = language.split("-")[0] ?? "";
  const lang = (WEBSITE_LANGUAGES as readonly string[]).includes(base) ? base : "en";
  return `${LEGAL_WEBSITE}/${lang}/privacy#error-reports`;
};

/**
 * A legal page on spacefleet.io (`/<lang>/<slug>`, e.g. `terms`, `privacy`), in the app's language: the phones' sign-up
 * line links the terms and the privacy policy (ACCT-AUTH-10, WEB-LEGAL-18).
 */
export const legalPageUrl = (language: string, slug: string): string => {
  const base = language.split("-")[0] ?? "";
  const lang = (WEBSITE_LANGUAGES as readonly string[]).includes(base) ? base : "en";
  return `${LEGAL_WEBSITE}/${lang}/${slug}`;
};

/**
 * The website's Plan & billing page in the app's language: invoices (ACCT-INV-03) and the 14-day money-back guarantee
 * (ACCT-PLAN-05) are handled there, and the desktop apps link to it. A signed-out visitor signs in first.
 */
export const billingPageUrl = (language: string): string => legalPageUrl(language, "account/billing");

/**
 * REL-CD-29: the downloads page's Android window with "Without Google Play" open (`#android-repo`, WEB-DL-05), on
 * spacefleet.io in the app's language: where a hand-installed Google Play build (the APK with Google services) gets
 * its new version.
 */
export const androidApkDownloadsUrl = (app: "badger" | "parrot", language: string): string => {
  const base = language.split("-")[0] ?? "";
  const lang = (WEBSITE_LANGUAGES as readonly string[]).includes(base) ? base : "en";
  return `${LEGAL_WEBSITE}/${lang}/downloads?app=${app}#android-repo`;
};

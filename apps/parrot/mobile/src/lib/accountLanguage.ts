// The account's one language on Parrot phone (UX-I18N-07): the shared rules, over the language Parrot starts in.
import { createPhoneAccountLanguage } from "@space/mobile-shell/phone-app/account-language";
import { PARROT_LANGUAGE_KEY } from "./i18n";

export const { reconcileAfterSignIn, applyAccountLanguage, pickSignedInLanguage, forgetAccountLanguage } = createPhoneAccountLanguage(
  "parrot",
  PARROT_LANGUAGE_KEY,
);

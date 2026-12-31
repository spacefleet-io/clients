import { formatMediaLanguageLabelForUi } from "@space/shared/mediaLanguageDisplay";
import { languageCode } from "./bookInfo";

/** A language as its name in the app's language, whatever region or writing the file gives it ("en-US", "eng"); null for a code that names none. */
export const languageNameOf = (written: string | null, uiLanguage: string): string | null => {
  const code = written && languageCode(written);
  return code ? formatMediaLanguageLabelForUi(code, uiLanguage) : null;
};

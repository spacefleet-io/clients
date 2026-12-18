import { createContext, useContext } from "react";
import { type FlagCode, flagDataUri, isFlagCode } from "@space/shared/languageFlags";

export { FLAG_CODES } from "@space/shared/languageFlags";

type FlagProps = { code: string; className?: string };

const FlagSrc = createContext<(code: FlagCode) => string>(flagDataUri);

/**
 * Where `Flag` loads each flag from. Without it, the artwork inline as a data URI (the desktop apps load no files over
 * the network); the website gives each flag's file address (WEB-SEO-01), so its pages do not carry the artwork in their
 * HTML: the Spanish coat of arms alone is about 50 KB.
 */
export const FlagSrcProvider = FlagSrc.Provider;

/**
 * A flag as an image (the Noto emoji artwork of `@space/shared/languageFlags`), never emoji text, so it looks the same
 * on every system: emoji flags show as the letters "GB", "FR"… on Windows. The app and site languages (English is the
 * British flag) for every language picker on desktop and the web (UX-I18N-10, WEB-LANG-03), and the European Union for
 * the website's trust badges. Fitted, centred, in the 3:2 box `className` sizes; any other code draws nothing.
 */
export const Flag = ({ code, className = "h-4 w-6" }: FlagProps) => {
  const src = useContext(FlagSrc);
  if (!isFlagCode(code)) return null;
  return <img src={src(code)} alt="" aria-hidden="true" draggable={false} className={`${className} shrink-0 object-contain`} data-flag={code} />;
};

// The phone apps' texts on an iPad or an Android tablet: "this phone" becomes "this tablet" (UX-I18N-18). The files keep
// one wording, the phone's, so a new sentence is right on both.
import type { ClientUiLanguage } from "@space/shared/i18n";

/**
 * What names the device in the user's hands, per language, longest first. A device that is not this one ("a computer, phone
 * or TV") keeps its name; "another phone" becomes "a phone", since the one in hand is none.
 */
const SWAPS: Record<ClientUiLanguage, readonly (readonly [RegExp, string])[]> = {
  en: [
    [/\b(this|your|the) phone\b/gi, "$1 tablet"],
    [/\bconnection or phone\b/g, "connection or tablet"],
    [/\banother phone\b/g, "a phone"],
  ],
  fr: [
    [/\bce téléphone\b/g, "cette tablette"],
    [/\bCe téléphone\b/g, "Cette tablette"],
    [/\b(votre) téléphone\b/gi, "$1 tablette"],
    [/\bdu téléphone\b/g, "de la tablette"],
    [/\ble téléphone\b/g, "la tablette"],
    [/\bLe téléphone\b/g, "La tablette"],
    [/\btablette n'est pas assez puissant\b/g, "$&e"],
    [/\bc'est lui qui envoie\b/g, "c'est elle qui envoie"],
    [/\bun autre téléphone\b/g, "un téléphone"],
  ],
  nl: [
    [/\b(deze|je|de) telefoon\b/gi, "$1 tablet"],
    [/\bverbinding of telefoon\b/g, "verbinding of tablet"],
    [/\been andere telefoon\b/g, "een telefoon"],
  ],
  de: [
    [/\b(diese[sm]|dein|deine[ms]|das) (?:Handy|Telefon)(s?)\b/gi, "$1 Tablet$2"],
    [/\bNetzwerk und Handy\b/g, "Netzwerk und Tablet"],
    [/\bHandy und Gerät\b/g, "Tablet und Gerät"],
    [/\banderes Handy\b/g, "Handy"],
    [/\banderen angemeldeten Handy\b/g, "angemeldeten Handy"],
  ],
  es: [
    [/\b(est)e teléfono\b/gi, "$1a tableta"],
    [/\b(tu) teléfono\b/gi, "$1 tableta"],
    [/\bdel teléfono\b/g, "de la tableta"],
    [/\bel teléfono\b/g, "la tableta"],
    [/\bEl teléfono\b/g, "La tableta"],
    [/\bno está abierta en él\b/g, "no está abierta en ella"],
    [/\bes el que envía\b/g, "es la que envía"],
    [/\bu otro teléfono\b/g, "o un teléfono"],
    [/\botro teléfono\b/g, "un teléfono"],
  ],
};

/** One sentence as a tablet says it. Apple's own name is the same in every language, and only Apple's devices show it. */
export const tabletWords = (text: string, language: ClientUiLanguage): string =>
  SWAPS[language].reduce((said, [phone, tablet]) => said.replace(phone, tablet), text).replace(/\biPhone\b/g, "iPad");

/** A whole file of texts as a tablet says them. */
export const tabletTexts = <T>(texts: T, language: ClientUiLanguage): T => {
  if (typeof texts === "string") return tabletWords(texts, language) as T;
  return Object.fromEntries(Object.entries(texts as Record<string, unknown>).map(([key, value]) => [key, tabletTexts(value, language)])) as T;
};

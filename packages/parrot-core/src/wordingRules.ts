/**
 * The wording every Parrot app's translations keep (UX-I18N-02, Chris 2026-12-12 "make sure all text in all apps is
 * translated"). The desktop, web player and phone guards run their texts through `wordingProblems`:
 *  - French is accented and says plain everyday words: no plain-letter spelling from a known list, no English word
 *    or jargon from a known list ("likés", "tag", "service worker", "open source"…),
 *  - German says "du" (never "Sie"/"Ihr" addressing the user) and never writes ä, ö, ü or ß as stand-ins,
 *  - Dutch says "je" (never "u"/"uw"), Spanish says "tú" (never "usted"),
 *  - every language writes the brand SpaceFleet in one word.
 */

/** French spellings that lost their accents; each must never appear as a word in a French value. */
export const UNACCENTED_FRENCH = [
  "deja",
  "echec",
  "echoue",
  "creer",
  "cree",
  "creee",
  "verifiez",
  "verifier",
  "reessayez",
  "reessayer",
  "reglages",
  "parametres",
  "bibliotheque",
  "mediatheque",
  "telecharger",
  "telechargement",
  "deconnecter",
  "deconnexion",
  "elements",
  "recemment",
  "ecoute",
  "ecoutes",
  "ecoutez",
  "supprimee",
  "qualite",
  "memoire",
  "reseau",
  "numero",
  "precedent",
  "selectionner",
  "meme",
  "tres",
  "etre",
  "ete",
  "cle",
  "a jour",
  "mise a jour",
];

/** English words and jargon a French user should not have to read; the plain French word is used instead. */
export const FRENCH_ANGLICISMS = [
  "like",
  "liker",
  "liké",
  "likés",
  "likée",
  "likées",
  "tag",
  "tags",
  "tagué",
  "tagués",
  "taguée",
  "taguées",
  "app",
  "apps",
  "admin",
  "open source",
  "service worker",
  "upload",
  "uploads",
  "download",
  "downloads",
  "job",
  "jobs",
  "feedback",
  "ingestion",
  "transcodage",
];

/** German words written with a stand-in for ä, ö, ü or ß; each must never appear as a word in a German value. */
export const GERMAN_STAND_INS = [
  "groesse",
  "gross",
  "grosse",
  "loeschen",
  "geloescht",
  "schliessen",
  "oeffnen",
  "fuer",
  "ueber",
  "zurueck",
  "koennen",
  "moechtest",
  "waehle",
  "waehlen",
  "hinzufuegen",
  "naechste",
  "naechsten",
  "verfuegbar",
  "laeuft",
  "geraet",
  "geraete",
  "schluessel",
  "muessen",
  "spaeter",
  "heisst",
  "weiss",
  "pruefen",
  "aendern",
  "aenderung",
  "aenderungen",
  "bestaetigen",
  "hoeren",
  "titelliste",
];

const words = (list: readonly string[]) => new RegExp(`(?<![\\p{L}])(${list.join("|")})(?![\\p{L}])`, "iu");

const UNACCENTED_FRENCH_RE = words(UNACCENTED_FRENCH);
const FRENCH_ANGLICISM_RE = words(FRENCH_ANGLICISMS);
const GERMAN_STAND_IN_RE = words(GERMAN_STAND_INS);
/** "Sie"/"Ihnen"/"Ihr…" addressing the user, i.e. not opening a sentence (where "Sie" can mean "they"). */
const GERMAN_FORMAL_RE = /(?<![.!?:]\s|^)(?<![\p{L}])(Sie|Ihnen|Ihr|Ihre|Ihren|Ihrem|Ihrer|Ihres)(?![\p{L}])/u;
/** "u"/"uw" addressing the user; "9 u" (a placeholder or number followed by the hour abbreviation) is not one. */
const DUTCH_FORMAL_RE = /(?<!\d\s?)(?<![\p{L}])(u|uw|U|Uw)(?![\p{L}])/u;
const SPANISH_FORMAL_RE = /(?<![\p{L}])(usted|ustedes|Usted|Ustedes)(?![\p{L}])/u;
/** The brand is one word in every language: never "Space Fleet" or "Space-Fleet". */
const BRAND_SPLIT_RE = /Space[\s\u00a0-]+Fleet/i;

export type WordingLanguage = "en" | "fr" | "nl" | "de" | "es";

const RULES: Record<WordingLanguage, ReadonlyArray<readonly [string, RegExp]>> = {
  en: [["brand", BRAND_SPLIT_RE]],
  fr: [
    ["unaccented", UNACCENTED_FRENCH_RE],
    ["anglicism", FRENCH_ANGLICISM_RE],
    ["brand", BRAND_SPLIT_RE],
  ],
  nl: [
    ["formal", DUTCH_FORMAL_RE],
    ["brand", BRAND_SPLIT_RE],
  ],
  de: [
    ["stand-in", GERMAN_STAND_IN_RE],
    ["formal", GERMAN_FORMAL_RE],
    ["brand", BRAND_SPLIT_RE],
  ],
  es: [
    ["formal", SPANISH_FORMAL_RE],
    ["brand", BRAND_SPLIT_RE],
  ],
};

/** A `{name}` or `{{name}}` placeholder stands for a value, never for a word the reader sees as written. */
const withoutPlaceholders = (text: string) => text.replace(/\{\{[^}]*\}\}|\{[^}]*\}/g, "9").replace(/\w+:\/\/\S+/g, "");

/** `key.path: text (rule "hit")` for each string in a (nested) strings object that breaks a wording rule of `language`. */
export const wordingProblems = (language: WordingLanguage, strings: unknown, prefix = ""): string[] => {
  if (typeof strings === "string") {
    const text = withoutPlaceholders(strings);
    return RULES[language].flatMap(([rule, re]) => {
      const hit = text.match(re)?.[0];
      return hit ? [`${prefix}: ${JSON.stringify(strings)} (${rule} "${hit}")`] : [];
    });
  }
  if (strings === null || typeof strings !== "object") return [];
  return Object.entries(strings).flatMap(([key, value]) => wordingProblems(language, value, prefix ? `${prefix}.${key}` : key));
};

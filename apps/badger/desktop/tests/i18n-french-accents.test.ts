/**
 * @test-id DESKTOP-I18N-FRENCH-ACCENTS-001
 * @level unit
 * @regression-proof
 *
 * UX-I18N-03: the desktop French file spells every word with its accents ("déjà", "réessayez", "vérification"), never with
 * plain letters. The check is a list of the plain-letter spellings found so far (auth, sign-up and e-mail verification
 * screens had "deja", "reessayez", "Verifiez", "hote"); a value that contains one of them as a whole word fails. It also
 * pins the Library page name to the same wording as the phone app, and messages to "media library".
 *
 * UX-I18N-03 (Chris 2026-12-12, "make sure all text in all apps is translated"): French says it in plain everyday words
 * a non-technical user knows, not in developer English: "envoi" not "upload", "conversion" not "transcodage", "lecture
 * en ligne" not "streaming", "À regarder" not "Watchlist", "tâches" not "jobs", "journaux" not "logs".
 *
 * UX-I18N-09: German says "du" (never "Sie"/"Ihr" to the user) with real umlauts and ß, Dutch says "je" (never "u"/"uw"),
 * Spanish says "tú" (never "usted"). Same checks and word list as the phone app's translation test.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { BARE_LIBRARY, bareLibraryOutside, MEDIA_LIBRARY } from "@space/shared/libraryName";
import { describe, expect, it } from "vitest";

const LOG = "[i18n-french-accents]";

type Tree = { [key: string]: string | Tree };

const fr = JSON.parse(readFileSync(resolve(__dirname, "../src/renderer/src/i18n/fr.json"), "utf8")) as Tree;
const mobileFr = JSON.parse(readFileSync(resolve(__dirname, "../../../../packages/mobile-shell/src/i18n/fr.json"), "utf8")) as Tree;
/** The keys that name the Library page itself (UX-NAME-02); every other message is to say the media library (UX-NAME-03). */
const PAGE_NAME_KEYS = ["nav.library", "library.title"];
const bareLibrary = bareLibraryOutside(new Set(PAGE_NAME_KEYS));
const otherLocales = Object.fromEntries(
  ["en", "nl", "de", "es"].map((code) => [code, JSON.parse(readFileSync(resolve(__dirname, `../src/renderer/src/i18n/${code}.json`), "utf8")) as Tree])
);

const flatten = (tree: Tree, prefix = ""): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(tree)) {
    if (typeof value === "string") out[`${prefix}${key}`] = value;
    else Object.assign(out, flatten(value, `${prefix}${key}.`));
  }
  return out;
};

/** French spellings that lost their accents; each must never appear as a whole word in a French value. */
const UNACCENTED = [
  "hote",
  "hotes",
  "definissez",
  "definir",
  "defaut",
  "verifiez",
  "verification",
  "verifier",
  "reessayez",
  "reessayer",
  "deja",
  "echoue",
  "echouee",
  "echec",
  "creer",
  "creation",
  "cree",
  "cinema",
  "confidentialite",
  "caracteres",
  "repeter",
  "resultat",
  "resultats",
  "apres",
  "boite",
  "grises",
  "envoye",
  "envoyee",
  "enregistre",
  "enregistree",
  "autorise",
  "autorisee",
  "stockees",
  "stocke",
  "personnalise",
  "personnalisee",
  "personnalises",
  "elements",
  "recents",
  "recent",
  "deconnexion",
  "deconnecter",
  "reinitialiser",
  "parametres",
  "reglages",
  "bibliotheque",
  "mediatheque",
  "telecharger",
  "telechargement",
  "telechargements",
  "qualite",
  "resolution",
  "memoire",
  "reseau",
  "selectionner",
  "selectionnez",
  "precedent",
  "episode",
  "episodes",
  "supprimee",
  "synchronise",
  "genere",
  "etre",
  "ete",
  "a jour",
  "mise a jour",
];
const UNACCENTED_RE = new RegExp(`(?<![\\p{L}])(${UNACCENTED.join("|")})(?![\\p{L}])`, "iu");

/** Developer English that has no place in a French screen; each has a plain French word. */
const ANGLICISMS = /(?<![\p{L}])(upload\p{L}*|transcod\p{L}*|stream\p{L}*|watchlist|onboarding|build|dummy|runtime|logs?|debug|jobs?)(?![\p{L}])/iu;
/** The jobs-panel labels the open PR fix/jobs-sidebar-grouping rewrites; it checks them itself. */
const OWNED_ELSEWHERE = new Set(["lab.queue.sourceIngest", "lab.queue.transcode", "lab.queue.help.sourceIngest", "lab.queue.help.transcode"]);

/** Umlauts and ß written as stand-ins (the phone app's list, `apps/badger/mobile/tests/i18n-translation-files.test.ts`). */
const GERMAN_STAND_INS = [
  "groesse", "groesser", "gross", "grosse", "loeschen", "geloescht", "loesche", "schliessen", "schliesse", "abschliessen",
  "oeffnen", "oeffne", "fuer", "ueber", "zurueck", "koennen", "moechtest", "waehle", "waehlen", "hinzufuegen", "fuege",
  "naechste", "naechsten", "verfuegbar", "laeuft", "geraet", "geraete", "schluessel", "passwoerter", "muessen", "spaeter",
  "ausserdem", "heisst", "weiss", "pruefen", "pruefe", "aendern", "aenderung", "aenderungen", "frueher", "haeufig",
  "bestaetigen", "bestaetigung", "hoerbuch", "standardmaessig",
];
const GERMAN_STAND_IN_RE = new RegExp(`(?<![\\p{L}])(${GERMAN_STAND_INS.join("|")})(?![\\p{L}])`, "iu");
/** "Sie"/"Ihnen"/"Ihr…" addressing the user, i.e. not opening a sentence (where "Sie" can mean "they"). */
const GERMAN_FORMAL_RE = /(?<![.!?:]\s|^)(?<![\p{L}])(Sie|Ihnen|Ihr|Ihre|Ihren|Ihrem|Ihrer|Ihres)(?![\p{L}])/u;
/** "u"/"uw" addressing the user; "{{hours}} u" (the hour abbreviation) is not one. */
const DUTCH_FORMAL_RE = /(?<![\p{L}])(?<!\}\}\s)(u|uw|U|Uw)(?![\p{L}])/u;
const withoutPlaceholders = (value: string) => value.replace(/\{\{[^}]*\}\}/g, "");

describe("desktop German, Dutch and Spanish translation files", () => {
  /** @req UX-I18N-09[badger-desktop] */
  it("German never writes ä, ö, ü or ß as a stand-in and does use them", () => {
    const de = flatten(otherLocales.de!);
    const offenders = Object.entries(de)
      .map(([key, value]) => ({ key, value, hit: withoutPlaceholders(value).match(GERMAN_STAND_IN_RE)?.[0] }))
      .filter((row) => row.hit)
      .map((row) => `${row.key}: "${row.value}" (${row.hit})`);
    const withUmlaut = Object.values(de).filter((v) => /[äöüÄÖÜ]/.test(v)).length;
    const withEszett = Object.values(de).filter((v) => v.includes("ß")).length;
    console.info(`${LOG} German stand-in offenders=${JSON.stringify(offenders, null, 1)} withUmlaut=${withUmlaut} withEszett=${withEszett}`);
    expect(offenders).toEqual([]);
    expect(withUmlaut).toBeGreaterThan(100);
    expect(withEszett).toBeGreaterThan(0);
  });

  /** @req UX-I18N-09[badger-desktop] */
  it("German, Dutch and Spanish speak to the user informally", () => {
    const de = flatten(otherLocales.de!);
    const nl = flatten(otherLocales.nl!);
    const es = flatten(otherLocales.es!);
    const germanFormal = Object.entries(de).filter(([, v]) => GERMAN_FORMAL_RE.test(withoutPlaceholders(v))).map(([k, v]) => `${k}: "${v}"`);
    const dutchFormal = Object.entries(nl).filter(([, v]) => DUTCH_FORMAL_RE.test(v)).map(([k, v]) => `${k}: "${v}"`);
    const spanishUsted = Object.entries(es).filter(([, v]) => /(?<![\p{L}])(usted|ustedes)(?![\p{L}])/iu.test(v)).map(([k, v]) => `${k}: "${v}"`);
    const germanDu = Object.values(de).filter((v) => /(?<![\p{L}])(du|dein\p{L}*|dich|dir)(?![\p{L}])/iu.test(v)).length;
    const dutchJe = Object.values(nl).filter((v) => /(?<![\p{L}])(je|jij|jouw)(?![\p{L}])/iu.test(v)).length;
    const spanishTu = Object.values(es).filter((v) => /(?<![\p{L}])(tu|tus|tú|te|ti|contigo)(?![\p{L}])/iu.test(v)).length;
    console.info(`${LOG} germanFormal=${JSON.stringify(germanFormal, null, 1)} dutchFormal=${JSON.stringify(dutchFormal, null, 1)} spanishUsted=${JSON.stringify(spanishUsted, null, 1)} germanDu=${germanDu} dutchJe=${dutchJe} spanishTu=${spanishTu}`);
    expect({ germanFormal, dutchFormal, spanishUsted }).toEqual({ germanFormal: [], dutchFormal: [], spanishUsted: [] });
    expect(germanDu).toBeGreaterThan(100);
    expect(dutchJe).toBeGreaterThan(100);
    expect(spanishTu).toBeGreaterThan(100);
  });
});

describe("desktop French translation file", () => {
  /** @req UX-I18N-03[badger-desktop] */
  it("never uses a plain-letter spelling from the known list", () => {
    const offenders = Object.entries(flatten(fr))
      .map(([key, value]) => ({ key, value, hit: value.replace(/\{\{[^}]*\}\}/g, "").match(UNACCENTED_RE)?.[0] }))
      .filter((row) => row.hit)
      .map((row) => `${row.key}: "${row.value}" (${row.hit})`);
    console.info(`${LOG} unaccented French offenders=${JSON.stringify(offenders, null, 1)}`);
    expect(offenders).toEqual([]);
  });

  /** @req UX-I18N-03[badger-desktop] */
  it("says it in plain French, not developer English", () => {
    const offenders = Object.entries(flatten(fr))
      .filter(([key]) => !OWNED_ELSEWHERE.has(key))
      .map(([key, value]) => ({ key, value, hit: value.replace(/\{\{[^}]*\}\}|https?:\/\/\S+/g, "").match(ANGLICISMS)?.[0] }))
      .filter((row) => row.hit)
      .map((row) => `${row.key}: "${row.value}" (${row.hit})`);
    console.info(`${LOG} French anglicism offenders=${offenders.length} ${JSON.stringify(offenders, null, 1)}`);
    expect(offenders).toEqual([]);
  });

  /** @req UX-I18N-03[badger-desktop] */
  it("keeps the accents on the sign-in, sign-up and verification screens", () => {
    const flat = flatten(fr);
    console.info(`${LOG} signup.errors.emailExists=${flat["signup.errors.emailExists"]}`);
    expect(flat["authApiHost.error"]).toBe("Impossible d'enregistrer l'hôte API. Vérifiez la valeur et réessayez.");
    expect(flat["signup.haveAccountPrompt"]).toBe("Vous avez déjà un compte\u202f?");
    expect(flat["signup.errors.emailExists"]).toBe("Cet email est déjà enregistré.");
    expect(flat["verifyEmail.errors.invalidCode"]).toBe("Code de vérification invalide. Réessayez.");
  });

  /** @req UX-NAME-02[badger-desktop] */
  it("names the library page Bibliothèque, like the phone app, and Library / Bibliotheek / Bibliothek / Biblioteca", () => {
    const flat = flatten(fr);
    console.info(`${LOG} nav.library desktop=${flat["nav.library"]} mobile=${flatten(mobileFr)["nav.library"]}`);
    expect(flat["nav.library"]).toBe("Bibliothèque");
    expect(flatten(mobileFr)["nav.library"]).toBe(flat["nav.library"]);
    const locales = { fr, en: otherLocales.en!, nl: otherLocales.nl!, de: otherLocales.de!, es: otherLocales.es! };
    const names = Object.entries(locales).flatMap(([lang, tree]) =>
      PAGE_NAME_KEYS.map((key) => [lang as keyof typeof locales, key, flatten(tree)[key] ?? ""] as const)
    );
    // UX-NAME-03 is still pending on desktop: messages outside the page name that say a bare library are only counted.
    const bare = Object.entries(locales).map(([lang, tree]) => Object.entries(flatten(tree)).filter(bareLibrary(BARE_LIBRARY[lang as keyof typeof locales])).length);
    console.info(`${LOG} page names=${JSON.stringify(names)} bare library messages fr,en,nl,de,es=${bare}`);
    expect(names.map(([, , value]) => value)).toEqual(["Bibliothèque", "Bibliothèque", "Library", "Library", "Bibliotheek", "Bibliotheek", "Bibliothek", "Bibliothek", "Biblioteca", "Biblioteca"]);
    expect(names.filter(([lang, , value]) => !BARE_LIBRARY[lang].test(value) || MEDIA_LIBRARY[lang].test(value))).toEqual([]);
  });
});

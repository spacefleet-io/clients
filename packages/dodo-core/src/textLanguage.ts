/** The language a book is written in, judged from its own words (DODO-FMT-14): many files declare another one, or none. */
import { findMediaLanguage } from "@space/shared/media-languages";
import { languageCode, plainText } from "./bookInfo";

/** How many places of a book are read. */
const SAMPLES = 12;
/** What judges a place; the signs of an HTML page come on top. */
const SAMPLE_CHARS = 2_000;
const HTML_CHARS = 8_000;
/** Fewer letters than this are a title page or a picture's caption, not prose. */
const MIN_LETTERS = 200;
/** What it takes to be sure: so many places, and this share of them in one language. */
export const ENOUGH_SAMPLES = 3;
const AGREEMENT = 3 / 4;

/** The detector's names for a language that has a two-letter code of its own, or is one of several under it. */
const SHORT_CODES: Readonly<Record<string, string>> = {
  cmn: "zh", nb: "no", nn: "no", arb: "ar", pes: "fa", ekk: "et", lvs: "lv", zlm: "ms", swh: "sw", uzn: "uz", azj: "az", khk: "mn", plt: "mg", npi: "ne", ydd: "yi", mo: "ro", cn: "zh", fil: "tl", yue: "zh",
};
/** Languages too close to be told apart by their letters: between two of them, the file is believed. */
const CLOSE_LANGUAGES = ["da no", "es gl ca", "pt gl", "cs sk", "id ms", "nl af", "hr sr bs sl", "bg mk", "hi mr ne", "tr az", "zu xh", "rw rn"].map((codes) => codes.split(" "));

const shortCode = (code: string): string => {
  const { language } = new Intl.Locale(code);
  return SHORT_CODES[language] ?? language;
};
const scriptOf = (code: string) => new Intl.Locale(code).maximize().script;
const isClose = (a: string, b: string) => CLOSE_LANGUAGES.some((codes) => codes.includes(a) && codes.includes(b));

export const isSample = (text: string): boolean => (text.match(/\p{L}/gu)?.length ?? 0) >= MIN_LETTERS;

/** The middles of equal shares of a book, from 0 to 1. */
export const samplePlaces: readonly number[] = Array.from({ length: SAMPLES }, (_, index) => (index + 0.5) / SAMPLES);

/** The words of an HTML text of `length` around `share` of it. */
export const sampleOf = (length: number, share: number, cut: (from: number, to: number) => string): string => {
  const from = Math.max(0, Math.min(Math.floor(length * share), length - HTML_CHARS));
  const html = cut(from, from + HTML_CHARS);
  // The cuts may fall inside a tag.
  return plainText(html.slice(Math.max(0, from && html.indexOf("<"))).replace(/<[^>]*$/, ""));
};

/** `declared`, unless most `samples` are clearly written in another language: then that one's code. Null when neither names one. */
export const writtenLanguage = async (declared: string | null, samples: readonly string[]): Promise<string | null> => {
  const kept = declared && languageCode(declared);
  const judged = [...new Set(samples)].filter(isSample);
  if (judged.length < ENOUGH_SAMPLES) return kept ? declared : null;

  // Its tables take a while to build: a reader that opens a page does not wait for them.
  const { francAll } = await import("franc");
  const votes = new Map<string, number>();
  const known = new Set<string>();
  for (const text of judged) {
    // Scots is English to every book.
    const found = francAll(text.slice(0, SAMPLE_CHARS), { ignore: ["sco"] }).map(([code]) => shortCode(code));
    for (const code of found) known.add(code);
    votes.set(found[0]!, (votes.get(found[0]!) ?? 0) + 1);
  }
  const [[written, count]] = [...votes].sort(([, a], [, b]) => b - a) as [[string, number]];
  if (count < judged.length * AGREEMENT || !findMediaLanguage(written)) return kept ? declared : null;
  if (!kept) return written;
  const said = shortCode(kept);
  if (said === written || isClose(said, written)) return declared;
  // Latin, Irish and others are unknown to the detector, which then names the nearest one it knows.
  return known.has(said) || scriptOf(said) !== scriptOf(written) ? written : declared;
};

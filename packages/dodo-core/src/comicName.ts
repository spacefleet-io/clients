/** What a comic's file name says about it (DODO-FMT-10). Apart from `comic.ts`, so a phone app bundles no XML reader. */
import { cleanName, type BookInfo } from "./bookInfo";

/** From here on a "volume" is the year its series began. */
export const FIRST_YEAR = 1000;

const NUMBER = String.raw`(\d{1,4}(?:[.,]\d{1,2})?)(?![\d-])(?:\s*(?:of|sur|von|van|de|/)\s*\d+)?`;
/** How a file name writes a number, the surest first: "#3" is the issue even beside "Vol. 2". */
const NUMBERED = [
  String.raw`(?:#|\bn[°ºo]\.?|\bno\.)\s*${NUMBER}`,
  String.raw`\b(?:[vt]\.?|(?:vol(?:ume)?|tom[eo]?|band|bd|deel)\b\.?\s*)${NUMBER}`,
  String.raw`第?(\d{1,4})[巻卷]`,
  String.raw`\b(?:c|ch\.?\s*|chap(?:ter|itre)?\b\.?\s*)${NUMBER}`,
  String.raw`\s(\d{1,3})(?=\s+[-–]\s|\s*$)`,
].map((pattern) => new RegExp(pattern, "iu"));
const BRACKETS = /\([^()]*\)|\[[^[\]]*\]|\{[^{}]*\}/g;
/** Nothing but a volume's number: "v01", "Vol. 1", "Tome 3", "#4". */
const BARE_VOLUME = /^\s*(?:#|[vt]\.?|(?:vol(?:ume)?|tom[eo]?|band|bd|deel)\b\.?)\s*\d{1,3}(?:[.,]\d{1,2})?\s*$/i;
/** "c001-007" beside a volume says what it holds. */
const CHAPTERS = /\bc(?:h(?:ap(?:ters?|itres?)?)?)?\.?\s*\d+\s*-\s*c?\d+/giu;

const trimmed = (text: string) => text.replace(/^[\s\-–:,.]+|[\s\-–:,]+$/gu, "");

type NamedComic = { title: string; series: { title: string; position: number } | null; publishedYear: number | null };

/** "Naruto v01 (2003) (Digital).cbz" is volume 1 of Naruto. */
const readFileName = (fileName: string): NamedComic => {
  // A copy made by a script can keep the marks a command line needs: "Berserk\ \(v42\).cbz".
  const whole = fileName.replace(/\.[^.]+$/, "").replace(/\\(?=[^\p{L}\d])/gu, "");
  const year = Number(/[([](1[89]\d\d|20\d\d)\b/.exec(whole)?.[1] ?? 0) || null;
  // "Berserk (v01) [scans]": brackets hold notes, except a volume's number.
  let name = whole.replace(BRACKETS, (note) => (BARE_VOLUME.test(note.slice(1, -1)) ? ` ${note.slice(1, -1)} ` : " ")).replace(/_/g, " ");
  if (!/\S\s+\S/.test(name)) name = name.replace(/(\d\.(?=\d))|\./g, (_, inNumber?: string) => inNumber ?? " ");
  name = cleanName(name.replace(CHAPTERS, " "));
  for (const pattern of NUMBERED) {
    const found = pattern.exec(name);
    const position = found && Number(found[1]!.replace(",", "."));
    if (!found || position === null || position >= FIRST_YEAR) continue;
    const series = trimmed(name.slice(0, found.index));
    const rest = trimmed(name.slice(found.index + found[0].length));
    if (!series) return { title: rest || trimmed(name), series: null, publishedYear: year };
    return { title: rest, series: { title: series, position }, publishedYear: year };
  }
  return { title: trimmed(name) || cleanName(whole), series: null, publishedYear: year };
};

/** What a comic says about itself, with what only its file's name says. */
export const withFileName = (info: BookInfo, fileName: string): BookInfo => {
  const named = readFileName(fileName);
  const series = info.series ? { title: info.series.title, position: info.series.position ?? named.series?.position ?? null } : named.series;
  const numbered = series && (series.position === null ? series.title : `${series.title} ${series.position}`);
  // A name without a number says nothing of a volume its details number.
  const title = (!named.series && info.series?.position != null ? null : named.title) || numbered;
  return { ...info, title: info.title ?? title, series, publishedYear: info.publishedYear ?? named.publishedYear };
};

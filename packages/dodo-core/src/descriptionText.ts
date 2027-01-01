/** What shops and programs leave in a description that is no word of it: Markdown signs and garbled letters (DODO-LIB-03). */

/** The signs of Windows-1252 that are not where Latin-1 has its own, from byte 0x80; the five it leaves out stay controls. */
const WINDOWS_SIGNS = "\u20ac\x81\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\x8d\u017d\x8f\x90\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\x9d\u017e\u0178";
const MORE = `[${WINDOWS_SIGNS}\xa0-\xbf]`;
/** What a letter of two, three or four UTF-8 bytes looks like when each byte is read as a Windows letter. */
const GARBLED = new RegExp(`[\xc2-\xdf]${MORE}|[\xe0-\xef]${MORE}{2}|[\xf0-\xf4]${MORE}{3}`, "g");

const byteOf = (sign: string): number => {
  const at = WINDOWS_SIGNS.indexOf(sign);
  return at < 0 ? sign.charCodeAt(0) : 0x80 + at;
};

const ungarbled = (garbled: string): string => {
  const [first, ...more] = Array.from(garbled, byteOf) as [number, ...number[]];
  const code = more.reduce((value, byte) => value * 64 + (byte & 0x3f), first & (0x3f >> more.length));
  const isLetter = code >= (more.length === 1 ? 0x80 : more.length === 2 ? 0x800 : 0x1_0000) && code <= 0x10_ffff && !(code >= 0xd800 && code <= 0xdfff);
  return isLetter ? String.fromCodePoint(code) : garbled;
};

/**
 * `text` with the letters of UTF-8 read as Windows-1252 put right ("l\u00e2\u20ac\u2122été" is "l\u2019été"). One pair of signs may be meant
 * (a Portuguese word that ends in "Ã", then a space that does not break): two different ones, or one of three signs, are not.
 * A letter that lost a part is left as it is.
 */
export const withoutGarbledLetters = (text: string): string => {
  const found = new Set(text.match(GARBLED));
  return found.size > 1 || [...found].some((garbled) => garbled.length > 2) ? text.replace(GARBLED, ungarbled) : text;
};

const isWord = (sign: string) => /[\p{L}\p{N}]/u.test(sign);
const isSpace = (sign: string) => !sign.trim();

/** Plain `text` without the signs of Markdown: `**bold**`, `_title_`, a line of stars. Lists get a dot; a lone star or underscore is the text's own. */
export const withoutMarkdown = (text: string): string => {
  if (!/[*_\\]/.test(text)) return text;
  const marked = text.replace(/^[^\S\n]*\*[^\S\n]+(?=[^\s*])/gm, "\u2022 ");
  const left = new Set<number>();
  /** Where a single star or underscore waits for its other half. */
  const open = new Map<string, number>();
  let isBold = false;
  for (const { 0: run, index } of marked.matchAll(/\n\s*\n|\*+|_+/g)) {
    if (run.startsWith("\n")) {
      open.clear();
      continue;
    }
    const before = marked[index - 1] ?? "";
    const after = marked[index + run.length] ?? "";
    // An escaped sign, and the middle of a word: "snake_case", "f**k".
    const isMeant = before === "\\" || (isWord(before) && isWord(after));
    if (isMeant) continue;
    const [sign] = run as unknown as [string];
    const starts = !isSpace(after) && !isWord(before);
    if (run.length > 1) {
      // "f***" and "f** you" have no start. Some copies lost one half of a pair, which is no reason to show the other.
      const isEnd = run.length === 2 && (!isWord(before) || !after || after === "\n");
      if (!starts && !isSpace(before) && !isBold && !isEnd) continue;
      isBold = starts || isSpace(before);
      if (run.length > 2 && starts) open.set(sign, index);
      else if (run.length > 2 && open.has(sign)) {
        left.add(open.get(sign)!);
        open.delete(sign);
      }
      left.add(index);
    } else if (open.has(sign) && !isSpace(before)) {
      left.add(open.get(sign)!).add(index);
      open.delete(sign);
    } else if (starts) open.set(sign, index);
  }
  return marked
    .replace(/\*+|_+/g, (run, index: number) => (left.has(index) ? "" : run))
    .replace(/\\(?=[*_]|$)/gm, "")
    .replace(/^[^\S\n]+|[^\S\n]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
};

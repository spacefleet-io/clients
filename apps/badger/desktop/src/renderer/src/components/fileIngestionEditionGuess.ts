/**
 * INGS-EDIT-08: which edition a dropped file belongs to, from its file name and its length.
 *
 * Limits (agent's reading, INGS-EDIT-08): a length within 60 s of an edition's matches it; more
 * than 15 min from every edition is a new edition; anything between asks. The question preselects nothing (Chris
 * 2026-12-19): it suggests "A new edition" when the lengths compare, and nothing when a length is unknown.
 */

/** A length this close to an edition's is that edition. */
export const EDITION_MATCH_SECONDS = 60;
/** A length further than this from every edition's is a new edition. */
export const EDITION_NEW_SECONDS = 15 * 60;

/** Cut words a file name or container title may carry, with their edition names. Longer phrases first. */
const CUT_WORDS: ReadonlyArray<{ name: string; pattern: RegExp }> = [
  { name: "Director's Cut", pattern: /directors?'?s? cut/ },
  { name: "Final Cut", pattern: /final cut/ },
  { name: "Special Edition", pattern: /special edition/ },
  { name: "Collector's Edition", pattern: /collectors?'?s? edition/ },
  { name: "Rogue Cut", pattern: /rogue cut/ },
  { name: "Snyder Cut", pattern: /snyder cut/ },
  { name: "Assembly Cut", pattern: /assembly cut/ },
  { name: "Open Matte", pattern: /open matte/ },
  { name: "Alternate Cut", pattern: /alternat(?:e|ive) (?:cut|edition|ending)/ },
  { name: "Theatrical", pattern: /theatrical(?: cut| edition| version| release)?/ },
  { name: "Extended", pattern: /extended(?: cut| edition| version)?/ },
  { name: "Unrated", pattern: /unrated(?: cut| edition| version)?/ },
  { name: "Uncut", pattern: /uncut(?: edition| version)?/ },
  { name: "Ultimate", pattern: /ultimate(?: cut| edition)?/ },
  { name: "Redux", pattern: /redux/ },
  { name: "Workprint", pattern: /workprint/ },
  { name: "Roadshow", pattern: /roadshow(?: cut| edition| version)?/ },
  { name: "IMAX", pattern: /imax(?: edition| enhanced)?/ },
];

const VIDEO_EXT = /\.(?:mkv|mp4|avi|mov|m4v|wmv|webm|ts|m2ts)$/i;
const EXPLICIT_EDITION_TAG = /\{edition-([^}]+)\}/i;

const normalizeCutText = (value: string) =>
  value
    .toLowerCase()
    .replace(/[._\-()[\]{}:,!?]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const matchCutWord = (normalized: string): string | null => {
  if (!normalized) return null;
  const words = ` ${normalized} `;
  for (const cut of CUT_WORDS) {
    if (new RegExp(` ${cut.pattern.source} `).test(words)) return cut.name;
  }
  return null;
};

const readCutFromSource = (source: string, normalizedTitle: string | null): string | null => {
  const explicit = EXPLICIT_EDITION_TAG.exec(source);
  if (explicit) {
    const raw = explicit[1]?.trim() ?? "";
    if (raw) return matchCutWord(normalizeCutText(raw)) ?? raw;
  }
  let normalized = normalizeCutText(source);
  if (normalizedTitle) {
    const escapedTitle = normalizedTitle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    normalized = normalized
      .replace(new RegExp(`(^| )${escapedTitle}(?= |$)`), "$1")
      .replace(/\s+/g, " ")
      .trim();
  }
  return matchCutWord(normalized);
};

export type ReadCutNameOptions = {
  /** Container metadata title (e.g. ffprobe `format.tags.title`), checked only when the file name names no cut. */
  containerTitle?: string | null;
  /** Matched movie or show title, stripped before scanning so titles like "Uncut Gems" do not false-positive. */
  mediaTitle?: string | null;
};

/** The cut a file name (or its container title fallback) names, or null. Only the base name counts. */
export const readCutName = (fileName: string, options?: ReadCutNameOptions): string | null => {
  const base = (fileName.split(/[\\/]/).pop() ?? fileName).replace(VIDEO_EXT, "");
  const normalizedTitle = options?.mediaTitle ? normalizeCutText(options.mediaTitle) || null : null;
  const fromName = readCutFromSource(base, normalizedTitle);
  if (fromName) return fromName;
  const containerTitle = options?.containerTitle?.trim();
  return containerTitle ? readCutFromSource(containerTitle, normalizedTitle) : null;
};

export type EditionGuessCandidate = {
  id: string;
  /** "" for the unnamed edition every title starts with. */
  name: string;
  durationSeconds: number | null;
};

export type EditionGuess =
  /** The title has no edition yet: the file starts its first one, named after the cut when the name has one. */
  | { kind: "first"; name: string }
  | { kind: "existing"; editionId: string }
  /** A new edition; `name` null means only the length differs, so the row names it by its length. */
  | { kind: "new"; name: string | null }
  /** Unsure: ask. `closestEditionId` is the edition whose length is nearest, null when no length compares. */
  | { kind: "ask"; suggestion: "new" | null; closestEditionId: string | null };

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export const guessEdition = (input: {
  fileName: string;
  containerTitle?: string | null;
  mediaTitle?: string | null;
  durationSeconds: number | null;
  editions: ReadonlyArray<EditionGuessCandidate>;
}): EditionGuess => {
  const { editions, durationSeconds } = input;
  const cut = readCutName(input.fileName, { containerTitle: input.containerTitle, mediaTitle: input.mediaTitle });
  if (editions.length === 0) return { kind: "first", name: cut ?? "" };

  if (cut) {
    const named = editions.find((edition) => sameName(edition.name, cut));
    return named ? { kind: "existing", editionId: named.id } : { kind: "new", name: cut };
  }

  let closest: { id: string; gap: number } | null = null;
  for (const edition of editions) {
    if (durationSeconds === null || edition.durationSeconds === null) continue;
    const gap = Math.abs(edition.durationSeconds - durationSeconds);
    if (!closest || gap < closest.gap) closest = { id: edition.id, gap };
  }
  // A length that cannot be compared is never a confident guess (agent's reading).
  if (!closest) return { kind: "ask", suggestion: null, closestEditionId: null };
  if (closest.gap <= EDITION_MATCH_SECONDS) return { kind: "existing", editionId: closest.id };
  if (closest.gap > EDITION_NEW_SECONDS && editions.every((edition) => edition.durationSeconds !== null)) {
    return { kind: "new", name: null };
  }
  return { kind: "ask", suggestion: "new", closestEditionId: closest.id };
};

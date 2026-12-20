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

/** Cut words a file name may carry, with their edition names. Longer phrases first, so "Final Cut" wins over "Cut". */
const CUT_WORDS: ReadonlyArray<{ name: string; pattern: RegExp }> = [
  { name: "Director's Cut", pattern: /directors?'?s? cut/ },
  { name: "Final Cut", pattern: /final cut/ },
  { name: "Special Edition", pattern: /special edition/ },
  { name: "Theatrical", pattern: /theatrical/ },
  { name: "Extended", pattern: /extended/ },
  { name: "Unrated", pattern: /unrated/ },
  { name: "Uncut", pattern: /uncut/ },
  { name: "Ultimate", pattern: /ultimate/ },
];

/** The cut a file name names, or null. Only the base name counts; dots, dashes and underscores read as spaces. */
export const readCutName = (fileName: string): string | null => {
  const base = fileName.split(/[\\/]/).pop() ?? fileName;
  const words = ` ${base.toLowerCase().replace(/[._\-()[\]]+/g, " ").replace(/\s+/g, " ").trim()} `;
  for (const cut of CUT_WORDS) {
    if (new RegExp(` ${cut.pattern.source} `).test(words)) return cut.name;
  }
  return null;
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
  durationSeconds: number | null;
  editions: ReadonlyArray<EditionGuessCandidate>;
}): EditionGuess => {
  const { editions, durationSeconds } = input;
  const cut = readCutName(input.fileName);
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

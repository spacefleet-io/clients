/**
 * What the import does with one film's or one episode's dropped video files (INGS-EDIT-01, -03, -04, -08, INGS-QUAL-07):
 * the edition they join, which files add silently, which questions remain open, and the hints each file is sent with.
 *
 * Nothing is ever answered for the user (Chris 2026-12-19): an open question keeps Add disabled until answered.
 */
import { qualityRank } from "@/lib/labJobs";
import { guessEdition, type EditionGuess } from "./fileIngestionEditionGuess";

/** Answer to "Which edition is this?" that makes a new edition; any other answer is an edition id. */
export const NEW_EDITION_ANSWER = "new";

export type EditionPlanStoredEdition = {
  id: string;
  /** "" for the unnamed edition. */
  name: string;
  durationSeconds: number | null;
  /** Stored versions, app-made ones included. */
  versions: ReadonlyArray<{ id: string; quality: string }>;
};

export type EditionPlanFile = {
  candidateId: string;
  fileName: string;
  quality: string;
  durationSeconds: number | null;
};

export type EditionPlanSlotInput = {
  slotId: string;
  /** The video files selected for import in this film or episode. */
  files: ReadonlyArray<EditionPlanFile>;
  storedEditions: ReadonlyArray<EditionPlanStoredEdition>;
};

export type EditionPlanAnswer = {
  /** `NEW_EDITION_ANSWER` or a stored edition id. */
  edition?: string;
  newEditionName?: string;
  /** Per quality stored in the target edition: keep the stored version or replace it. */
  versions?: Record<string, "keep" | "replace">;
};

export type EditionPlanTarget =
  /** The title has no edition yet: the files start its first, unnamed one (INGS-NAME-01). */
  | { kind: "first" }
  | { kind: "existing"; editionId: string; asked: boolean }
  /** `name` null: nothing names it, so it is named by its length when sent. */
  | { kind: "new"; name: string | null; durationSeconds: number | null; asked: boolean }
  | { kind: "ask"; suggestion: "new" | null; closestEditionId: string | null };

export type EditionPlanFileStatus =
  | { kind: "add" }
  | { kind: "sameQuality"; formatId: string; answer: "keep" | "replace" | null };

export type EditionPlanQuestion = { kind: "edition" } | { kind: "version"; quality: string; formatId: string };

export type EditionPlanSlot = {
  slotId: string;
  /** The highest-quality file: its name and length make the guess. */
  lead: EditionPlanFile | null;
  guess: EditionGuess | null;
  target: EditionPlanTarget;
  files: Array<{ file: EditionPlanFile; status: EditionPlanFileStatus }>;
  /** Open questions only, in display order. */
  questions: EditionPlanQuestion[];
  /** Qualities the target edition already stores; empty for a new or first edition, or while still asking. */
  targetQualities: string[];
};

const resolveTarget = (
  guess: EditionGuess,
  lead: EditionPlanFile,
  stored: ReadonlyArray<EditionPlanStoredEdition>,
  answer: EditionPlanAnswer | undefined
): EditionPlanTarget => {
  if (guess.kind === "first") return { kind: "first" };
  if (guess.kind === "existing") return { kind: "existing", editionId: guess.editionId, asked: false };
  if (guess.kind === "new") {
    return { kind: "new", name: guess.name, durationSeconds: lead.durationSeconds, asked: false };
  }
  if (answer?.edition === NEW_EDITION_ANSWER) {
    const typed = answer.newEditionName?.trim();
    return { kind: "new", name: typed ? typed : null, durationSeconds: lead.durationSeconds, asked: true };
  }
  if (answer?.edition && stored.some((edition) => edition.id === answer.edition)) {
    return { kind: "existing", editionId: answer.edition, asked: true };
  }
  return { kind: "ask", suggestion: guess.suggestion, closestEditionId: guess.closestEditionId };
};

export const planEditionSlot = (input: EditionPlanSlotInput, answer?: EditionPlanAnswer): EditionPlanSlot => {
  const lead = input.files.reduce<EditionPlanFile | null>(
    // A lower rank is a higher quality.
    (best, file) => (!best || qualityRank(file.quality) < qualityRank(best.quality) ? file : best),
    null
  );
  if (!lead) return { slotId: input.slotId, lead: null, guess: null, target: { kind: "first" }, files: [], questions: [], targetQualities: [] };

  const guess = guessEdition({ fileName: lead.fileName, durationSeconds: lead.durationSeconds, editions: input.storedEditions });
  const target = resolveTarget(guess, lead, input.storedEditions, answer);
  const targetEdition =
    target.kind === "existing" ? input.storedEditions.find((edition) => edition.id === target.editionId) ?? null : null;

  const questions: EditionPlanQuestion[] = target.kind === "ask" ? [{ kind: "edition" }] : [];
  const files = input.files.map((file) => {
    const stored = targetEdition?.versions.find((version) => version.quality === file.quality);
    if (!stored) return { file, status: { kind: "add" } as const };
    const versionAnswer = answer?.versions?.[file.quality] ?? null;
    if (!versionAnswer) questions.push({ kind: "version", quality: file.quality, formatId: stored.id });
    return { file, status: { kind: "sameQuality", formatId: stored.id, answer: versionAnswer } as const };
  });

  return {
    slotId: input.slotId,
    lead,
    guess,
    target,
    files,
    questions,
    targetQualities: targetEdition ? [...new Set(targetEdition.versions.map((version) => version.quality))] : [],
  };
};

export type EditionFileHint = {
  editionId?: string;
  newEdition?: { name: string; durationSeconds: number | null };
  replaceFormatId?: string;
};

/**
 * The hints each file is sent with, the files left out (Keep mine), and `edition`: the hint for a file that only adds
 * tracks to the slot's edition. Call only once the slot has no open question.
 * `newEditionId` is made once per slot; `unnamedName` names a new edition nothing named ("Edition (1 h 52 min)").
 */
export const editionFileHints = (
  slot: EditionPlanSlot,
  ids: { newEditionId: string; unnamedName: string }
): { hints: Map<string, EditionFileHint>; skipped: Set<string>; edition: EditionFileHint } => {
  const hints = new Map<string, EditionFileHint>();
  const skipped = new Set<string>();
  const { target } = slot;
  const editionHint: EditionFileHint =
    target.kind === "existing"
      ? { editionId: target.editionId }
      : target.kind === "new"
        ? { editionId: ids.newEditionId, newEdition: { name: target.name ?? ids.unnamedName, durationSeconds: target.durationSeconds } }
        : {};
  for (const { file, status } of slot.files) {
    if (status.kind === "sameQuality" && status.answer !== "replace") {
      skipped.add(file.candidateId);
      continue;
    }
    hints.set(file.candidateId, status.kind === "sameQuality" ? { ...editionHint, replaceFormatId: status.formatId } : { ...editionHint });
  }
  return { hints, skipped, edition: editionHint };
};

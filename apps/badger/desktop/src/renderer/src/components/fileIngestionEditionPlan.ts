/**
 * What the import does with one film's or one episode's dropped video files (INGS-EDIT-01, -03, -04, -08, -09,
 * INGS-QUAL-07): how they split into editions, the edition each group joins, which files add silently, which questions
 * remain open, and the hints each file is sent with.
 *
 * Nothing is ever answered for the user (Chris 2026-12-19): an open question keeps Add disabled until answered.
 */
import { qualityRank } from "@/lib/labJobs";
import { EDITION_MATCH_SECONDS, EDITION_NEW_SECONDS, guessEdition, readCutName, type EditionGuess } from "./fileIngestionEditionGuess";

/** Answer to "Which edition is this?" that makes a new edition; `joinGroupAnswer` joins another dropped group; any other answer is an edition id. */
export const NEW_EDITION_ANSWER = "new";
const JOIN_PREFIX = "group:";
export const joinGroupAnswer = (groupKey: string) => `${JOIN_PREFIX}${groupKey}`;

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
  containerTitle?: string | null;
  quality: string;
  durationSeconds: number | null;
};

export type EditionPlanSlotInput = {
  slotId: string;
  mediaTitle?: string | null;
  /** Every video file dropped for this film or episode. */
  files: ReadonlyArray<EditionPlanFile>;
  storedEditions: ReadonlyArray<EditionPlanStoredEdition>;
};

export type EditionPlanGroupAnswer = {
  /** `NEW_EDITION_ANSWER`, `joinGroupAnswer(key)` or a stored edition id. */
  edition?: string;
  newEditionName?: string;
  /** Per quality stored in the target edition: keep the stored version or replace it. */
  versions?: Record<string, "keep" | "replace">;
};

export type EditionPlanAnswer = {
  /** Per group key. */
  groups?: Record<string, EditionPlanGroupAnswer>;
  /** Per keep key: the candidate kept when several dropped files share one edition and one quality. */
  keep?: Record<string, string>;
};

export type EditionPlanTarget =
  /** The title has no edition yet and every file is one edition: it starts its first, unnamed one (INGS-NAME-01). */
  | { kind: "first" }
  | { kind: "existing"; editionId: string; asked: boolean }
  /** `name` null: nothing names it, so it is named by its length when sent. */
  | { kind: "new"; name: string | null; durationSeconds: number | null; asked: boolean }
  /** Answered: the same edition as an earlier dropped group. */
  | { kind: "join"; groupKey: string }
  /** `groupKeys`: earlier dropped groups offered as "Same edition as …". */
  | { kind: "ask"; suggestion: "new" | null; closestEditionId: string | null; groupKeys: string[] };

export type EditionPlanFileStatus =
  | { kind: "add" }
  | { kind: "sameQuality"; formatId: string; answer: "keep" | "replace" | null }
  /** Several dropped files of one edition and one quality: which one to keep is still open. */
  | { kind: "pick"; keepKey: string }
  | { kind: "notKept"; keptCandidateId: string };

export type EditionPlanQuestion =
  | { kind: "edition"; groupKey: string }
  | { kind: "version"; groupKey: string; quality: string; formatId: string }
  | { kind: "keep"; groupKey: string; keepKey: string; quality: string; candidateIds: string[] };

/** The text that says why a title waits for an answer: the edition first, then a stored version, then the dropped files. */
export const editionQuestionsReasonKey = (questions: ReadonlyArray<EditionPlanQuestion>) => {
  if (questions.some((question) => question.kind === "edition")) return "ingestion.editions.sidebarWhichEdition";
  return questions.some((question) => question.kind === "version")
    ? "ingestion.editions.sidebarSameQuality"
    : "ingestion.editions.sidebarSameQualityDropped";
};

export type EditionPlanGroup = {
  /** The candidate id of the group's first file. */
  key: string;
  /** The highest-quality file: its name and length make the guess. */
  lead: EditionPlanFile;
  guess: EditionGuess;
  target: EditionPlanTarget;
  files: Array<{ file: EditionPlanFile; status: EditionPlanFileStatus }>;
  /** Open questions of this group, in display order. */
  questions: EditionPlanQuestion[];
};

export type EditionPlanSlot = {
  slotId: string;
  groups: EditionPlanGroup[];
  /** Every open question, group by group. */
  questions: EditionPlanQuestion[];
  /** Qualities the existing editions the groups join already store. */
  targetQualities: string[];
};

/**
 * Splits the files into editions: by cut word first, then by length (a file within 60 s of the shortest file of a
 * cluster joins it); a file with neither stands alone. Groups keep the order their files were dropped in.
 */
const groupFiles = (files: ReadonlyArray<EditionPlanFile>, mediaTitle?: string | null): EditionPlanFile[][] => {
  const groupOf = new Map<string, EditionPlanFile[]>();
  const byCut = new Map<string, EditionPlanFile[]>();
  const timed: EditionPlanFile[] = [];
  for (const file of files) {
    const cut = readCutName(file.fileName, { containerTitle: file.containerTitle, mediaTitle });
    if (cut) {
      const group = byCut.get(cut) ?? [];
      byCut.set(cut, group);
      groupOf.set(file.candidateId, group);
    } else if (file.durationSeconds !== null) {
      timed.push(file);
    } else {
      groupOf.set(file.candidateId, []);
    }
  }
  let cluster: { start: number; files: EditionPlanFile[] } | null = null;
  for (const file of [...timed].sort((a, b) => (a.durationSeconds ?? 0) - (b.durationSeconds ?? 0))) {
    const seconds = file.durationSeconds ?? 0;
    if (!cluster || seconds - cluster.start > EDITION_MATCH_SECONDS) cluster = { start: seconds, files: [] };
    groupOf.set(file.candidateId, cluster.files);
  }
  const ordered: EditionPlanFile[][] = [];
  for (const file of files) {
    const group = groupOf.get(file.candidateId);
    if (!group) continue;
    if (group.length === 0) ordered.push(group);
    group.push(file);
  }
  return ordered;
};

const bestOf = (files: ReadonlyArray<EditionPlanFile>): EditionPlanFile =>
  // A lower rank is a higher quality; on a tie the first file leads.
  files.reduce((best, file) => (qualityRank(file.quality) < qualityRank(best.quality) ? file : best));

/** Whether an earlier dropped group may be the same edition: a length within 15 min, or one that cannot compare. */
const nearEarlier = (lead: EditionPlanFile, earlier: ReadonlyArray<{ lead: EditionPlanFile }>) =>
  earlier.some(
    (group) =>
      lead.durationSeconds === null ||
      group.lead.durationSeconds === null ||
      Math.abs(group.lead.durationSeconds - lead.durationSeconds) <= EDITION_NEW_SECONDS
  );

const guessTarget = (
  guess: EditionGuess,
  lead: EditionPlanFile,
  index: number,
  groupCount: number,
  earlier: ReadonlyArray<{ key: string; lead: EditionPlanFile }>
): EditionPlanTarget => {
  const groupKeys = earlier.map((group) => group.key);
  const newTarget = (name: string | null): EditionPlanTarget => ({ kind: "new", name, durationSeconds: lead.durationSeconds, asked: false });
  if (guess.kind === "first") {
    if (guess.name) return newTarget(guess.name);
    if (groupCount === 1) return { kind: "first" };
    if (index === 0) return newTarget(null);
  } else if (guess.kind === "existing") {
    return { kind: "existing", editionId: guess.editionId, asked: false };
  } else if (guess.kind === "new") {
    if (guess.name) return newTarget(guess.name);
  } else {
    return { kind: "ask", suggestion: guess.suggestion, closestEditionId: guess.closestEditionId, groupKeys };
  }
  // Only the length tells this group apart; an earlier dropped group that may be the same edition asks.
  if (!nearEarlier(lead, earlier)) return newTarget(null);
  const comparable = lead.durationSeconds !== null && earlier.every((group) => group.lead.durationSeconds !== null);
  return { kind: "ask", suggestion: comparable ? "new" : null, closestEditionId: null, groupKeys };
};

const answerTarget = (
  guessed: EditionPlanTarget,
  lead: EditionPlanFile,
  stored: ReadonlyArray<EditionPlanStoredEdition>,
  answer: EditionPlanGroupAnswer | undefined
): EditionPlanTarget => {
  const typed = answer?.newEditionName?.trim() || null;
  if (guessed.kind === "new" && guessed.name === null && typed) return { ...guessed, name: typed };
  if (guessed.kind !== "ask") return guessed;
  const edition = answer?.edition;
  if (edition === NEW_EDITION_ANSWER) return { kind: "new", name: typed, durationSeconds: lead.durationSeconds, asked: true };
  if (edition?.startsWith(JOIN_PREFIX)) {
    const groupKey = edition.slice(JOIN_PREFIX.length);
    if (guessed.groupKeys.includes(groupKey)) return { kind: "join", groupKey };
  } else if (edition && stored.some((candidate) => candidate.id === edition)) {
    return { kind: "existing", editionId: edition, asked: true };
  }
  return guessed;
};

export const planEditionSlot = (input: EditionPlanSlotInput, answer?: EditionPlanAnswer): EditionPlanSlot => {
  const fileGroups = groupFiles(input.files, input.mediaTitle);
  const planned: Array<{ key: string; lead: EditionPlanFile; guess: EditionGuess; target: EditionPlanTarget; files: EditionPlanFile[] }> = [];
  for (const [index, files] of fileGroups.entries()) {
    const lead = bestOf(files);
    const key = files[0]?.candidateId ?? lead.candidateId;
    const guess = guessEdition({
      fileName: lead.fileName,
      containerTitle: lead.containerTitle,
      mediaTitle: input.mediaTitle,
      durationSeconds: lead.durationSeconds,
      editions: input.storedEditions,
    });
    const guessed = guessTarget(guess, lead, index, fileGroups.length, planned);
    planned.push({ key, lead, guess, target: answerTarget(guessed, lead, input.storedEditions, answer?.groups?.[key]), files });
  }

  const byKey = new Map(planned.map((group) => [group.key, group]));
  /** The edition a group's files land in: a stored edition, or the group that starts a new one; null while asking. */
  const effective = (group: (typeof planned)[number]): { editionKey: string; stored: EditionPlanStoredEdition | null } | null => {
    const { target } = group;
    if (target.kind === "ask") return null;
    if (target.kind === "join") {
      const joined = byKey.get(target.groupKey);
      return joined ? effective(joined) : null;
    }
    if (target.kind === "existing") {
      return { editionKey: `edition:${target.editionId}`, stored: input.storedEditions.find((edition) => edition.id === target.editionId) ?? null };
    }
    return { editionKey: `group:${group.key}`, stored: null };
  };

  // Several dropped files of one edition and one quality: only one is kept.
  const buckets = new Map<string, Array<{ file: EditionPlanFile; groupKey: string }>>();
  for (const group of planned) {
    const edition = effective(group);
    if (!edition) continue;
    for (const file of group.files) {
      if (file.quality === "unknown") continue;
      const keepKey = `${edition.editionKey}|${file.quality}`;
      buckets.set(keepKey, [...(buckets.get(keepKey) ?? []), { file, groupKey: group.key }]);
    }
  }
  const keepKeyOf = new Map<string, string>();
  for (const [keepKey, entries] of buckets) {
    if (entries.length > 1) for (const entry of entries) keepKeyOf.set(entry.file.candidateId, keepKey);
  }

  const qualities = new Set<string>();
  const groups: EditionPlanGroup[] = planned.map((group) => {
    const edition = effective(group);
    for (const version of edition?.stored?.versions ?? []) qualities.add(version.quality);
    const groupAnswer = answer?.groups?.[group.key];
    const questions: EditionPlanQuestion[] = group.target.kind === "ask" ? [{ kind: "edition", groupKey: group.key }] : [];
    const files = group.files.map((file) => {
      const keepKey = keepKeyOf.get(file.candidateId);
      if (keepKey) {
        const bucket = buckets.get(keepKey) ?? [];
        const kept = answer?.keep?.[keepKey];
        if (!kept || !bucket.some((entry) => entry.file.candidateId === kept)) {
          if (bucket[0]?.file.candidateId === file.candidateId) {
            questions.push({ kind: "keep", groupKey: group.key, keepKey, quality: file.quality, candidateIds: bucket.map((entry) => entry.file.candidateId) });
          }
          return { file, status: { kind: "pick", keepKey } as const };
        }
        if (kept !== file.candidateId) return { file, status: { kind: "notKept", keptCandidateId: kept } as const };
      }
      const stored = edition?.stored?.versions.find((version) => version.quality === file.quality);
      if (!stored) return { file, status: { kind: "add" } as const };
      const versionAnswer = groupAnswer?.versions?.[file.quality] ?? null;
      if (!versionAnswer) questions.push({ kind: "version", groupKey: group.key, quality: file.quality, formatId: stored.id });
      return { file, status: { kind: "sameQuality", formatId: stored.id, answer: versionAnswer } as const };
    });
    return { key: group.key, lead: group.lead, guess: group.guess, target: group.target, files, questions };
  });

  return { slotId: input.slotId, groups, questions: groups.flatMap((group) => group.questions), targetQualities: [...qualities] };
};

/**
 * The dropped files whose tracks are checked together for duplicates (INGS-DEDUP-01/02), one entry per edition they
 * land in: `editionId` is the stored edition's, null for an edition the drop starts. Only files that will be added
 * count (a version added, or one replacing a stored version); a group whose edition is still asked waits.
 */
export const editionTrackCheckGroups = (slot: EditionPlanSlot): Array<{ editionId: string | null; candidateIds: string[] }> => {
  const byKey = new Map(slot.groups.map((group) => [group.key, group]));
  const editionOf = (group: EditionPlanGroup): { key: string; editionId: string | null } | null => {
    const { target } = group;
    if (target.kind === "ask") return null;
    if (target.kind === "join") {
      const joined = byKey.get(target.groupKey);
      return joined ? editionOf(joined) : null;
    }
    if (target.kind === "existing") return { key: `edition:${target.editionId}`, editionId: target.editionId };
    return { key: `group:${group.key}`, editionId: null };
  };
  const checks = new Map<string, { editionId: string | null; candidateIds: string[] }>();
  for (const group of slot.groups) {
    const edition = editionOf(group);
    if (!edition) continue;
    const added = group.files
      .filter(({ status }) => status.kind === "add" || (status.kind === "sameQuality" && status.answer === "replace"))
      .map(({ file }) => file.candidateId);
    if (added.length === 0) continue;
    const check = checks.get(edition.key) ?? { editionId: edition.editionId, candidateIds: [] };
    check.candidateIds.push(...added);
    checks.set(edition.key, check);
  }
  return [...checks.values()];
};

export type EditionFileHint = {
  editionId?: string;
  newEdition?: { name: string; durationSeconds: number | null };
  replaceFormatId?: string;
};

/**
 * The hints each file is sent with, the files left out (Keep mine, or another dropped file kept), and `edition`: the
 * hint for a file that only adds tracks, which joins the first group's edition. Call only once the slot has no open
 * question. `newEditionId` gives each new edition its id, once per group; `unnamedName` names a new edition nothing
 * named ("Edition (1 h 52 min)").
 */
export const editionFileHints = (
  slot: EditionPlanSlot,
  ids: { newEditionId: (groupKey: string) => string; unnamedName: (seconds: number | null) => string }
): { hints: Map<string, EditionFileHint>; skipped: Set<string>; edition: EditionFileHint } => {
  const groupHints = new Map<string, EditionFileHint>();
  for (const group of slot.groups) {
    const { target } = group;
    groupHints.set(
      group.key,
      target.kind === "existing"
        ? { editionId: target.editionId }
        : target.kind === "new"
          ? {
              editionId: ids.newEditionId(group.key),
              newEdition: { name: target.name ?? ids.unnamedName(target.durationSeconds), durationSeconds: target.durationSeconds },
            }
          : target.kind === "join"
            ? groupHints.get(target.groupKey) ?? {}
            : {}
    );
  }
  const hints = new Map<string, EditionFileHint>();
  const skipped = new Set<string>();
  for (const group of slot.groups) {
    const hint = groupHints.get(group.key) ?? {};
    for (const { file, status } of group.files) {
      if (status.kind === "notKept" || status.kind === "pick" || (status.kind === "sameQuality" && status.answer !== "replace")) {
        skipped.add(file.candidateId);
        continue;
      }
      hints.set(file.candidateId, status.kind === "sameQuality" ? { ...hint, replaceFormatId: status.formatId } : { ...hint });
    }
  }
  const first = slot.groups[0];
  return { hints, skipped, edition: first ? groupHints.get(first.key) ?? {} : {} };
};

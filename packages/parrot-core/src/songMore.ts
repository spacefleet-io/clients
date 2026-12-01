/**
 * "More options" in a song's Edit details (PAR-FIELD-01, PAR-FIELD-02), the part every app's form shares: the words,
 * the draft the form keeps, what it saves, and the checks "Add a field" makes. The desktop and web dialog
 * (`@space/ui/parrot/song-fields`) and the phone's (`apps/parrot/mobile/src/state/manage.tsx`) only draw it.
 */
import { parseParrotSongFieldValue } from "./libraryView";
import type { ParrotShellKey } from "./shellStrings";
import {
  cleanParrotSongFieldName,
  encodeParrotSongFieldValue,
  findParrotSongFieldByName,
  nextParrotSongFieldPosition,
  parrotDayText,
  parseParrotBpm,
  splitParrotChoices,
  type ParrotBpmSource,
  type ParrotSongFieldDef,
  type ParrotSongFieldStored,
  type ParrotSongMoreEdit,
  type ParrotUserFieldKind,
} from "./songFields";

export type ParrotSongMoreLabels = {
  moreOptions: string;
  yourFields: string;
  addField: string;
  /** The kinds a field can hold, each said with an example: never a data-type word. */
  kinds: Record<ParrotUserFieldKind, string>;
  fieldName: string;
  fieldChoices: string;
  fieldNameTaken: (name: string) => string;
  fieldAdd: string;
  fieldCancel: string;
  yes: string;
  no: string;
  unset: string;
  bpm: string;
  tapTempo: string;
  bpmInvalid: string;
  /** Where the BPM shown came from, under the box. */
  bpmSource: Record<ParrotBpmSource | "unmeasured", string>;
};

/** The section's words from the shell's shared words, in the app's language. */
export const parrotSongMoreLabels = (t: (key: ParrotShellKey, vars?: Record<string, string | number>) => string): ParrotSongMoreLabels => ({
  moreOptions: t("manage.moreOptions"),
  yourFields: t("manage.yourFields"),
  addField: t("manage.addField"),
  kinds: { number: t("manage.fieldNumber"), choice: t("manage.fieldChoice"), yesno: t("manage.fieldYesNo"), date: t("manage.fieldDate"), note: t("manage.fieldNote") },
  fieldName: t("manage.fieldName"),
  fieldChoices: t("manage.fieldChoices"),
  fieldNameTaken: (name) => t("manage.fieldNameTaken", { name }),
  fieldAdd: t("manage.fieldAdd"),
  fieldCancel: t("manage.fieldCancel"),
  yes: t("manage.fieldYes"),
  no: t("manage.fieldNo"),
  unset: t("manage.fieldUnset"),
  bpm: t("manage.bpm"),
  tapTempo: t("manage.tapTempo"),
  bpmInvalid: t("manage.bpmInvalid"),
  bpmSource: { user: t("manage.bpmYours"), tags: t("manage.bpmTags"), detected: t("manage.bpmDetected"), none: t("manage.bpmNone"), unmeasured: t("manage.bpmNotMeasured") },
});

/** What the dialog opens "More options" with: the user's fields, and this song's tempo and values. */
export type ParrotSongMore = {
  defs: readonly ParrotSongFieldDef[];
  values: Readonly<Record<string, ParrotSongFieldStored>>;
  bpm: number | null;
  bpmSource: ParrotBpmSource | null;
  labels: ParrotSongMoreLabels;
};

/**
 * The section as the user left it: the BPM box, each number, date or note box's text (kept as typed so a half-typed
 * "7." stays), each yes/no or choice he set, and the fields he added.
 */
export type ParrotSongMoreDraft = {
  bpmText: string;
  texts: Record<string, string>;
  picks: Record<string, ParrotSongFieldStored | null>;
  added: ParrotSongFieldDef[];
};

/** A number, a date or a note is typed in a box; a yes/no or a choice is picked. */
export const isParrotSongFieldTyped = (kind: ParrotUserFieldKind) => kind === "number" || kind === "date" || kind === "note";

const textOf = (def: ParrotSongFieldDef, value: ParrotSongFieldStored | undefined) =>
  value === undefined ? "" : def.kind === "date" && typeof value === "number" ? parrotDayText(value) : String(value);

export const parrotSongMoreDraft = (more: ParrotSongMore): ParrotSongMoreDraft => ({
  bpmText: more.bpm === null ? "" : String(more.bpm),
  texts: Object.fromEntries(more.defs.filter((def) => isParrotSongFieldTyped(def.kind)).map((def) => [def.id, textOf(def, more.values[def.id])])),
  picks: {},
  added: [],
});

/** The fields the section shows, the ones just added included, in the user's order. */
export const parrotSongMoreDefs = (more: ParrotSongMore, draft: ParrotSongMoreDraft): ParrotSongFieldDef[] =>
  [...more.defs, ...draft.added].sort((a, b) => a.position - b.position);

/** A typed box's value: undefined when empty, null when it is not a value of the field. */
export const parrotSongMoreTypedValue = (def: ParrotSongFieldDef, text: string, defs: readonly ParrotSongFieldDef[]): ParrotSongFieldStored | null | undefined =>
  def.kind === "note" ? text.trim() || undefined : parseParrotSongFieldValue(`f:${def.id}`, text, defs);

/** A yes/no or choice field's value as the section shows it: what the user picked, else what the song has. */
export const parrotSongMorePicked = (more: ParrotSongMore, draft: ParrotSongMoreDraft, def: ParrotSongFieldDef): ParrotSongFieldStored | null =>
  def.id in draft.picks ? draft.picks[def.id] : (more.values[def.id] ?? null);

/** A choice's picks after a tap on `choice`: on when it was off, off when on; none left is no value. */
export const toggleParrotSongChoice = (picked: ParrotSongFieldStored | null, choice: string): string[] | null => {
  const now = Array.isArray(picked) ? (picked as readonly string[]) : [];
  const next = now.includes(choice) ? now.filter((each) => each !== choice) : [...now, choice];
  return next.length > 0 ? next : null;
};

/** The BPM box's state: the tempo typed (undefined when empty, null when no tempo) and the line under the box. */
export const parrotSongMoreBpm = (more: ParrotSongMore, draft: ParrotSongMoreDraft): { bpm: number | null | undefined; note: string; invalid: boolean } => {
  const bpm = parseParrotBpm(draft.bpmText);
  if (bpm === null) return { bpm, note: more.labels.bpmInvalid, invalid: true };
  const changed = (bpm ?? null) !== more.bpm;
  return { bpm, note: changed ? more.labels.bpmSource.user : more.labels.bpmSource[more.bpmSource ?? "unmeasured"], invalid: false };
};

/**
 * What the draft changes, or null when nothing; `invalid` while a box holds something that is no value of its field
 * (Save waits). Only the values that differ from what the song had are sent; a typed BPM replaces the measured one.
 */
export const parrotSongMoreEditOf = (more: ParrotSongMore, draft: ParrotSongMoreDraft): { edit: ParrotSongMoreEdit | null; invalid: boolean } => {
  const defs = [...more.defs, ...draft.added];
  let invalid = false;
  const values: Record<string, string | null> = {};
  for (const def of defs) {
    let next: ParrotSongFieldStored | null | undefined;
    if (isParrotSongFieldTyped(def.kind)) {
      const text = draft.texts[def.id];
      if (text === undefined) continue;
      next = parrotSongMoreTypedValue(def, text, defs);
      if (next === null) {
        invalid = true;
        continue;
      }
    } else {
      if (!(def.id in draft.picks)) continue;
      next = draft.picks[def.id];
    }
    const encoded = encodeParrotSongFieldValue(def.kind, next ?? null);
    if (encoded !== encodeParrotSongFieldValue(def.kind, more.values[def.id] ?? null)) values[def.id] = encoded;
  }
  const edit: ParrotSongMoreEdit = {};
  if (draft.added.length > 0) edit.fields = draft.added;
  if (Object.keys(values).length > 0) edit.values = values;
  const bpm = parseParrotBpm(draft.bpmText);
  if (bpm === null) invalid = true;
  else if ((bpm ?? null) !== more.bpm) edit.bpm = bpm ?? null;
  return { edit: Object.keys(edit).length > 0 ? edit : null, invalid };
};

/** The draft with a just-added field; a typed one starts with an empty box. */
export const parrotSongMoreWithField = (draft: ParrotSongMoreDraft, def: ParrotSongFieldDef): ParrotSongMoreDraft => ({
  ...draft,
  added: [...draft.added, def],
  ...(isParrotSongFieldTyped(def.kind) ? { texts: { ...draft.texts, [def.id]: "" } } : {}),
});

/** The kinds "Add a field" offers as lines, in the rule's order; a free note is the smaller link under them. */
export const PARROT_OFFERED_FIELD_KINDS = ["number", "choice", "yesno", "date"] as const satisfies readonly ParrotUserFieldKind[];

/**
 * "Add a field" as the user filled it: the field already holding that name (ignoring case and accents), and the new
 * field without its id once it can be added (a name no other field has; a choice needs its list).
 */
export const parrotNewSongField = (
  defs: readonly ParrotSongFieldDef[],
  kind: ParrotUserFieldKind,
  name: string,
  choices: string
): { taken: ParrotSongFieldDef | undefined; field: Omit<ParrotSongFieldDef, "id"> | null } => {
  const clean = cleanParrotSongFieldName(name);
  const taken = findParrotSongFieldByName(defs, name);
  const list = kind === "choice" ? splitParrotChoices(choices) : [];
  if (!clean || taken || (kind === "choice" && list.length === 0)) return { taken, field: null };
  return { taken, field: { name: clean, kind, choices: list, position: nextParrotSongFieldPosition(defs) } };
};

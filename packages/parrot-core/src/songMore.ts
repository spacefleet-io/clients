/**
 * "More options" in a song's Edit details (PAR-FIELD-01, PAR-FIELD-02), the part every app's form shares: the words,
 * the draft the form keeps, what it saves, and the checks "Add a field" makes. The desktop and web dialog
 * (`@space/ui/parrot/song-fields`) and the phone's (`apps/parrot/mobile/src/state/manage.tsx`) only draw it.
 */
import { parseParrotSongFieldValue } from "./libraryView";
import { shellPluralForm, type ParrotShellKey } from "./shellStrings";
import {
  cleanParrotChoices,
  cleanParrotSongFieldName,
  encodeParrotSongFieldValue,
  findParrotSongFieldByName,
  nextParrotSongFieldPosition,
  parrotDayText,
  parseParrotBpm,
  remapParrotSongChoices,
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
  /** PAR-FIELD-01: renaming a field, its options, and deleting it. */
  fieldRename: string;
  fieldSave: string;
  fieldDelete: string;
  fieldDeleteTitle: (name: string) => string;
  /** The delete confirm's line: how many songs hold a value of the field. */
  fieldDeleteBody: (count: number) => string;
  fieldOptions: string;
  optionAdd: string;
  optionName: string;
  optionRename: string;
  optionRemove: string;
  optionTaken: (name: string) => string;
  /** Under "Your fields": a field's changes reach every song, on Save. */
  fieldsEveryNote: string;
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
export const parrotSongMoreLabels = (t: (key: ParrotShellKey, vars?: Record<string, string | number>) => string, language = "en"): ParrotSongMoreLabels => ({
  moreOptions: t("manage.moreOptions"),
  yourFields: t("manage.yourFields"),
  addField: t("manage.addField"),
  kinds: { number: t("manage.fieldNumber"), choice: t("manage.fieldChoice"), yesno: t("manage.fieldYesNo"), date: t("manage.fieldDate"), note: t("manage.fieldNote") },
  fieldName: t("manage.fieldName"),
  fieldChoices: t("manage.fieldChoices"),
  fieldNameTaken: (name) => t("manage.fieldNameTaken", { name }),
  fieldAdd: t("manage.fieldAdd"),
  fieldCancel: t("manage.fieldCancel"),
  fieldRename: t("manage.fieldRename"),
  fieldSave: t("manage.fieldSave"),
  fieldDelete: t("manage.fieldDelete"),
  fieldDeleteTitle: (name) => t("manage.fieldDeleteTitle", { name }),
  fieldDeleteBody: (count) => t(`manage.fieldDeleteBody.${shellPluralForm(language, count)}`, { count }),
  fieldOptions: t("manage.fieldOptions"),
  optionAdd: t("manage.optionAdd"),
  optionName: t("manage.optionName"),
  optionRename: t("manage.optionRename"),
  optionRemove: t("manage.optionRemove"),
  optionTaken: (name) => t("manage.optionTaken", { name }),
  fieldsEveryNote: t("manage.fieldsEveryNote"),
  yes: t("manage.fieldYes"),
  no: t("manage.fieldNo"),
  unset: t("manage.fieldUnset"),
  bpm: t("manage.bpm"),
  tapTempo: t("manage.tapTempo"),
  bpmInvalid: t("manage.bpmInvalid"),
  bpmSource: { user: t("manage.bpmYours"), tags: t("manage.bpmTags"), detected: t("manage.bpmDetected"), none: t("manage.bpmNone"), unmeasured: t("manage.bpmNotMeasured") },
});

/**
 * What the dialog opens "More options" with: the user's fields, this song's tempo and values, and how many songs of
 * the library hold a value of each field (the delete confirm says it).
 */
export type ParrotSongMore = {
  defs: readonly ParrotSongFieldDef[];
  values: Readonly<Record<string, ParrotSongFieldStored>>;
  counts: Readonly<Record<string, number>>;
  bpm: number | null;
  bpmSource: ParrotBpmSource | null;
  labels: ParrotSongMoreLabels;
};

/**
 * The section as the user left it: the BPM box, each number, date or note box's text (kept as typed so a half-typed
 * "7." stays), each yes/no or choice he set, and the fields he added. PAR-FIELD-01: the fields he renamed or whose
 * options he changed (as they now are), the ones he deleted, and per choice field where each original option went
 * (its new name, or null once removed); all reach every song on Save, and Cancel drops them.
 */
export type ParrotSongMoreDraft = {
  bpmText: string;
  texts: Record<string, string>;
  picks: Record<string, ParrotSongFieldStored | null>;
  added: ParrotSongFieldDef[];
  changed: Record<string, ParrotSongFieldDef>;
  deleted: string[];
  optionMap: Record<string, Record<string, string | null>>;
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
  changed: {},
  deleted: [],
  optionMap: {},
});

/** The fields the section shows, as renamed, without the deleted ones, the ones just added included, in the user's order. */
export const parrotSongMoreDefs = (more: ParrotSongMore, draft: ParrotSongMoreDraft): ParrotSongFieldDef[] =>
  [...more.defs.filter((def) => !draft.deleted.includes(def.id)).map((def) => draft.changed[def.id] ?? def), ...draft.added].sort((a, b) => a.position - b.position);

/** What the song holds for a field once its options follow their new names (the value Save starts from). */
const valueAfterOptions = (more: ParrotSongMore, draft: ParrotSongMoreDraft, fieldId: string): ParrotSongFieldStored | null => {
  const value = more.values[fieldId] ?? null;
  const map = draft.optionMap[fieldId];
  return map && Array.isArray(value) ? remapParrotSongChoices(value as readonly string[], map) : value;
};

/** A typed box's value: undefined when empty, null when it is not a value of the field. */
export const parrotSongMoreTypedValue = (def: ParrotSongFieldDef, text: string, defs: readonly ParrotSongFieldDef[]): ParrotSongFieldStored | null | undefined =>
  def.kind === "note" ? text.trim() || undefined : parseParrotSongFieldValue(`f:${def.id}`, text, defs);

/** A yes/no or choice field's value as the section shows it: what the user picked, else what the song has. */
export const parrotSongMorePicked = (more: ParrotSongMore, draft: ParrotSongMoreDraft, def: ParrotSongFieldDef): ParrotSongFieldStored | null =>
  def.id in draft.picks ? draft.picks[def.id] : valueAfterOptions(more, draft, def.id);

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
  const defs = parrotSongMoreDefs(more, draft);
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
    if (encoded !== encodeParrotSongFieldValue(def.kind, valueAfterOptions(more, draft, def.id))) values[def.id] = encoded;
  }
  const edit: ParrotSongMoreEdit = {};
  if (draft.added.length > 0) edit.fields = draft.added;
  const changed = more.defs.flatMap((def) => {
    const now = draft.changed[def.id];
    if (!now || draft.deleted.includes(def.id)) return [];
    return now.name !== def.name || now.choices.join("\n") !== def.choices.join("\n") ? [now] : [];
  });
  if (changed.length > 0) edit.changed = changed;
  const deleted = draft.deleted.filter((id) => more.defs.some((def) => def.id === id));
  if (deleted.length > 0) edit.deleted = deleted;
  const choices: Record<string, Record<string, string | null>> = {};
  for (const [fieldId, map] of Object.entries(draft.optionMap)) {
    if (draft.deleted.includes(fieldId)) continue;
    const moved = Object.fromEntries(Object.entries(map).filter(([from, to]) => from !== to));
    if (Object.keys(moved).length > 0) choices[fieldId] = moved;
  }
  if (Object.keys(choices).length > 0) edit.choices = choices;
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

/** A field change the user asked for: refused (`draft` null) when the name is empty or `taken` by another. */
export type ParrotSongMoreChange = { taken: string | undefined; draft: ParrotSongMoreDraft | null };

const isAdded = (draft: ParrotSongMoreDraft, id: string) => draft.added.some((def) => def.id === id);

/** The draft with field `id` as `def` now is: a just-added field is changed in place, an existing one is noted. */
const withDef = (draft: ParrotSongMoreDraft, def: ParrotSongFieldDef): ParrotSongMoreDraft =>
  isAdded(draft, def.id) ? { ...draft, added: draft.added.map((each) => (each.id === def.id ? def : each)) } : { ...draft, changed: { ...draft.changed, [def.id]: def } };

const currentDef = (more: ParrotSongMore, draft: ParrotSongMoreDraft, id: string) => parrotSongMoreDefs(more, draft).find((def) => def.id === id);

/** PAR-FIELD-01: field `id` renamed to `name`; refused when the name is empty or another field has it (ignoring case and accents). */
export const parrotSongMoreRenameField = (more: ParrotSongMore, draft: ParrotSongMoreDraft, id: string, name: string): ParrotSongMoreChange => {
  const def = currentDef(more, draft, id);
  const clean = cleanParrotSongFieldName(name);
  if (!def || !clean) return { taken: undefined, draft: null };
  const taken = findParrotSongFieldByName(
    parrotSongMoreDefs(more, draft).filter((other) => other.id !== id),
    clean
  );
  if (taken) return { taken: taken.name, draft: null };
  return { taken: undefined, draft: withDef(draft, { ...def, name: clean }) };
};

/** PAR-FIELD-01: field `id` deleted, with its values on every song once saved; a just-added one simply goes. */
export const parrotSongMoreDeleteField = (draft: ParrotSongMoreDraft, id: string): ParrotSongMoreDraft => {
  const { [id]: _text, ...texts } = draft.texts;
  const { [id]: _pick, ...picks } = draft.picks;
  if (isAdded(draft, id)) return { ...draft, texts, picks, added: draft.added.filter((def) => def.id !== id) };
  const { [id]: _changed, ...changed } = draft.changed;
  const { [id]: _map, ...optionMap } = draft.optionMap;
  return { ...draft, texts, picks, changed, optionMap, deleted: draft.deleted.includes(id) ? draft.deleted : [...draft.deleted, id] };
};

const cleanOption = (option: string) => cleanParrotChoices([option])[0];
const findOption = (choices: readonly string[], option: string) => choices.find((each) => each.localeCompare(option, undefined, { sensitivity: "base" }) === 0);

/** The original option of choice field `id` now shown as `option`, or undefined for one added this time. */
const originOf = (more: ParrotSongMore, draft: ParrotSongMoreDraft, id: string, option: string): string | undefined => {
  const map = draft.optionMap[id] ?? {};
  const moved = Object.entries(map).find(([, to]) => to === option);
  if (moved) return moved[0];
  const original = more.defs.find((def) => def.id === id);
  return original?.choices.includes(option) && !Object.hasOwn(map, option) ? option : undefined;
};

/** PAR-FIELD-01: a new option at the end of choice field `id`; refused when empty or already there. */
export const parrotSongMoreAddOption = (more: ParrotSongMore, draft: ParrotSongMoreDraft, id: string, option: string): ParrotSongMoreChange => {
  const def = currentDef(more, draft, id);
  const clean = cleanOption(option);
  if (!def || def.kind !== "choice" || !clean) return { taken: undefined, draft: null };
  const taken = findOption(def.choices, clean);
  if (taken) return { taken, draft: null };
  // An option removed earlier and added back keeps the songs that had it.
  const map = draft.optionMap[id];
  const back = map && Object.hasOwn(map, clean) && map[clean] === null;
  const next = withDef(draft, { ...def, choices: [...def.choices, clean] });
  if (!back) return { taken: undefined, draft: next };
  const { [clean]: _gone, ...rest } = map;
  return { taken: undefined, draft: { ...next, optionMap: { ...next.optionMap, [id]: rest } } };
};

/** PAR-FIELD-01: option `from` of choice field `id` renamed `to`; the songs holding it follow. Refused onto another option's name. */
export const parrotSongMoreRenameOption = (more: ParrotSongMore, draft: ParrotSongMoreDraft, id: string, from: string, to: string): ParrotSongMoreChange => {
  const def = currentDef(more, draft, id);
  const clean = cleanOption(to);
  if (!def || def.kind !== "choice" || !clean || !def.choices.includes(from)) return { taken: undefined, draft: null };
  const taken = findOption(
    def.choices.filter((each) => each !== from),
    clean
  );
  if (taken) return { taken, draft: null };
  const origin = originOf(more, draft, id, from);
  let next = withDef(draft, { ...def, choices: def.choices.map((each) => (each === from ? clean : each)) });
  if (origin !== undefined) next = { ...next, optionMap: { ...next.optionMap, [id]: { ...next.optionMap[id], [origin]: clean } } };
  const picked = draft.picks[id];
  if (Array.isArray(picked)) next = { ...next, picks: { ...next.picks, [id]: (picked as readonly string[]).map((each) => (each === from ? clean : each)) } };
  return { taken: undefined, draft: next };
};

/** PAR-FIELD-01: option `option` removed from choice field `id` and from every song holding it; a field keeps at least one. */
export const parrotSongMoreRemoveOption = (more: ParrotSongMore, draft: ParrotSongMoreDraft, id: string, option: string): ParrotSongMoreDraft | null => {
  const def = currentDef(more, draft, id);
  if (!def || def.kind !== "choice" || !def.choices.includes(option) || def.choices.length <= 1) return null;
  const origin = originOf(more, draft, id, option);
  let next = withDef(draft, { ...def, choices: def.choices.filter((each) => each !== option) });
  if (origin !== undefined) next = { ...next, optionMap: { ...next.optionMap, [id]: { ...next.optionMap[id], [origin]: null } } };
  const picked = draft.picks[id];
  if (Array.isArray(picked)) next = { ...next, picks: { ...next.picks, [id]: remapParrotSongChoices(picked as readonly string[], { [option]: null }) } };
  return next;
};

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

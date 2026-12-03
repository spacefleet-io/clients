// The user's own song fields (PAR-FIELD-01) and the BPM built into Parrot (PAR-FIELD-02), the logic every Parrot surface
// shares: reading them out of the decrypted library, the values as stored and as shown, the ops an edit makes, typed
// and tapped tempos. The Songs list shows, sorts and filters them through ./libraryView (PAR-LIB-08).
import {
  createParrotOp,
  PARROT_BPM_SOURCES,
  PARROT_USER_FIELD_KINDS,
  type ParrotBpmSource,
  type ParrotLibraryOp,
  type ParrotUserFieldKind,
} from "@space/parrot-library-db-definition";
import { MAIN_VIEWING_SCOPE, scopedParrotRows, type ViewingScope } from "./profileScope";

export { PARROT_BPM_SOURCES, PARROT_USER_FIELD_KINDS, type ParrotBpmSource, type ParrotUserFieldKind };

/** Longest field name kept; a longer one is cut. */
export const PARROT_SONG_FIELD_NAME_MAX = 40;
/** Longest choice kept in a choice field's list. */
export const PARROT_SONG_FIELD_CHOICE_MAX = 60;
/** Longest free note kept. */
export const PARROT_SONG_FIELD_NOTE_MAX = 2000;
/** The tempos a typed or tapped BPM may take. */
export const PARROT_BPM_MIN = 1;
export const PARROT_BPM_MAX = 999;

/** Whether the library holds the field tables (schema 13): a library no field or tempo op ever touched has none. */
export const SONG_FIELD_TABLES_SQL = `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'song_fields'`;
/** The user's fields, in the order he made them. */
export const SONG_FIELDS_SQL = `SELECT id, name, kind, choices, position FROM song_fields ORDER BY position, created_at, id`;
/** Every song's tempo that was set or measured. */
export const SONG_BPM_SQL = `SELECT id AS trackId, bpm, bpm_source AS bpmSource FROM tracks WHERE bpm_source IS NOT NULL`;
/** Every value of a field that still exists, for a song still in the library. */
export const SONG_FIELD_VALUES_SQL = `SELECT v.track_id AS trackId, v.field_id AS fieldId, v.value AS value FROM song_field_values v
JOIN tracks t ON t.id = v.track_id JOIN song_fields f ON f.id = v.field_id`;
/**
 * The library setting naming the tempo detector its measured tempos come from (PAR-FIELD-02). A library without it
 * was measured by the first detector (web-audio-beat-detector, which halved fast songs): version 1.
 */
export const PARROT_BPM_DETECTOR_KEY = "bpm_detector";
export const PARROT_BPM_DETECTOR_SQL = `SELECT value FROM settings WHERE key = 'bpm_detector'`;
/** The detector version the rows of `PARROT_BPM_DETECTOR_SQL` say; 1 when none is kept or it is not a whole number. */
export const parrotBpmDetectorOf = (rows: readonly { value: string | null }[]): number => {
  const value = Number(rows[0]?.value);
  return Number.isInteger(value) && value >= 1 ? value : 1;
};

export type ParrotSongFieldRow = { id: string; name: string; kind: string; choices: string | null; position: number };
export type ParrotSongBpmRow = { trackId: string; bpm: number | null; bpmSource: string | null };
export type ParrotSongFieldValueRow = { trackId: string; fieldId: string; value: string };

/** One of the user's fields; `choices` is a choice field's list (empty for the other kinds). */
export type ParrotSongFieldDef = { id: string; name: string; kind: ParrotUserFieldKind; choices: readonly string[]; position: number };

/**
 * A field's value as the app holds it: a number for a number field, the day (days since 1970-01-01) for a date, a
 * boolean for yes or no, the picks for a choice, the text for a note.
 */
export type ParrotSongFieldStored = number | boolean | string | readonly string[];

/** What a song carries beyond its tags: its tempo and where it came from, and its values by field id. */
export type ParrotSongExtras = { bpm: number | null; bpmSource: ParrotBpmSource | null; fields: Readonly<Record<string, ParrotSongFieldStored>> };

export type ParrotSongFieldLibrary = { defs: ParrotSongFieldDef[]; songs: Map<string, ParrotSongExtras> };

export const EMPTY_PARROT_SONG_FIELD_LIBRARY: ParrotSongFieldLibrary = { defs: [], songs: new Map() };

const isKind = (kind: string): kind is ParrotUserFieldKind => (PARROT_USER_FIELD_KINDS as readonly string[]).includes(kind);
const isBpmSource = (source: string | null): source is ParrotBpmSource => source !== null && (PARROT_BPM_SOURCES as readonly string[]).includes(source);

const parseChoices = (text: string | null): string[] => {
  if (!text) return [];
  try {
    const list: unknown = JSON.parse(text);
    return Array.isArray(list) ? list.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
};

const DAY_MS = 86_400_000;

/** "2026-03-12" as a day number (days since 1970-01-01); null when it is no real date. */
export const parrotDayOf = (text: string): number | null => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text.trim());
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const ms = Date.UTC(year, month - 1, day);
  const back = new Date(ms);
  return back.getUTCFullYear() === year && back.getUTCMonth() === month - 1 && back.getUTCDate() === day ? Math.round(ms / DAY_MS) : null;
};

/** A day number as "2026-03-12". */
export const parrotDayText = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10);

/** A value as the library stores it in `song_field_values.value`; null when there is nothing to keep. */
export const encodeParrotSongFieldValue = (kind: ParrotUserFieldKind, value: ParrotSongFieldStored | null | undefined): string | null => {
  if (value === null || value === undefined) return null;
  switch (kind) {
    case "number":
      return typeof value === "number" && Number.isFinite(value) ? String(value) : null;
    case "date":
      return typeof value === "number" && Number.isInteger(value) ? parrotDayText(value) : null;
    case "yesno":
      return typeof value === "boolean" ? (value ? "1" : "0") : null;
    case "choice": {
      const picks = Array.isArray(value) ? cleanParrotChoices(value as readonly string[]) : [];
      return picks.length ? JSON.stringify(picks) : null;
    }
    case "note": {
      const text = typeof value === "string" ? value.trim().slice(0, PARROT_SONG_FIELD_NOTE_MAX) : "";
      return text || null;
    }
  }
};

/** A stored value read back; null when it does not fit the field's kind (a field whose kind changed). */
export const decodeParrotSongFieldValue = (kind: ParrotUserFieldKind, text: string): ParrotSongFieldStored | null => {
  switch (kind) {
    case "number": {
      const number = text.trim() === "" ? Number.NaN : Number(text);
      return Number.isFinite(number) ? number : null;
    }
    case "date":
      return parrotDayOf(text);
    case "yesno":
      return text === "1" ? true : text === "0" ? false : null;
    case "choice": {
      const picks = parseChoices(text);
      return picks.length ? picks : null;
    }
    case "note":
      return text || null;
  }
};

/**
 * The fields, tempos and values out of the library's rows; a value that no longer fits its field is left out. The
 * fields and their values are `scope`'s profile's (PAR-FIELD-01), ids without its prefix; the tempos are every
 * profile's (PAR-FIELD-02).
 */
export const buildParrotSongFieldLibrary = (
  allFieldRows: readonly ParrotSongFieldRow[],
  bpmRows: readonly ParrotSongBpmRow[],
  allValueRows: readonly ParrotSongFieldValueRow[],
  scope: ViewingScope = MAIN_VIEWING_SCOPE
): ParrotSongFieldLibrary => {
  const fieldRows = scopedParrotRows(scope, allFieldRows, "id");
  const valueRows = scopedParrotRows(scope, allValueRows, "fieldId");
  const defs = fieldRows
    .filter((row) => isKind(row.kind))
    .map((row) => ({ id: row.id, name: row.name, kind: row.kind as ParrotUserFieldKind, choices: row.kind === "choice" ? parseChoices(row.choices) : [], position: row.position }));
  const kinds = new Map(defs.map((def) => [def.id, def.kind]));
  const songs = new Map<string, { bpm: number | null; bpmSource: ParrotBpmSource | null; fields: Record<string, ParrotSongFieldStored> }>();
  const song = (trackId: string) => {
    let extras = songs.get(trackId);
    if (!extras) songs.set(trackId, (extras = { bpm: null, bpmSource: null, fields: {} }));
    return extras;
  };
  for (const row of bpmRows) {
    if (!isBpmSource(row.bpmSource)) continue;
    const extras = song(row.trackId);
    extras.bpm = typeof row.bpm === "number" && Number.isFinite(row.bpm) && row.bpm > 0 ? row.bpm : null;
    extras.bpmSource = row.bpmSource;
  }
  for (const row of valueRows) {
    const kind = kinds.get(row.fieldId);
    const value = kind ? decodeParrotSongFieldValue(kind, row.value) : null;
    if (value !== null) song(row.trackId).fields[row.fieldId] = value;
  }
  return { defs, songs };
};

/** The library's fields of `scope`'s profile and every song's tempo and values, read through any SQLite client's `all`; none below schema 13. */
export const readParrotSongFieldLibrary = (all: <T>(sql: string) => T[], scope: ViewingScope = MAIN_VIEWING_SCOPE): ParrotSongFieldLibrary => {
  if (all<{ name: string }>(SONG_FIELD_TABLES_SQL).length === 0) return { defs: [], songs: new Map() };
  return buildParrotSongFieldLibrary(all<ParrotSongFieldRow>(SONG_FIELDS_SQL), all<ParrotSongBpmRow>(SONG_BPM_SQL), all<ParrotSongFieldValueRow>(SONG_FIELD_VALUES_SQL), scope);
};

/** The same through an async client (the phone's). */
export const queryParrotSongFieldLibrary = async (all: <T>(sql: string) => Promise<T[]>, scope: ViewingScope = MAIN_VIEWING_SCOPE): Promise<ParrotSongFieldLibrary> => {
  if ((await all<{ name: string }>(SONG_FIELD_TABLES_SQL)).length === 0) return { defs: [], songs: new Map() };
  const [fields, bpm, values] = await Promise.all([all<ParrotSongFieldRow>(SONG_FIELDS_SQL), all<ParrotSongBpmRow>(SONG_BPM_SQL), all<ParrotSongFieldValueRow>(SONG_FIELD_VALUES_SQL)]);
  return buildParrotSongFieldLibrary(fields, bpm, values, scope);
};

const NO_EXTRAS: ParrotSongExtras = { bpm: null, bpmSource: null, fields: {} };

/** A song's tempo and values; a song nothing was ever set or measured for has none. */
export const parrotSongExtras = (library: ParrotSongFieldLibrary, trackId: string): ParrotSongExtras => library.songs.get(trackId) ?? NO_EXTRAS;

/** The songs with their tempo and values, for the Songs list's columns, sorts and filters (PAR-LIB-08). */
export const withParrotSongFields = <Song extends { id: string }>(songs: readonly Song[], library: ParrotSongFieldLibrary): (Song & ParrotSongExtras)[] =>
  songs.map((song) => ({ ...song, ...parrotSongExtras(library, song.id) }));

/** A field name as stored: spaces trimmed and collapsed, at most PARROT_SONG_FIELD_NAME_MAX characters. */
export const cleanParrotSongFieldName = (name: string) => name.replace(/\s+/g, " ").trim().slice(0, PARROT_SONG_FIELD_NAME_MAX).trim();

/** The field already called `name`, ignoring case and accents. */
export const findParrotSongFieldByName = <Def extends { name: string }>(defs: readonly Def[], name: string): Def | undefined => {
  const clean = cleanParrotSongFieldName(name);
  return clean ? defs.find((def) => def.name.localeCompare(clean, undefined, { sensitivity: "base" }) === 0) : undefined;
};

/** A choice list as kept: each trimmed, empty ones dropped, one of each (ignoring case and accents), in the user's order. */
export const cleanParrotChoices = (choices: readonly string[]): string[] => {
  const kept: string[] = [];
  for (const raw of choices) {
    const choice = raw.replace(/\s+/g, " ").trim().slice(0, PARROT_SONG_FIELD_CHOICE_MAX).trim();
    if (choice && !kept.some((k) => k.localeCompare(choice, undefined, { sensitivity: "base" }) === 0)) kept.push(choice);
  }
  return kept;
};

/** A choice list typed as one line, "Lindy hop, Balboa". */
export const splitParrotChoices = (text: string): string[] => cleanParrotChoices(text.split(/[,;\n]/));

/**
 * A typed tempo: undefined when nothing is typed, null when it is no tempo, else the number ("124", "124.5" and
 * "124,5" read the same).
 */
export const parseParrotBpm = (text: string): number | null | undefined => {
  const typed = text.trim().replace(",", ".");
  if (!typed) return undefined;
  if (!/^\d+(\.\d+)?$/.test(typed)) return null;
  const bpm = Number(typed);
  return bpm >= PARROT_BPM_MIN && bpm <= PARROT_BPM_MAX ? Math.round(bpm * 10) / 10 : null;
};

/** A tempo as the Songs list shows it: whole beats, "—" for a song with none. */
export const formatParrotBpm = (bpm: number | null | undefined): string => (bpm === null || bpm === undefined ? "—" : String(Math.round(bpm)));

/** A pause between two taps longer than this starts a new count. */
export const PARROT_TAP_RESET_MS = 2000;
/** Taps averaged: the last eight intervals. */
const TAP_WINDOW = 8;

/**
 * Tap tempo: the taps (milliseconds, oldest first) that still count, and the tempo they give once three of them
 * have come (whole beats). A pause over PARROT_TAP_RESET_MS starts again from the tap after it.
 */
export const parrotTapTempo = (taps: readonly number[]): { taps: number[]; bpm: number | null } => {
  let start = 0;
  for (let i = 1; i < taps.length; i++) if (taps[i] - taps[i - 1] > PARROT_TAP_RESET_MS || taps[i] <= taps[i - 1]) start = i;
  const kept = taps.slice(start).slice(-(TAP_WINDOW + 1));
  if (kept.length < 3) return { taps: kept, bpm: null };
  const average = (kept[kept.length - 1] - kept[0]) / (kept.length - 1);
  const bpm = Math.round(60_000 / average);
  return { taps: kept, bpm: bpm >= PARROT_BPM_MIN && bpm <= PARROT_BPM_MAX ? bpm : null };
};

/**
 * What "More options" changed on a song (PAR-FIELD-01, PAR-FIELD-02): fields the user made, fields he already had that
 * he renamed or whose options he added, renamed or removed (as they are now), fields he deleted (with their values on
 * every song), a choice field's options renamed (the new name) or removed (null) by option as it was, the values he
 * set (as `encodeParrotSongFieldValue` writes them, null to empty one), and a tempo he typed or tapped (null empties
 * it; absent leaves it as it is).
 */
export type ParrotSongMoreEdit = {
  fields?: ParrotSongFieldDef[];
  changed?: ParrotSongFieldDef[];
  deleted?: string[];
  choices?: Record<string, Record<string, string | null>>;
  values?: Record<string, string | null>;
  bpm?: number | null;
};

const isDef = (value: unknown): value is ParrotSongFieldDef => {
  if (typeof value !== "object" || value === null) return false;
  const def = value as Record<string, unknown>;
  return (
    typeof def.id === "string" &&
    def.id.length > 0 &&
    typeof def.name === "string" &&
    cleanParrotSongFieldName(def.name).length > 0 &&
    typeof def.kind === "string" &&
    isKind(def.kind) &&
    Array.isArray(def.choices) &&
    def.choices.every((c) => typeof c === "string") &&
    typeof def.position === "number"
  );
};

/** Whether `value` is a ParrotSongMoreEdit, as it arrives over IPC. */
export const isParrotSongMoreEdit = (value: unknown): value is ParrotSongMoreEdit => {
  if (typeof value !== "object" || value === null) return false;
  const { fields, changed, deleted, choices, values, bpm } = value as Record<string, unknown>;
  if (fields !== undefined && !(Array.isArray(fields) && fields.every(isDef))) return false;
  if (changed !== undefined && !(Array.isArray(changed) && changed.every(isDef))) return false;
  if (deleted !== undefined && !(Array.isArray(deleted) && deleted.every((id) => typeof id === "string" && id.length > 0))) return false;
  if (
    choices !== undefined &&
    (typeof choices !== "object" ||
      choices === null ||
      !Object.values(choices).every((map) => typeof map === "object" && map !== null && Object.values(map).every((to) => to === null || typeof to === "string")))
  )
    return false;
  if (values !== undefined && (typeof values !== "object" || values === null || !Object.values(values).every((v) => v === null || typeof v === "string"))) return false;
  return bpm === undefined || bpm === null || (typeof bpm === "number" && bpm >= PARROT_BPM_MIN && bpm <= PARROT_BPM_MAX);
};

/**
 * The op that writes a field as it is now. `song_field.upsert` keeps a field's creation time when it exists already, so
 * a rename or a new option keeps the field and every value it holds.
 */
export const parrotSongFieldUpsertOp = (def: ParrotSongFieldDef, ctx: { now: number }, meta: { id: string; createdAt: string }): ParrotLibraryOp =>
  createParrotOp(
    "song_field.upsert",
    {
      id: def.id,
      name: cleanParrotSongFieldName(def.name),
      kind: def.kind,
      choices: def.kind === "choice" ? cleanParrotChoices(def.choices) : null,
      position: def.position,
      createdAt: ctx.now,
      updatedAt: ctx.now,
    },
    meta
  );

/**
 * The ops that save a song's "More options" on this song alone: the fields made first, so its values land on a field
 * that exists. Changes to fields the user already had reach every song and are planned by `planParrotSongFieldChanges`.
 */
export const parrotSongMoreOps = (trackId: string, more: ParrotSongMoreEdit, ctx: { now: number; newId: () => string }): ParrotLibraryOp[] => {
  const meta = () => ({ id: ctx.newId(), createdAt: new Date(ctx.now).toISOString() });
  const ops: ParrotLibraryOp[] = [];
  for (const def of more.fields ?? []) ops.push(parrotSongFieldUpsertOp(def, ctx, meta()));
  const deleted = new Set(more.deleted ?? []);
  for (const [fieldId, value] of Object.entries(more.values ?? {})) if (!deleted.has(fieldId)) ops.push(createParrotOp("song_field_value.set", { trackId, fieldId, value }, meta()));
  if (more.bpm !== undefined) ops.push(createParrotOp("track_bpm.set", { trackId, bpm: more.bpm, source: "user" }, meta()));
  return ops;
};

/** A choice value's picks once its options are renamed (`map` gives the new name) or removed (null); none left is null. */
export const remapParrotSongChoices = (picks: readonly string[], map: Readonly<Record<string, string | null>>): string[] | null => {
  const next = [...new Set(picks.flatMap((pick) => (Object.hasOwn(map, pick) ? (map[pick] === null ? [] : [map[pick] as string]) : [pick])))];
  return next.length > 0 ? next : null;
};

/** How many songs hold a value of each field, for the confirm before a field is deleted. */
export const parrotSongFieldValueCounts = (songs: Iterable<{ fields: Readonly<Record<string, unknown>> }>): Record<string, number> => {
  const counts: Record<string, number> = {};
  for (const song of songs) for (const fieldId of Object.keys(song.fields)) counts[fieldId] = (counts[fieldId] ?? 0) + 1;
  return counts;
};

/** The position a new field takes: after every field there is. */
export const nextParrotSongFieldPosition = (defs: readonly Pick<ParrotSongFieldDef, "position">[]) => defs.reduce((max, def) => Math.max(max, def.position + 1), 0);

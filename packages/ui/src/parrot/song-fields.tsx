/**
 * "More options" in a song's Edit details (PAR-FIELD-01, PAR-FIELD-02): the song's BPM, typed or tapped, and the
 * user's own fields with this song's values, plus "Add a field" offering plain examples of what a field can hold. The
 * dialog keeps the draft (`ParrotSongMoreDraft`) and saves what changed (`parrotSongMoreEditOf`) with the rest.
 */
import { useRef, useState, type KeyboardEvent } from "react";
import { ChevronDown, Plus } from "lucide-react";
import {
  cleanParrotSongFieldName,
  encodeParrotSongFieldValue,
  findParrotSongFieldByName,
  nextParrotSongFieldPosition,
  parrotDayText,
  parrotTapTempo,
  parseParrotBpm,
  parseParrotSongFieldValue,
  splitParrotChoices,
  type ParrotBpmSource,
  type ParrotSongFieldDef,
  type ParrotSongFieldStored,
  type ParrotSongMoreEdit,
  type ParrotUserFieldKind,
} from "@space/parrot-core";
import type { ParrotShellKey } from "@space/parrot-core/shell-strings";
import { Button } from "../button";
import { Input } from "../input";
import { cn } from "../utils";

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

const isTyped = (kind: ParrotUserFieldKind) => kind === "number" || kind === "date" || kind === "note";
const textOf = (def: ParrotSongFieldDef, value: ParrotSongFieldStored | undefined) =>
  value === undefined ? "" : def.kind === "date" && typeof value === "number" ? parrotDayText(value) : String(value);

export const parrotSongMoreDraft = (more: ParrotSongMore): ParrotSongMoreDraft => ({
  bpmText: more.bpm === null ? "" : String(more.bpm),
  texts: Object.fromEntries(more.defs.filter((def) => isTyped(def.kind)).map((def) => [def.id, textOf(def, more.values[def.id])])),
  picks: {},
  added: [],
});

/** A typed box's value: undefined when empty, null when it is not a value of the field. */
const typedValue = (def: ParrotSongFieldDef, text: string, defs: readonly ParrotSongFieldDef[]): ParrotSongFieldStored | null | undefined =>
  def.kind === "note" ? text.trim() || undefined : parseParrotSongFieldValue(`f:${def.id}`, text, defs);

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
    if (isTyped(def.kind)) {
      const text = draft.texts[def.id];
      if (text === undefined) continue;
      next = typedValue(def, text, defs);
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

/** The kinds "Add a field" offers as lines, in the rule's order; a free note is the smaller link under them. */
const OFFERED_KINDS = ["number", "choice", "yesno", "date"] as const satisfies readonly ParrotUserFieldKind[];

const pillClass = (on: boolean) =>
  cn("rounded-full border px-3 py-1 text-sm transition-colors", on ? "border-primary bg-primary/15 text-foreground" : "border-border text-muted-foreground hover:bg-secondary/60");

/** "Add a field": the kinds as examples, then the new field's name (and, for a choice, its list). */
function AddField({ defs, labels, onAdd }: { defs: readonly ParrotSongFieldDef[]; labels: ParrotSongMoreLabels; onAdd: (def: ParrotSongFieldDef) => void }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<ParrotUserFieldKind | null>(null);
  const [name, setName] = useState("");
  const [choices, setChoices] = useState("");
  const clean = cleanParrotSongFieldName(name);
  const taken = findParrotSongFieldByName(defs, name);
  const ready = clean.length > 0 && !taken && (kind !== "choice" || splitParrotChoices(choices).length > 0);
  const close = () => {
    setOpen(false);
    setKind(null);
    setName("");
    setChoices("");
  };
  const add = () => {
    if (!kind || !ready) return;
    const def: ParrotSongFieldDef = { id: crypto.randomUUID(), name: clean, kind, choices: kind === "choice" ? splitParrotChoices(choices) : [], position: nextParrotSongFieldPosition(defs) };
    console.info("[parrot-fields] field added", JSON.stringify(def));
    onAdd(def);
    close();
  };
  // Enter adds the field rather than saving the whole dialog.
  const onEnter = (event: KeyboardEvent) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    add();
  };

  if (!open)
    return (
      <Button type="button" variant="ghost" size="sm" className="justify-start px-0" onClick={() => setOpen(true)} data-testid="manage-own-add-open">
        <Plus className="size-4" /> {labels.addField}
      </Button>
    );
  if (!kind)
    return (
      <div className="grid gap-1" data-testid="manage-own-kinds">
        {OFFERED_KINDS.map((each) => (
          <button key={each} type="button" className="rounded-md px-2 py-2 text-left text-sm hover:bg-secondary/60" onClick={() => setKind(each)} data-testid={`manage-own-kind-${each}`}>
            {labels.kinds[each]}
          </button>
        ))}
        <div className="flex items-center justify-between gap-3 px-2">
          <button type="button" className="text-xs text-muted-foreground underline-offset-2 hover:underline" onClick={() => setKind("note")} data-testid="manage-own-kind-note">
            {labels.kinds.note}
          </button>
          <Button type="button" variant="ghost" size="sm" onClick={close} data-testid="manage-own-cancel">
            {labels.fieldCancel}
          </Button>
        </div>
      </div>
    );
  return (
    <div className="grid gap-2 rounded-lg border border-border p-3" data-testid="manage-own-new" data-kind={kind}>
      <span className="text-xs text-muted-foreground">{labels.kinds[kind]}</span>
      <label className="grid gap-1 text-sm">
        <span className="text-muted-foreground">{labels.fieldName}</span>
        <Input autoFocus value={name} maxLength={60} onChange={(event) => setName(event.target.value)} onKeyDown={onEnter} aria-invalid={taken ? true : undefined} data-testid="manage-own-name" />
      </label>
      {taken ? (
        <span className="text-xs text-destructive" role="alert" data-testid="manage-own-taken">
          {labels.fieldNameTaken(taken.name)}
        </span>
      ) : null}
      {kind === "choice" ? (
        <label className="grid gap-1 text-sm">
          <span className="text-muted-foreground">{labels.fieldChoices}</span>
          <Input value={choices} onChange={(event) => setChoices(event.target.value)} onKeyDown={onEnter} data-testid="manage-own-choices" />
        </label>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={close} data-testid="manage-own-cancel">
          {labels.fieldCancel}
        </Button>
        <Button type="button" size="sm" disabled={!ready} onClick={add} data-testid="manage-own-save">
          {labels.fieldAdd}
        </Button>
      </div>
    </div>
  );
}

/** One field's editor: a box for a number, a date or a note, pills for yes/no and for a choice's list. */
function FieldEditor({ def, defs, more, draft, onDraft }: { def: ParrotSongFieldDef; defs: readonly ParrotSongFieldDef[]; more: ParrotSongMore; draft: ParrotSongMoreDraft; onDraft: (next: ParrotSongMoreDraft) => void }) {
  const { labels } = more;
  const testId = `manage-own-${def.id}`;
  if (isTyped(def.kind)) {
    const text = draft.texts[def.id] ?? "";
    const setText = (value: string) => onDraft({ ...draft, texts: { ...draft.texts, [def.id]: value } });
    if (def.kind === "note")
      return (
        <textarea
          className="min-h-16 w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={def.name}
          maxLength={2000}
          value={text}
          onChange={(event) => setText(event.target.value)}
          data-testid={testId}
        />
      );
    return (
      <Input
        className={cn("h-9 tabular-nums", def.kind === "date" ? "w-44" : "w-28")}
        type={def.kind === "date" ? "date" : "text"}
        inputMode={def.kind === "number" ? "decimal" : undefined}
        aria-label={def.name}
        aria-invalid={typedValue(def, text, defs) === null || undefined}
        value={text}
        onChange={(event) => setText(event.target.value)}
        data-testid={testId}
      />
    );
  }
  const now = def.id in draft.picks ? draft.picks[def.id] : (more.values[def.id] ?? null);
  const setPick = (value: ParrotSongFieldStored | null) => onDraft({ ...draft, picks: { ...draft.picks, [def.id]: value } });
  if (def.kind === "yesno") {
    const options: Array<[string, boolean | null, string]> = [
      ["yes", true, labels.yes],
      ["no", false, labels.no],
      ["unset", null, labels.unset],
    ];
    return (
      <div className="flex flex-wrap gap-2" role="group" aria-label={def.name} data-testid={testId}>
        {options.map(([id, value, label]) => (
          <button key={id} type="button" className={pillClass(now === value)} aria-pressed={now === value} onClick={() => setPick(value)} data-testid={`${testId}-${id}`}>
            {label}
          </button>
        ))}
      </div>
    );
  }
  const picked = Array.isArray(now) ? (now as readonly string[]) : [];
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label={def.name} data-testid={testId}>
      {def.choices.map((choice) => {
        const on = picked.includes(choice);
        return (
          <button
            key={choice}
            type="button"
            className={pillClass(on)}
            aria-pressed={on}
            onClick={() => {
              const next = on ? picked.filter((each) => each !== choice) : [...picked, choice];
              setPick(next.length > 0 ? next : null);
            }}
            data-testid={`${testId}-pick-${choice}`}
          >
            {choice}
          </button>
        );
      })}
    </div>
  );
}

/** The collapsed "More options" part of a song's Edit details. */
export function ParrotSongMoreOptions({ more, draft, onDraft }: { more: ParrotSongMore; draft: ParrotSongMoreDraft; onDraft: (next: ParrotSongMoreDraft) => void }) {
  const { labels } = more;
  const [open, setOpen] = useState(false);
  const taps = useRef<number[]>([]);
  const defs = [...more.defs, ...draft.added].sort((a, b) => a.position - b.position);
  const bpm = parseParrotBpm(draft.bpmText);
  const bpmChanged = (bpm ?? null) !== more.bpm;
  const source = bpmChanged ? labels.bpmSource.user : labels.bpmSource[more.bpmSource ?? "unmeasured"];
  const tap = () => {
    const next = parrotTapTempo([...taps.current, performance.now()]);
    taps.current = next.taps;
    console.info("[parrot-fields] tap", JSON.stringify({ taps: next.taps.length, bpm: next.bpm }));
    if (next.bpm !== null) onDraft({ ...draft, bpmText: String(next.bpm) });
  };

  return (
    <section className="grid gap-3" data-testid="manage-more">
      <button
        type="button"
        className="flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        data-testid="manage-more-toggle"
      >
        <ChevronDown className={cn("size-4 transition-transform", !open && "-rotate-90")} aria-hidden />
        {labels.moreOptions}
      </button>
      {open ? (
        <div className="grid gap-4" data-testid="manage-more-body">
          <div className="grid gap-1 text-sm">
            <label htmlFor="manage-bpm" className="text-muted-foreground">
              {labels.bpm}
            </label>
            <div className="flex items-center gap-2">
              <Input
                id="manage-bpm"
                className="h-9 w-24 tabular-nums"
                inputMode="decimal"
                placeholder="—"
                value={draft.bpmText}
                aria-invalid={bpm === null || undefined}
                onChange={(event) => onDraft({ ...draft, bpmText: event.target.value })}
                data-testid="manage-bpm"
              />
              <Button type="button" variant="outline" size="sm" onClick={tap} data-testid="manage-tap-tempo">
                {labels.tapTempo}
              </Button>
            </div>
            <span className={cn("text-xs", bpm === null ? "text-destructive" : "text-muted-foreground")} data-testid="manage-bpm-source">
              {bpm === null ? labels.bpmInvalid : source}
            </span>
          </div>
          <div className="grid gap-3">
            <span className="text-sm font-medium">{labels.yourFields}</span>
            {defs.map((def) => (
              <div key={def.id} className="grid gap-1 text-sm">
                <span className="text-muted-foreground">{def.name}</span>
                <FieldEditor def={def} defs={defs} more={more} draft={draft} onDraft={onDraft} />
              </div>
            ))}
            <AddField
              defs={defs}
              labels={labels}
              onAdd={(def) => onDraft({ ...draft, added: [...draft.added, def], ...(isTyped(def.kind) ? { texts: { ...draft.texts, [def.id]: "" } } : {}) })}
            />
          </div>
        </div>
      ) : null}
    </section>
  );
}

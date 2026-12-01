/**
 * "More options" in a song's Edit details (PAR-FIELD-01, PAR-FIELD-02), drawn for the desktop and the web: the song's
 * BPM, typed or tapped, and the user's own fields with this song's values, plus "Add a field" offering plain examples
 * of what a field can hold. The draft, what it saves and the checks are shared with the phone (`@space/parrot-core`).
 */
import { useRef, useState, type KeyboardEvent } from "react";
import { ChevronDown, Plus } from "lucide-react";
import {
  isParrotSongFieldTyped,
  PARROT_OFFERED_FIELD_KINDS,
  parrotNewSongField,
  parrotSongMoreBpm,
  parrotSongMoreDefs,
  parrotSongMorePicked,
  parrotSongMoreTypedValue,
  parrotSongMoreWithField,
  parrotTapTempo,
  toggleParrotSongChoice,
  type ParrotSongFieldDef,
  type ParrotSongFieldStored,
  type ParrotSongMore,
  type ParrotSongMoreDraft,
  type ParrotSongMoreLabels,
  type ParrotUserFieldKind,
} from "@space/parrot-core";
import { Button } from "../button";
import { Input } from "../input";
import { cn } from "../utils";

const pillClass = (on: boolean) =>
  cn("rounded-full border px-3 py-1 text-sm transition-colors", on ? "border-primary bg-primary/15 text-foreground" : "border-border text-muted-foreground hover:bg-secondary/60");

/** "Add a field": the kinds as examples, then the new field's name (and, for a choice, its list). */
function AddField({ defs, labels, onAdd }: { defs: readonly ParrotSongFieldDef[]; labels: ParrotSongMoreLabels; onAdd: (def: ParrotSongFieldDef) => void }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<ParrotUserFieldKind | null>(null);
  const [name, setName] = useState("");
  const [choices, setChoices] = useState("");
  const { taken, field } = kind ? parrotNewSongField(defs, kind, name, choices) : { taken: undefined, field: null };
  const ready = field !== null;
  const close = () => {
    setOpen(false);
    setKind(null);
    setName("");
    setChoices("");
  };
  const add = () => {
    if (!field) return;
    const def: ParrotSongFieldDef = { id: crypto.randomUUID(), ...field };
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
        {PARROT_OFFERED_FIELD_KINDS.map((each) => (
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
  if (isParrotSongFieldTyped(def.kind)) {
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
        aria-invalid={parrotSongMoreTypedValue(def, text, defs) === null || undefined}
        value={text}
        onChange={(event) => setText(event.target.value)}
        data-testid={testId}
      />
    );
  }
  const now = parrotSongMorePicked(more, draft, def);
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
            onClick={() => setPick(toggleParrotSongChoice(now, choice))}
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
  const defs = parrotSongMoreDefs(more, draft);
  const bpm = parrotSongMoreBpm(more, draft);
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
                aria-invalid={bpm.invalid || undefined}
                onChange={(event) => onDraft({ ...draft, bpmText: event.target.value })}
                data-testid="manage-bpm"
              />
              <Button type="button" variant="outline" size="sm" onClick={tap} data-testid="manage-tap-tempo">
                {labels.tapTempo}
              </Button>
            </div>
            <span className={cn("text-xs", bpm.invalid ? "text-destructive" : "text-muted-foreground")} data-testid="manage-bpm-source">
              {bpm.note}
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
              onAdd={(def) => onDraft(parrotSongMoreWithField(draft, def))}
            />
          </div>
        </div>
      ) : null}
    </section>
  );
}

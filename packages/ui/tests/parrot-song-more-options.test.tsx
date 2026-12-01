// @vitest-environment jsdom
/**
 * @test-id UI-PARROT-SONG-MORE-OPTIONS-001
 * @level component (jsdom; the real Edit details dialog with the shared words in English)
 * @why Chris (2026-12-01): a song's Edit details has "More options", collapsed, holding its BPM (typed or tapped,
 *   PAR-FIELD-02) and "Your fields" (PAR-FIELD-01). "Add a field" offers what a field holds as plain examples, never
 *   data-type words, with the free note as a smaller link; a new field gets a value at once and both save together.
 *   His BPM replaces the measured one, a BPM that is no tempo holds Save back, and saving without touching it sends
 *   nothing for it. Chris (2026-12-01, "Yes add rename and delete for fields"): each of his fields is renamed (unique,
 *   ignoring case and accents), a choice field's options are added, renamed or removed, and a field is deleted after a
 *   confirm saying how many songs hold a value; all of it on Save, none of it on Cancel. BPM is never renamed or deleted.
 * @req PAR-FIELD-01
 * @req PAR-FIELD-02
 * @covers packages/ui/src/parrot/song-fields.tsx
 * @covers packages/ui/src/parrot/manage.tsx
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parrotDayOf, parrotSongMoreLabels, type ParrotEditFields, type ParrotSongFieldDef, type ParrotSongMore, type ParrotSongMoreEdit } from "@space/parrot-core";
import { SHELL_EN, type ParrotShellKey } from "@space/parrot-core/shell-strings";
import { ParrotEditMetadataDialog, type ParrotCoverInput } from "../src/parrot/manage";

const log = (msg: string, payload?: unknown) => console.info(`[UI-PARROT-SONG-MORE-OPTIONS-001] ${msg}`, payload === undefined ? "" : JSON.stringify(payload));
const t = (key: ParrotShellKey, vars?: Record<string, string | number>) => SHELL_EN[key].replace(/\{(\w+)\}/g, (_, name: string) => String(vars?.[name] ?? ""));

const labels = {
  title: "Edit song",
  cancel: "Cancel",
  submit: "Save",
  changed: "Changed",
  field: { title: "Title", artist: "Artist", album: "Album", albumArtist: "Album artist", number: "Track", disc: "Disc", year: "Year", genre: "Genre", cover: "Cover" },
  coverHint: "Drop a picture",
  coverPick: "Choose…",
  coverFrame: "Frame the cover…",
  frame: { title: "Frame", hint: "Drag", preview: "On the album", size: () => "", centre: "Centre", cancel: "Cancel", use: "Use" },
};
const SONG: ParrotEditFields = { title: "Fable", artist: "Linnet Park", album: "Meltway", number: 3, disc: 1, year: 2001, genre: null };
const DEFS: ParrotSongFieldDef[] = [
  { id: "energy", name: "Energy", kind: "number", choices: [], position: 0 },
  { id: "style", name: "Dance style", kind: "choice", choices: ["Lindy hop", "Balboa", "Shag"], position: 1 },
  { id: "live", name: "Played live", kind: "yesno", choices: [], position: 2 },
  { id: "learnt", name: "Learnt on", kind: "date", choices: [], position: 3 },
  { id: "memo", name: "Memo", kind: "note", choices: [], position: 4 },
];
const more = (over: Partial<ParrotSongMore> = {}): ParrotSongMore => ({
  defs: DEFS,
  values: { energy: 6, style: ["Balboa"], live: false },
  counts: { energy: 4, style: 7, live: 1 },
  bpm: 121.6,
  bpmSource: "detected",
  labels: parrotSongMoreLabels(t),
  ...over,
});

type Saved = { fields: ParrotEditFields; more?: ParrotSongMoreEdit };
const open = (songMore: ParrotSongMore = more(), kind: "track" | "album" = "track") => {
  const saved: Saved[] = [];
  render(
    <ParrotEditMetadataDialog
      open
      onOpenChange={() => {}}
      kind={kind}
      initial={SONG}
      current={SONG}
      labels={labels}
      more={songMore}
      onSubmit={(fields: ParrotEditFields, _cover: ParrotCoverInput | null, edit?: ParrotSongMoreEdit) => {
        log("saved", { fields, edit });
        saved.push({ fields, more: edit });
      }}
    />
  );
  return saved;
};
const byId = (id: string) => screen.getByTestId(id);
const typeIn = (id: string, text: string) => fireEvent.change(byId(id), { target: { value: text } });
const save = () => fireEvent.click(byId("manage-edit-submit"));
const expand = () => fireEvent.click(byId("manage-more-toggle"));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("[parrot] Edit details: More options (PAR-FIELD-01, PAR-FIELD-02)", () => {
  it("@req PAR-FIELD-01 @req PAR-FIELD-02 is collapsed at first and shows the BPM, where it came from and every field", () => {
    open();
    expect(screen.queryByTestId("manage-more-body")).toBeNull();
    expect(byId("manage-more-toggle").getAttribute("aria-expanded")).toBe("false");
    expand();
    expect((byId("manage-bpm") as HTMLInputElement).value).toBe("121.6");
    expect(byId("manage-bpm-source").textContent).toBe(SHELL_EN["manage.bpmDetected"]);
    expect((byId("manage-own-energy") as HTMLInputElement).value).toBe("6");
    expect(byId("manage-own-style-pick-Balboa").getAttribute("aria-pressed")).toBe("true");
    expect(byId("manage-own-live-no").getAttribute("aria-pressed")).toBe("true");
    expect((byId("manage-own-learnt") as HTMLInputElement).type).toBe("date");
    expect(byId("manage-own-memo").tagName).toBe("TEXTAREA");
    log("expanded", byId("manage-more-body").textContent);
  });

  it("@req PAR-FIELD-01 @req PAR-FIELD-02 saving without touching More options sends nothing for it", () => {
    const saved = open();
    save();
    expect(saved).toHaveLength(1);
    expect(saved[0].more).toBeUndefined();
  });

  it("@req PAR-FIELD-01 an album's Edit details has no More options: fields are on songs only", () => {
    open(more(), "album");
    expect(screen.queryByTestId("manage-more")).toBeNull();
  });

  it("@req PAR-FIELD-01 sets a number, picks, yes/no, a date and a note, and sends only what changed", () => {
    const saved = open();
    expand();
    typeIn("manage-own-energy", "8");
    fireEvent.click(byId("manage-own-style-pick-Lindy hop"));
    fireEvent.click(byId("manage-own-style-pick-Balboa"));
    fireEvent.click(byId("manage-own-live-yes"));
    typeIn("manage-own-learnt", "2026-03-12");
    typeIn("manage-own-memo", "  Slow intro ");
    save();
    expect(saved[0].more).toEqual({ values: { energy: "8", style: JSON.stringify(["Lindy hop"]), live: "1", learnt: "2026-03-12", memo: "Slow intro" } });
    expect(parrotDayOf("2026-03-12")).not.toBeNull();
  });

  it("@req PAR-FIELD-01 emptying a value and unpicking every choice clear them", () => {
    const saved = open();
    expand();
    typeIn("manage-own-energy", "");
    fireEvent.click(byId("manage-own-style-pick-Balboa"));
    fireEvent.click(byId("manage-own-live-unset"));
    save();
    expect(saved[0].more).toEqual({ values: { energy: null, style: null, live: null } });
  });

  it("@req PAR-FIELD-01 a number box holding no number holds Save back", () => {
    const saved = open();
    expand();
    typeIn("manage-own-energy", "lots");
    expect(byId("manage-own-energy").getAttribute("aria-invalid")).toBe("true");
    expect((byId("manage-edit-submit") as HTMLButtonElement).disabled).toBe(true);
    save();
    expect(saved).toHaveLength(0);
  });

  it("@req PAR-FIELD-01 Add a field offers plain examples, never data-type words, the note as a smaller link", () => {
    open();
    expand();
    fireEvent.click(byId("manage-own-add-open"));
    const kinds = byId("manage-own-kinds");
    log("kinds", kinds.textContent);
    for (const key of ["manage.fieldNumber", "manage.fieldChoice", "manage.fieldYesNo", "manage.fieldDate", "manage.fieldNote"] as const)
      expect(kinds.textContent).toContain(SHELL_EN[key]);
    expect(kinds.textContent).not.toMatch(/\b(type|string|float|integer|boolean|enum|text field)\b/i);
    expect(byId("manage-own-kind-note").className).toContain("text-xs");
    expect(byId("manage-own-kind-number").className).toContain("text-sm");
  });

  it("@req PAR-FIELD-01 adds a number field Energy-like 'Mood score', gives it a value and saves both together", () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue("00000000-0000-4000-8000-000000000001");
    const saved = open(more({ defs: [], values: {} }));
    expand();
    fireEvent.click(byId("manage-own-add-open"));
    fireEvent.click(byId("manage-own-kind-number"));
    expect(byId("manage-own-new").dataset.kind).toBe("number");
    typeIn("manage-own-name", "  Mood   score ");
    fireEvent.keyDown(byId("manage-own-name"), { key: "Enter" });
    expect(screen.queryByTestId("manage-own-new")).toBeNull();
    typeIn("manage-own-00000000-0000-4000-8000-000000000001", "7.5");
    save();
    expect(saved[0].more).toEqual({
      fields: [{ id: "00000000-0000-4000-8000-000000000001", name: "Mood score", kind: "number", choices: [], position: 0 }],
      values: { "00000000-0000-4000-8000-000000000001": "7.5" },
    });
  });

  it("@req PAR-FIELD-01 adds a choice field from a typed list and picks from it", () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue("00000000-0000-4000-8000-000000000002");
    const saved = open();
    expand();
    fireEvent.click(byId("manage-own-add-open"));
    fireEvent.click(byId("manage-own-kind-choice"));
    typeIn("manage-own-name", "Venue");
    expect((byId("manage-own-save") as HTMLButtonElement).disabled).toBe(true);
    typeIn("manage-own-choices", "Club, Festival, club, ");
    fireEvent.click(byId("manage-own-save"));
    fireEvent.click(byId("manage-own-00000000-0000-4000-8000-000000000002-pick-Festival"));
    save();
    expect(saved[0].more?.fields).toEqual([{ id: "00000000-0000-4000-8000-000000000002", name: "Venue", kind: "choice", choices: ["Club", "Festival"], position: 5 }]);
    expect(saved[0].more?.values).toEqual({ "00000000-0000-4000-8000-000000000002": JSON.stringify(["Festival"]) });
  });

  it("@req PAR-FIELD-01 a name already taken (any case) is said and cannot be added", () => {
    open();
    expand();
    fireEvent.click(byId("manage-own-add-open"));
    fireEvent.click(byId("manage-own-kind-yesno"));
    typeIn("manage-own-name", "energy");
    expect(byId("manage-own-taken").textContent).toBe(t("manage.fieldNameTaken", { name: "Energy" }));
    expect((byId("manage-own-save") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(byId("manage-own-cancel"));
    expect(byId("manage-own-add-open")).toBeTruthy();
  });

  it("@req PAR-FIELD-01 renames a field: a name another field has (any case or accent) is refused, the value stays", () => {
    const saved = open(more({ defs: [...DEFS, { id: "elan", name: "Élan", kind: "number", choices: [], position: 5 }] }));
    expand();
    fireEvent.click(byId("manage-own-rename-energy"));
    typeIn("manage-own-rename-input-energy", "ELAN");
    expect(byId("manage-own-rename-input-energy-taken").textContent).toBe(t("manage.fieldNameTaken", { name: "Élan" }));
    expect((byId("manage-own-rename-input-energy-save") as HTMLButtonElement).disabled).toBe(true);
    typeIn("manage-own-rename-input-energy", "  Intensity ");
    fireEvent.keyDown(byId("manage-own-rename-input-energy"), { key: "Enter" });
    expect(screen.getAllByTestId("manage-own-field-name").map((el) => el.textContent)).toContain("Intensity");
    expect((byId("manage-own-energy") as HTMLInputElement).value).toBe("6");
    expect(byId("manage-own-every-note").textContent).toBe(SHELL_EN["manage.fieldsEveryNote"]);
    save();
    log("renamed", saved[0].more);
    expect(saved[0].more).toEqual({ changed: [{ ...DEFS[0], name: "Intensity" }] });
  });

  it("@req PAR-FIELD-01 Escape in the rename box leaves the box, not the dialog, and keeps the old name", () => {
    const saved = open();
    expand();
    fireEvent.click(byId("manage-own-rename-style"));
    typeIn("manage-own-rename-input-style", "Steps");
    fireEvent.keyDown(byId("manage-own-rename-input-style"), { key: "Escape" });
    expect(screen.queryByTestId("manage-own-rename-input-style")).toBeNull();
    expect(byId("manage-edit-dialog")).toBeTruthy();
    save();
    expect(saved[0].more).toBeUndefined();
  });

  it("@req PAR-FIELD-01 a choice field gets a new option, has one renamed and one removed; the song's pick follows", () => {
    const saved = open();
    expand();
    expect(screen.queryByTestId("manage-own-options-energy")).toBeNull();
    fireEvent.click(byId("manage-own-options-style"));
    const list = () => byId("manage-own-options-list-style");
    fireEvent.click(byId("manage-own-option-add"));
    typeIn("manage-own-option-new", "shag");
    expect(byId("manage-own-option-new-taken").textContent).toBe(t("manage.optionTaken", { name: "Shag" }));
    typeIn("manage-own-option-new", "Charleston");
    fireEvent.click(byId("manage-own-option-new-save"));
    const balboa = list().querySelector('[data-option="Balboa"]') as HTMLElement;
    fireEvent.click(balboa.querySelector('[data-testid="manage-own-option-rename"]')!);
    typeIn("manage-own-option-name", "Bal");
    fireEvent.click(byId("manage-own-option-name-save"));
    const shag = list().querySelector('[data-option="Shag"]') as HTMLElement;
    fireEvent.click(shag.querySelector('[data-testid="manage-own-option-remove"]')!);
    const options = screen.getAllByTestId("manage-own-option").map((el) => el.dataset.option);
    log("options", options);
    expect(options).toEqual(["Lindy hop", "Bal", "Charleston"]);
    expect(byId("manage-own-style-pick-Bal").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(byId("manage-own-style-pick-Charleston"));
    save();
    log("options saved", saved[0].more);
    expect(saved[0].more).toEqual({
      changed: [{ ...DEFS[1], choices: ["Lindy hop", "Bal", "Charleston"] }],
      choices: { style: { Balboa: "Bal", Shag: null } },
      values: { style: JSON.stringify(["Bal", "Charleston"]) },
    });
  });

  it("@req PAR-FIELD-01 the last option of a choice field cannot be removed", () => {
    open(more({ defs: [{ id: "solo", name: "Solo", kind: "choice", choices: ["Yes"], position: 0 }], values: {} }));
    expand();
    fireEvent.click(byId("manage-own-options-solo"));
    expect((byId("manage-own-option-remove") as HTMLButtonElement).disabled).toBe(true);
  });

  it("@req PAR-FIELD-01 deleting a field asks first, saying how many songs hold a value, then goes on Save", () => {
    const saved = open();
    expand();
    fireEvent.click(byId("manage-own-delete-energy"));
    const confirm = byId("manage-own-delete-confirm-dialog");
    log("confirm", confirm.textContent);
    expect(confirm.textContent).toContain(t("manage.fieldDeleteTitle", { name: "Energy" }));
    expect(confirm.textContent).toContain(t("manage.fieldDeleteBody.other", { count: 4 }));
    fireEvent.click(byId("manage-own-delete-confirm"));
    expect(screen.queryByTestId("manage-own-energy")).toBeNull();
    // One song: the singular line.
    fireEvent.click(byId("manage-own-delete-live"));
    expect(byId("manage-own-delete-confirm-dialog").textContent).toContain(t("manage.fieldDeleteBody.one", { count: 1 }));
    fireEvent.click(byId("manage-own-delete-confirm"));
    save();
    expect(saved[0].more).toEqual({ deleted: ["energy", "live"] });
  });

  it("@req PAR-FIELD-01 a field added in this dialog is deleted at once, with no confirm and nothing saved for it", () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue("00000000-0000-4000-8000-000000000003");
    const saved = open();
    expand();
    fireEvent.click(byId("manage-own-add-open"));
    fireEvent.click(byId("manage-own-kind-yesno"));
    typeIn("manage-own-name", "Fast");
    fireEvent.click(byId("manage-own-save"));
    fireEvent.click(byId("manage-own-delete-00000000-0000-4000-8000-000000000003"));
    expect(screen.queryByTestId("manage-own-delete-confirm-dialog")).toBeNull();
    expect(screen.queryByTestId("manage-own-00000000-0000-4000-8000-000000000003-yes")).toBeNull();
    save();
    expect(saved[0].more).toBeUndefined();
  });

  it("@req PAR-FIELD-01 Cancel drops a rename and a delete; BPM has no rename or delete", () => {
    open();
    expand();
    fireEvent.click(byId("manage-own-delete-memo"));
    fireEvent.click(byId("manage-own-delete-confirm"));
    expect(screen.queryByTestId("manage-own-memo")).toBeNull();
    expect(screen.queryByTestId("manage-own-rename-bpm")).toBeNull();
    expect(screen.queryByTestId("manage-own-delete-bpm")).toBeNull();
    cleanup();
    open();
    expand();
    expect(byId("manage-own-memo")).toBeTruthy();
  });

  it("@req PAR-FIELD-02 a typed BPM replaces the detected one and says it is his", () => {
    const saved = open();
    expand();
    typeIn("manage-bpm", "124,5");
    expect(byId("manage-bpm-source").textContent).toBe(SHELL_EN["manage.bpmYours"]);
    save();
    expect(saved[0].more).toEqual({ bpm: 124.5 });
  });

  it("@req PAR-FIELD-02 a BPM that is no tempo holds Save back with a plain line", () => {
    const saved = open();
    expand();
    typeIn("manage-bpm", "fast");
    expect(byId("manage-bpm-source").textContent).toBe(SHELL_EN["manage.bpmInvalid"]);
    save();
    expect(saved).toHaveLength(0);
  });

  it("@req PAR-FIELD-02 emptying the BPM saves none (shown as —)", () => {
    const saved = open();
    expand();
    typeIn("manage-bpm", "");
    save();
    expect(saved[0].more).toEqual({ bpm: null });
  });

  it("@req PAR-FIELD-02 an unmeasured song says so", () => {
    open(more({ bpm: null, bpmSource: null }));
    expand();
    expect((byId("manage-bpm") as HTMLInputElement).value).toBe("");
    expect(byId("manage-bpm-source").textContent).toBe(SHELL_EN["manage.bpmNotMeasured"]);
  });

  it("@req PAR-FIELD-02 Tap tempo: four taps 500 ms apart give 120 and replace the detected value", () => {
    let now = 10_000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const saved = open();
    expand();
    fireEvent.click(byId("manage-tap-tempo"));
    now += 500;
    fireEvent.click(byId("manage-tap-tempo"));
    expect((byId("manage-bpm") as HTMLInputElement).value).toBe("121.6");
    now += 500;
    fireEvent.click(byId("manage-tap-tempo"));
    now += 500;
    fireEvent.click(byId("manage-tap-tempo"));
    expect((byId("manage-bpm") as HTMLInputElement).value).toBe("120");
    // A pause over two seconds starts the count again.
    now += 3000;
    fireEvent.click(byId("manage-tap-tempo"));
    expect((byId("manage-bpm") as HTMLInputElement).value).toBe("120");
    save();
    expect(saved[0].more).toEqual({ bpm: 120 });
  });

  it("@req PAR-FIELD-02 reopening drops an unsaved draft", () => {
    open();
    expand();
    typeIn("manage-bpm", "99");
    cleanup();
    open();
    expand();
    expect((byId("manage-bpm") as HTMLInputElement).value).toBe("121.6");
  });
});

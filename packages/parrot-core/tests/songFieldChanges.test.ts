/**
 * @test-id PARROT-CORE-SONG-FIELD-CHANGES-001
 * @level unit
 * @why PAR-FIELD-01 (Chris 2026-12-01, "Yes add rename and delete for fields"): the user renames a field of his own,
 *      adds, renames or removes a choice field's options, and deletes a field, from a song's Edit details. Rename keeps
 *      every value; a renamed option follows on every song; delete takes the field and its values off every song, and
 *      drops the filters on it from saved views and self-updating playlists (PAR-PL-07) while their other filters
 *      stay. The draft lives in Edit details until Save (Cancel drops it); Save plans the changes against the library.
 * @covers packages/parrot-core/src/songMore.ts
 * @covers packages/parrot-core/src/songFieldChanges.ts
 * @covers packages/parrot-core/src/libraryView.ts
 * @req PAR-FIELD-01[parrot,parrot-web-player]
 */
import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { createParrotOp, parrotLibraryMigrationStatements, type ParrotLibraryOp } from "@space/parrot-library-db-definition";
import { parrotLibraryStatementsForOps } from "../src/librarySchema";
import {
  decodeParrotPlaylistFilters,
  encodeParrotPlaylistFilters,
  isParrotSongMoreEdit,
  knownParrotSongPrefs,
  parrotFiltersAfterFieldChanges,
  parrotOpStatements,
  parrotSongFieldValueCounts,
  parrotSongMoreAddOption,
  parrotSongMoreDefs,
  parrotSongMoreDeleteField,
  parrotSongMoreDraft,
  parrotSongMoreEditOf,
  parrotSongMoreLabels,
  parrotSongMoreOps,
  parrotSongMorePicked,
  parrotSongMoreRemoveOption,
  parrotSongMoreRenameField,
  parrotSongMoreRenameOption,
  parrotSongMoreWithField,
  planParrotSongFieldChanges,
  readParrotSongFieldLibrary,
  remapParrotSongChoices,
  type ParrotLibraryQuery,
  type ParrotSongFieldDef,
  type ParrotSongMore,
  type ParrotSongMoreDraft,
} from "../src";
import { SHELL_EN, SHELL_FR, type ParrotShellKey } from "../src/shellStrings";

const log = (label: string, payload: unknown) => console.info(`[PARROT-CORE-SONG-FIELD-CHANGES-001] ${label}`, JSON.stringify(payload));

const energy: ParrotSongFieldDef = { id: "energy", name: "Energy", kind: "number", choices: [], position: 0 };
const style: ParrotSongFieldDef = { id: "style", name: "Dance style", kind: "choice", choices: ["Lindy hop", "Balboa", "Shag"], position: 1 };
const live: ParrotSongFieldDef = { id: "live", name: "Played live", kind: "yesno", choices: [], position: 2 };
const fill = (text: string, vars?: Record<string, string | number>) => Object.entries(vars ?? {}).reduce((out, [k, v]) => out.replaceAll(`{${k}}`, String(v)), text);
const tEn = (key: ParrotShellKey, vars?: Record<string, string | number>) => fill(SHELL_EN[key], vars);
const more = (extra: Partial<ParrotSongMore> = {}): ParrotSongMore => ({
  defs: [energy, style, live],
  values: { energy: 8, style: ["Balboa", "Shag"], live: true },
  counts: { energy: 12, style: 1, live: 3 },
  bpm: null,
  bpmSource: null,
  labels: parrotSongMoreLabels(tEn, "en"),
  ...extra,
});
const ok = (change: { taken: string | undefined; draft: ParrotSongMoreDraft | null }) => {
  expect(change.taken).toBeUndefined();
  expect(change.draft).not.toBeNull();
  return change.draft!;
};

describe("the draft in Edit details (PAR-FIELD-01)", () => {
  it("@req PAR-FIELD-01 renames a field, keeps its value, and refuses a name another field has, ignoring case and accents", () => {
    const m = more();
    const start = parrotSongMoreDraft(m);
    expect(parrotSongMoreRenameField(m, start, "energy", "  ")).toEqual({ taken: undefined, draft: null });
    expect(parrotSongMoreRenameField(m, start, "energy", "dance STYLÉ")).toEqual({ taken: "Dance style", draft: null });
    // Its own name in another case is fine.
    const draft = ok(parrotSongMoreRenameField(m, start, "energy", "  Mood   level "));
    log("renamed", { defs: parrotSongMoreDefs(m, draft), edit: parrotSongMoreEditOf(m, draft) });
    expect(parrotSongMoreDefs(m, draft).map((def) => def.name)).toEqual(["Mood level", "Dance style", "Played live"]);
    expect(parrotSongMoreEditOf(m, draft)).toEqual({ edit: { changed: [{ ...energy, name: "Mood level" }] }, invalid: false });
    // Renamed back: nothing to save.
    expect(parrotSongMoreEditOf(m, ok(parrotSongMoreRenameField(m, draft, "energy", "Energy"))).edit).toBeNull();
  });

  it("@req PAR-FIELD-01 deletes a field the user had and a field just added, dropping what was typed for them", () => {
    const m = more();
    const mood: ParrotSongFieldDef = { id: "mood", name: "Mood", kind: "note", choices: [], position: 3 };
    let draft = parrotSongMoreWithField(parrotSongMoreDraft(m), mood);
    draft = { ...draft, texts: { ...draft.texts, mood: "Sunny", energy: "9" } };
    draft = parrotSongMoreDeleteField(draft, "mood");
    draft = parrotSongMoreDeleteField(draft, "energy");
    log("deleted", { draft, edit: parrotSongMoreEditOf(m, draft) });
    expect(parrotSongMoreDefs(m, draft).map((def) => def.id)).toEqual(["style", "live"]);
    expect(draft.added).toEqual([]);
    expect(draft.texts).toEqual({});
    expect(parrotSongMoreEditOf(m, draft)).toEqual({ edit: { deleted: ["energy"] }, invalid: false });
    expect(m.labels.fieldDeleteBody(m.counts.energy!)).toBe("12 songs have a value in it. Deleting the field removes it from every song, and from your columns, sorts and filters.");
    expect(m.labels.fieldDeleteBody(1)).toBe("1 song has a value in it. Deleting the field removes it from every song, and from your columns, sorts and filters.");
    const fr = parrotSongMoreLabels((key, vars) => fill(SHELL_FR[key], vars), "fr");
    expect(fr.fieldDeleteBody(1)).toStartWith("1 titre a une valeur");
    expect(fr.fieldDeleteTitle("Énergie")).toBe("Supprimer le champ Énergie\u202f?");
  });

  it("@req PAR-FIELD-01 adds, renames and removes a choice field's options; the song's picks follow, and Save remaps every song", () => {
    const m = more();
    let draft = parrotSongMoreDraft(m);
    expect(parrotSongMoreAddOption(m, draft, "style", "balboa")).toEqual({ taken: "Balboa", draft: null });
    draft = ok(parrotSongMoreAddOption(m, draft, "style", " Charleston "));
    expect(parrotSongMoreRenameOption(m, draft, "style", "Shag", "charleston")).toEqual({ taken: "Charleston", draft: null });
    draft = ok(parrotSongMoreRenameOption(m, draft, "style", "Balboa", "Bal"));
    draft = ok(parrotSongMoreRenameOption(m, draft, "style", "Bal", "Balboa swing"));
    draft = parrotSongMoreRemoveOption(m, draft, "style", "Shag")!;
    const def = parrotSongMoreDefs(m, draft).find((each) => each.id === "style")!;
    const result = parrotSongMoreEditOf(m, draft);
    log("options", { def, picked: parrotSongMorePicked(m, draft, def), optionMap: draft.optionMap, result });
    expect(def.choices).toEqual(["Lindy hop", "Balboa swing", "Charleston"]);
    // The song had Balboa and Shag: it now shows Balboa swing alone, and Save sends no value of its own for it.
    expect(parrotSongMorePicked(m, draft, def)).toEqual(["Balboa swing"]);
    expect(result).toEqual({
      edit: { changed: [{ ...style, choices: ["Lindy hop", "Balboa swing", "Charleston"] }], choices: { style: { Balboa: "Balboa swing", Shag: null } } },
      invalid: false,
    });
    // An option removed then added back keeps the songs that had it.
    const back = ok(parrotSongMoreAddOption(m, draft, "style", "Shag"));
    expect(back.optionMap.style).toEqual({ Balboa: "Balboa swing" });
    expect(parrotSongMorePicked(m, back, parrotSongMoreDefs(m, back).find((each) => each.id === "style")!)).toEqual(["Balboa swing", "Shag"]);
  });

  it("@req PAR-FIELD-01 keeps at least one option, edits a just-added field in place, and moves the user's own picks with a rename", () => {
    const m = more();
    const tempo: ParrotSongFieldDef = { id: "tempo", name: "Tempo", kind: "choice", choices: ["Slow"], position: 3 };
    let draft = parrotSongMoreWithField(parrotSongMoreDraft(m), tempo);
    expect(parrotSongMoreRemoveOption(m, draft, "tempo", "Slow")).toBeNull();
    draft = ok(parrotSongMoreAddOption(m, draft, "tempo", "Fast"));
    draft = ok(parrotSongMoreRenameOption(m, draft, "tempo", "Slow", "Slow drag"));
    draft = ok(parrotSongMoreRenameField(m, draft, "tempo", "Speed"));
    draft = { ...draft, picks: { ...draft.picks, style: ["Lindy hop"], tempo: ["Fast"] } };
    draft = ok(parrotSongMoreRenameOption(m, draft, "style", "Lindy hop", "Lindy"));
    draft = ok(parrotSongMoreRenameOption(m, draft, "tempo", "Fast", "Quick"));
    const result = parrotSongMoreEditOf(m, draft);
    log("added field", { draft, result });
    expect(draft.added).toEqual([{ ...tempo, name: "Speed", choices: ["Slow drag", "Quick"] }]);
    expect(draft.optionMap).toEqual({ style: { "Lindy hop": "Lindy" } });
    expect(result.edit?.fields).toEqual([{ ...tempo, name: "Speed", choices: ["Slow drag", "Quick"] }]);
    expect(result.edit?.values).toEqual({ style: '["Lindy"]', tempo: '["Quick"]' });
    expect(result.edit?.choices).toEqual({ style: { "Lindy hop": "Lindy" } });
  });

  it("@req PAR-FIELD-01 sends nothing for a deleted field's options, and the new keys pass the IPC check", () => {
    const m = more();
    let draft = ok(parrotSongMoreRenameOption(m, parrotSongMoreDraft(m), "style", "Shag", "Collegiate shag"));
    draft = parrotSongMoreDeleteField(draft, "style");
    const { edit } = parrotSongMoreEditOf(m, draft);
    expect(edit).toEqual({ deleted: ["style"] });
    expect(isParrotSongMoreEdit({ changed: [energy], deleted: ["style"], choices: { style: { Shag: null, Balboa: "Bal" } } })).toBe(true);
    expect(isParrotSongMoreEdit({ deleted: [""] })).toBe(false);
    expect(isParrotSongMoreEdit({ changed: [{ ...energy, name: " " }] })).toBe(false);
    expect(isParrotSongMoreEdit({ choices: { style: { Shag: 3 } } })).toBe(false);
    expect(isParrotSongMoreEdit({ choices: null })).toBe(false);
  });

  it("@req PAR-FIELD-01 counts the songs holding a value of each field, for the delete confirm", () => {
    expect(parrotSongFieldValueCounts([{ fields: { energy: 1, style: ["A"] } }, { fields: { energy: 3 } }, { fields: {} }])).toEqual({ energy: 2, style: 1 });
    expect(remapParrotSongChoices(["A", "B", "C"], { A: "C", B: null })).toEqual(["C"]);
    expect(remapParrotSongChoices(["B"], { B: null })).toBeNull();
    // An option called like an Object key is matched only as itself.
    expect(remapParrotSongChoices(["constructor"], {})).toEqual(["constructor"]);
  });
});

describe("saved views and smart playlists after a field change (PAR-FIELD-01, PAR-PL-07)", () => {
  it("@req PAR-FIELD-01 drops the filters on a deleted field, follows renamed options, and keeps every other filter", () => {
    const filters = { genre: "Jazz", liked: true, ranges: { "f:energy": { min: 7 }, bpm: { min: 100, max: 140 } }, picks: { "f:style": ["Balboa", "Shag"] }, yes: { "f:live": true as const } };
    const afterDelete = parrotFiltersAfterFieldChanges(filters, { deleted: ["energy", "live"] });
    log("after delete", afterDelete);
    expect(afterDelete).toEqual({ genre: "Jazz", liked: true, ranges: { bpm: { min: 100, max: 140 } }, picks: { "f:style": ["Balboa", "Shag"] } });
    expect(parrotFiltersAfterFieldChanges(filters, { choices: { style: { Balboa: "Bal", Shag: null } } }).picks).toEqual({ "f:style": ["Bal"] });
    // Every pick removed: the filter on the field goes, the rest stays.
    expect(parrotFiltersAfterFieldChanges({ picks: { "f:style": ["Shag"] }, liked: true }, { choices: { style: { Shag: null } } })).toEqual({ liked: true });
    expect(parrotFiltersAfterFieldChanges({ ranges: { "f:energy": { min: 1 } } }, { deleted: ["energy"] })).toEqual({});
  });

  it("@req PAR-FIELD-01 keeps a saved column, sort and filter only while their field and options exist", () => {
    const prefs = {
      sort: "title" as const,
      order: { field: "f:energy" as const, dir: "desc" as const },
      columns: ["artist", "f:energy", "f:style"] as never,
      filters: { picks: { "f:style": ["Balboa", "Shag"] }, ranges: { "f:energy": { min: 2 } } },
    };
    const known = knownParrotSongPrefs(prefs as never, [{ ...style, choices: ["Lindy hop", "Balboa"] }]);
    log("known prefs", known);
    expect(known).toEqual({ sort: "title", columns: ["artist", "f:style"], filters: { picks: { "f:style": ["Balboa"] } } } as never);
  });
});

describe("Save against the library (every device, PAR-FIELD-01)", () => {
  const open = () => {
    const db = new Database(":memory:");
    for (const sql of parrotLibraryMigrationStatements(0)) db.run(sql);
    db.run("INSERT INTO tracks (id, album_id, disc, number, title, artist_id, duration_ms) VALUES ('t1', 'a', 1, 1, 'One', 'ar', 1000), ('t2', 'a', 1, 2, 'Two', 'ar', 1000), ('t3', 'a', 1, 3, 'Three', 'ar', 1000)");
    return db;
  };
  const apply = (db: Database, ops: readonly ParrotLibraryOp[]) => {
    const version = (db.query("PRAGMA user_version").get() as { user_version: number }).user_version;
    for (const sql of [...parrotLibraryStatementsForOps(version, ops), ...parrotOpStatements(ops)].map((s) => (typeof s === "string" ? { sql: s, params: [] } : s)))
      db.query(sql.sql).run(...((sql.params ?? []) as never[]));
  };
  const queryOf =
    (db: Database): ParrotLibraryQuery =>
    <Row,>(sql: string, params: readonly (string | number | null)[] = []) =>
      db.prepare(sql).all(...(params as never[])) as Row[];
  let n = 0;
  const ctx = { now: 1_764_547_200_000, newId: () => `op-${++n}` };
  const meta = { id: "seed", createdAt: "2026-12-01T00:00:00.000Z" };
  const seed = (db: Database) => {
    apply(db, parrotSongMoreOps("t1", { fields: [energy, style, live], values: { energy: "8", style: '["Balboa","Shag"]', live: "1" } }, ctx));
    apply(db, parrotSongMoreOps("t2", { values: { energy: "3", style: '["Shag"]' } }, ctx));
    apply(db, parrotSongMoreOps("t3", { values: { style: '["Lindy hop"]' } }, ctx));
    apply(db, [
      createParrotOp("playlist_filters.set", { playlistId: "pl-energetic", filters: encodeParrotPlaylistFilters({ ranges: { "f:energy": { min: 7 } }, picks: { "f:style": ["Shag"] }, liked: true }) }, meta),
      createParrotOp("playlist_filters.set", { playlistId: "pl-jazz", filters: encodeParrotPlaylistFilters({ genre: "Jazz" }) }, meta),
    ]);
  };
  const filtersOf = (db: Database) =>
    Object.fromEntries((db.query("SELECT playlist_id AS id, filters FROM playlist_filters ORDER BY playlist_id").all() as { id: string; filters: string }[]).map((row) => [row.id, decodeParrotPlaylistFilters(row.filters)]));

  it("@req PAR-FIELD-01 renames a field and an option, removes another option, and every song follows", async () => {
    const db = open();
    seed(db);
    const ops = await planParrotSongFieldChanges(queryOf(db), { changed: [{ ...style, name: "Style", choices: ["Lindy hop", "Bal"] }], choices: { style: { Balboa: "Bal", Shag: null } } }, ctx);
    log("rename ops", ops.map((op) => [op.type, op.payload]));
    expect(ops.map((op) => op.type)).toEqual(["song_field.upsert", "song_field_value.set", "song_field_value.set", "playlist_filters.set"]);
    apply(db, ops);
    const library = readParrotSongFieldLibrary((sql) => db.query(sql).all() as never);
    log("after rename", { defs: library.defs, songs: [...library.songs], filters: filtersOf(db) });
    expect(library.defs.find((def) => def.id === "style")).toEqual({ ...style, name: "Style", choices: ["Lindy hop", "Bal"] });
    expect(library.songs.get("t1")?.fields).toEqual({ energy: 8, style: ["Bal"], live: true });
    expect(library.songs.get("t2")?.fields).toEqual({ energy: 3 });
    expect(library.songs.get("t3")?.fields).toEqual({ style: ["Lindy hop"] });
    expect(filtersOf(db)).toEqual({ "pl-energetic": { ranges: { "f:energy": { min: 7 } }, liked: true }, "pl-jazz": { genre: "Jazz" } });
  });

  it("@req PAR-FIELD-01 deletes a field with every value, and a smart playlist loses only the filter on it", async () => {
    const db = open();
    seed(db);
    const ops = await planParrotSongFieldChanges(queryOf(db), { deleted: ["energy"] }, ctx);
    log("delete ops", ops.map((op) => [op.type, op.payload]));
    expect(ops.map((op) => op.type)).toEqual(["song_field.delete", "playlist_filters.set"]);
    apply(db, ops);
    const library = readParrotSongFieldLibrary((sql) => db.query(sql).all() as never);
    expect(library.defs.map((def) => def.id)).toEqual(["style", "live"]);
    expect(db.query("SELECT COUNT(*) AS n FROM song_field_values WHERE field_id = 'energy'").get()).toEqual({ n: 0 });
    expect(library.songs.get("t1")?.fields).toEqual({ style: ["Balboa", "Shag"], live: true });
    expect(filtersOf(db)).toEqual({ "pl-energetic": { picks: { "f:style": ["Shag"] }, liked: true }, "pl-jazz": { genre: "Jazz" } });
  });

  it("@req PAR-FIELD-01 leaves a field deleted on another device gone, and keeps the stored name when another field took it meanwhile", async () => {
    const db = open();
    seed(db);
    apply(db, [createParrotOp("song_field.delete", { id: "live" }, meta)]);
    const ops = await planParrotSongFieldChanges(queryOf(db), { changed: [{ ...live, name: "On stage" }, { ...energy, name: "dance style" }] }, ctx);
    log("concurrent ops", ops.map((op) => [op.type, op.payload]));
    expect(ops.map((op) => op.type)).toEqual(["song_field.upsert"]);
    const first = ops[0]!;
    expect(first.type === "song_field.upsert" && first.payload.name).toBe("Energy");
    expect(await planParrotSongFieldChanges(queryOf(db), {}, ctx)).toEqual([]);
  });

  it("@req PAR-FIELD-01 plans nothing on a library that has no field yet (below schema 13)", async () => {
    const db = new Database(":memory:");
    for (const sql of parrotLibraryMigrationStatements(0, 12)) db.run(sql);
    expect(await planParrotSongFieldChanges(queryOf(db), { deleted: ["energy"] }, ctx)).toEqual([]);
  });
});

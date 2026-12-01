/**
 * @test-id PARROT-CORE-SONG-FIELDS-001
 * @level unit
 * @why PAR-FIELD-01 / PAR-FIELD-02 (Chris 2026-12-01): the user's own song fields and Parrot's BPM live in the
 *      encrypted library, so every device reads the same values. One model, shared by the desktop, the web player and
 *      the phone: how a value is stored and read back, what an edit writes, what a typed or tapped tempo gives, and
 *      how the Songs list shows, sorts and filters them (an unmeasured song "—", last, out of a BPM range).
 * @covers packages/parrot-core/src/songFields.ts
 * @covers packages/parrot-core/src/libraryView.ts
 * @req PAR-FIELD-01[parrot,parrot-web-player]
 * @req PAR-FIELD-02[parrot,parrot-web-player]
 * @req PAR-LIB-06[parrot,parrot-web-player]
 */
import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { buildParrotOpStatements, parrotLibraryMigrationStatements, PARROT_LIBRARY_FIELDS_SCHEMA_VERSION, PARROT_LIBRARY_TAGS_SCHEMA_VERSION, type ParrotLibraryOp } from "@space/parrot-library-db-definition";
import {
  countParrotLibraryFilters,
  decodeParrotSongFieldValue,
  encodeParrotSongFieldValue,
  findParrotSongFieldByName,
  formatParrotBpm,
  formatParrotSongFieldValue,
  isParrotSongMoreEdit,
  knownParrotSongPrefs,
  nextParrotSongFieldPosition,
  parrotDayOf,
  parrotDayText,
  parrotSongColumns,
  parrotSongFieldBounds,
  parrotSongFieldKind,
  parrotSongFieldName,
  parrotSongFieldValue,
  parrotSongMoreOps,
  parrotSongOrderLabelKey,
  parrotSongRangeFields,
  parrotTapTempo,
  parseParrotBpm,
  parseParrotLibraryPrefs,
  parseParrotSongFieldValue,
  parseHistory,
  readParrotSongFieldLibrary,
  shownParrotSongs,
  splitParrotChoices,
  withParrotSongFields,
  withKnownParrotSongPrefs,
  type ParrotLibraryContext,
  type ParrotLibrarySongFacts,
  type ParrotLibraryTabPrefs,
  type ParrotSongFieldDef,
} from "../src";
import { SHELL_EN, SHELL_FR } from "../src/shellStrings";

const log = (label: string, payload: unknown) => console.info(`[PARROT-CORE-SONG-FIELDS-001] ${label}`, JSON.stringify(payload));

const energy: ParrotSongFieldDef = { id: "energy", name: "Energy", kind: "number", choices: [], position: 0 };
const style: ParrotSongFieldDef = { id: "style", name: "Dance style", kind: "choice", choices: ["Lindy hop", "Balboa", "Shag"], position: 1 };
const live: ParrotSongFieldDef = { id: "live", name: "Played live", kind: "yesno", choices: [], position: 2 };
const learnt: ParrotSongFieldDef = { id: "learnt", name: "Learnt on", kind: "date", choices: [], position: 3 };
const note: ParrotSongFieldDef = { id: "note", name: "Note", kind: "note", choices: [], position: 4 };
const defs = [energy, style, live, learnt, note];
const songs: ParrotLibrarySongFacts[] = [
  { id: "s-a", albumId: "a", title: "Alpha", artistName: "X", albumTitle: "A", durationMs: 200_000, year: 2001, bpm: 124, fields: { energy: 9, style: ["Lindy hop"], live: true, learnt: parrotDayOf("2026-03-12")! } },
  { id: "s-b", albumId: "a", title: "Bravo", artistName: "X", albumTitle: "A", durationMs: 180_000, year: 2001, bpm: 96.4, fields: { energy: 7, style: ["balboa", "Shag"], live: false } },
  { id: "s-c", albumId: "a", title: "Charlie", artistName: "X", albumTitle: "A", durationMs: 150_000, year: 2001, bpm: null, fields: { energy: 3 } },
  { id: "s-d", albumId: "a", title: "Delta", artistName: "X", albumTitle: "A", durationMs: 170_000, year: 2001, fields: {} },
  { id: "s-e", albumId: "a", title: "Echo", artistName: "X", albumTitle: "A", durationMs: 160_000, year: 2001, bpm: 140, fields: { energy: 10, learnt: parrotDayOf("2025-01-01")! } },
];
const context: ParrotLibraryContext = { albums: [], songs, history: parseHistory(null), likedSongIds: new Set(), songFields: defs };
const prefs = (extra: Partial<ParrotLibraryTabPrefs<"songs">> = {}): ParrotLibraryTabPrefs<"songs"> => ({ sort: "title", filters: {}, ...extra });
const ids = (rows: readonly { id: string }[]) => rows.map((row) => row.id);
const shown = (extra: Partial<ParrotLibraryTabPrefs<"songs">>) => ids(shownParrotSongs(songs, prefs(extra), context));

describe("values as stored (PAR-FIELD-01)", () => {
  it("writes and reads each kind back, nothing for an empty value, null for a value that does not fit", () => {
    const round = {
      number: encodeParrotSongFieldValue("number", 7.5),
      date: encodeParrotSongFieldValue("date", parrotDayOf("2026-03-12")),
      yes: encodeParrotSongFieldValue("yesno", true),
      no: encodeParrotSongFieldValue("yesno", false),
      choice: encodeParrotSongFieldValue("choice", [" Lindy  hop ", "Balboa", "lindy hop", ""]),
      note: encodeParrotSongFieldValue("note", "  slow intro  "),
      emptyChoice: encodeParrotSongFieldValue("choice", []),
      emptyNote: encodeParrotSongFieldValue("note", "   "),
      nan: encodeParrotSongFieldValue("number", Number.NaN),
      none: encodeParrotSongFieldValue("number", null),
    };
    log("encoded", round);
    expect(round).toEqual({ number: "7.5", date: "2026-03-12", yes: "1", no: "0", choice: '["Lindy hop","Balboa"]', note: "slow intro", emptyChoice: null, emptyNote: null, nan: null, none: null });
    expect(decodeParrotSongFieldValue("number", "7.5")).toBe(7.5);
    expect(decodeParrotSongFieldValue("number", "")).toBeNull();
    expect(decodeParrotSongFieldValue("date", "2026-03-12")).toBe(parrotDayOf("2026-03-12")!);
    expect(decodeParrotSongFieldValue("date", "2026-02-30")).toBeNull();
    expect(decodeParrotSongFieldValue("yesno", "1")).toBe(true);
    expect(decodeParrotSongFieldValue("yesno", "0")).toBe(false);
    expect(decodeParrotSongFieldValue("yesno", "maybe")).toBeNull();
    expect(decodeParrotSongFieldValue("choice", '["Balboa"]')).toEqual(["Balboa"]);
    expect(decodeParrotSongFieldValue("choice", "not json")).toBeNull();
    expect(parrotDayText(parrotDayOf("1999-12-31")!)).toBe("1999-12-31");
  });

  it("cleans names and choices, finds a name ignoring case and accents, and places a new field last", () => {
    expect(splitParrotChoices("Lindy hop, Balboa;  shag \n Lindy Hop,,")).toEqual(["Lindy hop", "Balboa", "shag"]);
    expect(findParrotSongFieldByName(defs, "  énergy ")?.id).toBe("energy");
    expect(findParrotSongFieldByName(defs, "Tempo")).toBeUndefined();
    expect(nextParrotSongFieldPosition(defs)).toBe(5);
    expect(nextParrotSongFieldPosition([])).toBe(0);
  });
});

describe("typed and tapped tempo (PAR-FIELD-02)", () => {
  it("reads a typed BPM, comma or point, and refuses what is no tempo", () => {
    const typed = ["124", " 124,5 ", "124.56", "", "0", "1000", "fast", "-3"].map(parseParrotBpm);
    log("typed", typed);
    expect(typed).toEqual([124, 124.5, 124.6, undefined, null, null, null, null]);
    expect(formatParrotBpm(96.4)).toBe("96");
    expect(formatParrotBpm(null)).toBe("—");
    expect(formatParrotBpm(undefined)).toBe("—");
  });

  it("gives Léa's 124 from her taps, after three taps, starting over after a pause", () => {
    const beat = 60_000 / 124;
    const taps = Array.from({ length: 12 }, (_, i) => 1_000 + Math.round(i * beat));
    const steps = taps.map((_, i) => parrotTapTempo(taps.slice(0, i + 1)).bpm);
    log("tap steps", steps);
    expect(steps.slice(0, 2)).toEqual([null, null]);
    expect(steps.slice(2).every((bpm) => bpm === 124)).toBe(true);
    expect(parrotTapTempo(taps).taps.length).toBe(9);
    // A pause of more than two seconds starts a new count.
    const resumed = parrotTapTempo([...taps, taps.at(-1)! + 5_000, taps.at(-1)! + 5_500]);
    expect(resumed).toEqual({ taps: [taps.at(-1)! + 5_000, taps.at(-1)! + 5_500], bpm: null });
    expect(parrotTapTempo([taps.at(-1)! + 5_000, taps.at(-1)! + 5_500, taps.at(-1)! + 6_000]).bpm).toBe(120);
  });
});

describe("the edit (PAR-FIELD-01, PAR-FIELD-02)", () => {
  it("checks what arrives over IPC", () => {
    expect(isParrotSongMoreEdit({})).toBe(true);
    expect(isParrotSongMoreEdit({ fields: [energy], values: { energy: "8", style: null }, bpm: 124 })).toBe(true);
    expect(isParrotSongMoreEdit({ bpm: null })).toBe(true);
    expect(isParrotSongMoreEdit({ bpm: 0 })).toBe(false);
    expect(isParrotSongMoreEdit({ fields: [{ ...energy, kind: "float" }] })).toBe(false);
    expect(isParrotSongMoreEdit({ fields: [{ ...energy, name: "   " }] })).toBe(false);
    expect(isParrotSongMoreEdit({ values: { energy: 8 } })).toBe(false);
    expect(isParrotSongMoreEdit(null)).toBe(false);
  });

  it("writes the fields first, then the values, then the user's tempo", () => {
    let n = 0;
    const ops = parrotSongMoreOps("tr-1", { fields: [{ ...style, name: "  Dance   style ", choices: ["Balboa", " balboa", "Shag"] }], values: { style: '["Shag"]', energy: null }, bpm: 124 }, { now: 5, newId: () => `op-${++n}` });
    log("ops", ops);
    expect(ops.map((op) => op.type)).toEqual(["song_field.upsert", "song_field_value.set", "song_field_value.set", "track_bpm.set"]);
    expect(ops[0]!.payload).toEqual({ id: "style", name: "Dance style", kind: "choice", choices: ["Balboa", "Shag"], position: 1, createdAt: 5, updatedAt: 5 });
    expect(ops[2]!.payload).toEqual({ trackId: "tr-1", fieldId: "energy", value: null });
    expect(ops[3]!.payload).toEqual({ trackId: "tr-1", bpm: 124, source: "user" });
    expect(ops.map((op) => op.id)).toEqual(["op-1", "op-2", "op-3", "op-4"]);
    expect(parrotSongMoreOps("tr-1", {}, { now: 5, newId: () => "x" })).toEqual([]);
  });
});

describe("the library read back (every device)", () => {
  const open = (version: number) => {
    const db = new Database(":memory:");
    for (const sql of parrotLibraryMigrationStatements(0, version)) db.run(sql);
    return db;
  };
  const apply = (db: Database, ops: ParrotLibraryOp[]) => {
    for (const op of ops) for (const statements of Object.values(buildParrotOpStatements(op))) for (const { sql, params } of statements ?? []) db.prepare(sql).run(...(params as never[]));
  };

  it("reads nothing from a library below schema 13", () => {
    const db = open(PARROT_LIBRARY_TAGS_SCHEMA_VERSION);
    const library = readParrotSongFieldLibrary((sql) => db.query(sql).all() as never);
    expect(library.defs).toEqual([]);
    expect(library.songs.size).toBe(0);
  });

  it("reads the fields in order and each song's tempo and values, what no longer fits left out", () => {
    const db = open(PARROT_LIBRARY_FIELDS_SCHEMA_VERSION);
    db.run("INSERT INTO tracks (id, album_id, disc, number, title, artist_id, duration_ms) VALUES ('t1', 'a', 1, 1, 'One', 'ar', 1000), ('t2', 'a', 1, 2, 'Two', 'ar', 1000)");
    let n = 0;
    const ctx = { now: 1, newId: () => `op-${++n}` };
    apply(db, parrotSongMoreOps("t1", { fields: [style, energy], values: { energy: "8", style: '["Balboa"]' }, bpm: 124 }, ctx));
    apply(db, parrotSongMoreOps("t2", { values: { energy: "not a number" } }, ctx));
    const library = readParrotSongFieldLibrary((sql) => db.query(sql).all() as never);
    log("library", { defs: library.defs, songs: [...library.songs] });
    expect(library.defs.map((def) => def.id)).toEqual(["energy", "style"]);
    expect(library.defs[1]!.choices).toEqual(["Lindy hop", "Balboa", "Shag"]);
    expect(library.songs.get("t1")).toEqual({ bpm: 124, bpmSource: "user", fields: { energy: 8, style: ["Balboa"] } });
    expect(library.songs.has("t2")).toBe(false);
    const [one, two] = withParrotSongFields([{ id: "t1" }, { id: "t2" }], library);
    expect(one).toEqual({ id: "t1", bpm: 124, bpmSource: "user", fields: { energy: 8, style: ["Balboa"] } });
    expect(two).toEqual({ id: "t2", bpm: null, bpmSource: null, fields: {} });
  });
});

describe("Songs list columns, sorts and filters (PAR-LIB-08 with PAR-FIELD-01, PAR-FIELD-02)", () => {
  it("offers BPM and every user field as a column, numbers and dates as ranges", () => {
    expect(parrotSongColumns(defs)).toEqual(["artist", "album", "year", "duration", "bpm", "f:energy", "f:style", "f:live", "f:learnt", "f:note"]);
    expect(parrotSongRangeFields(defs)).toEqual(["year", "duration", "bpm", "f:energy", "f:learnt"]);
    expect(defs.map((def) => parrotSongFieldKind(`f:${def.id}`, defs))).toEqual(["number", "choice", "yesno", "date", "note"]);
    expect(parrotSongFieldKind("f:gone", defs)).toBe("text");
    const name = (key: string) => SHELL_EN[key as keyof typeof SHELL_EN];
    expect(parrotSongFieldName("bpm", defs, name)).toBe("BPM");
    expect(parrotSongFieldName("f:energy", defs, name)).toBe("Energy");
    expect(SHELL_EN[parrotSongOrderLabelKey({ field: "f:live", dir: "desc" }, defs)].replace("{sort}", "Played live")).toBe("Played live (yes first)");
    expect(SHELL_FR[parrotSongOrderLabelKey({ field: "f:learnt", dir: "asc" }, defs)]).toBe(SHELL_FR["library.sortOldest"]);
  });

  it("shows each song's value: whole beats, the day, 1 / 0 for yes / no, the picks joined", () => {
    const row = (field: Parameters<typeof parrotSongFieldValue>[1]) => songs.map((song) => parrotSongFieldValue(song, field));
    const values = { bpm: row("bpm"), energy: row("f:energy"), style: row("f:style"), live: row("f:live"), learnt: row("f:learnt") };
    log("values", values);
    expect(values.bpm).toEqual([124, 96, null, null, 140]);
    expect(values.energy).toEqual([9, 7, 3, null, 10]);
    expect(values.style).toEqual(["Lindy hop", "balboa, Shag", null, null, null]);
    expect(values.live).toEqual([1, 0, null, null, null]);
    expect(values.learnt).toEqual([parrotDayOf("2026-03-12"), null, null, null, parrotDayOf("2025-01-01")]);
    expect(parrotSongFieldBounds(songs, "bpm")).toEqual({ min: 96, max: 140 });
  });

  it("Léa's Energy 7 to 10 keeps 9, 7 and 10; sorting it puts the song without one last", () => {
    expect(shown({ filters: { ranges: { "f:energy": { min: 7, max: 10 } } } })).toEqual(["s-a", "s-b", "s-e"]);
    expect(shown({ order: { field: "f:energy", dir: "desc" } })).toEqual(["s-e", "s-a", "s-b", "s-c", "s-d"]);
    expect(shown({ order: { field: "f:energy", dir: "asc" } })).toEqual(["s-c", "s-b", "s-a", "s-e", "s-d"]);
  });

  it("an unmeasured song shows —, sorts last both ways and is left out of a BPM range", () => {
    const asc = shown({ order: { field: "bpm", dir: "asc" } });
    const desc = shown({ order: { field: "bpm", dir: "desc" } });
    const ranged = shown({ filters: { ranges: { bpm: { min: 0, max: 999 } } } });
    log("bpm", { asc, desc, ranged });
    expect(asc).toEqual(["s-b", "s-a", "s-e", "s-c", "s-d"]);
    expect(desc).toEqual(["s-e", "s-a", "s-b", "s-c", "s-d"]);
    expect(ranged).toEqual(["s-a", "s-b", "s-e"]);
    expect(formatParrotBpm(songs[2]!.bpm)).toBe("—");
    // A range on a tempo shown rounded: 96.4 shows as 96, so 96 to 100 keeps it.
    expect(shown({ filters: { ranges: { bpm: { min: 96, max: 100 } } } })).toEqual(["s-b"]);
  });

  it("filters a choice by picks (any, ignoring case), yes/no on yes only, a date by range", () => {
    expect(shown({ filters: { picks: { "f:style": ["Balboa"] } } })).toEqual(["s-b"]);
    expect(shown({ filters: { picks: { "f:style": ["Lindy hop", "Shag"] } } })).toEqual(["s-a", "s-b"]);
    expect(shown({ filters: { yes: { "f:live": true } } })).toEqual(["s-a"]);
    const from2026 = parseParrotSongFieldValue("f:learnt", "2026-01-01", defs)!;
    expect(from2026).toBe(parrotDayOf("2026-01-01")!);
    expect(shown({ filters: { ranges: { "f:learnt": { min: from2026 } } } })).toEqual(["s-a"]);
    expect(formatParrotSongFieldValue("f:learnt", from2026, defs)).toBe("2026-01-01");
    expect(parseParrotSongFieldValue("f:learnt", "next week", defs)).toBeNull();
    expect(parseParrotSongFieldValue("f:energy", "7,5", defs)).toBe(7.5);
    expect(parseParrotSongFieldValue("f:style", "Balboa", defs)).toBeNull();
    expect(parseParrotSongFieldValue("bpm", "120", defs)).toBe(120);
    expect(countParrotLibraryFilters({ ranges: { bpm: { min: 1 } }, picks: { "f:style": ["Shag"] }, yes: { "f:live": true } })).toBe(3);
  });

  it("remembers user-field picks and drops those on a field the user no longer has", () => {
    const stored = JSON.stringify({
      songs: {
        sort: "title",
        order: { field: "f:gone", dir: "asc" },
        columns: ["f:energy", "bpm", "f:gone", "f:energy", "artist", "f:"],
        filters: { ranges: { "f:energy": { min: 7, max: 10 }, "f:gone": { min: 1 } }, picks: { "f:style": ["Balboa", 3, ""], "f:x": [] }, yes: { "f:live": true, "f:no": false } },
      },
    });
    const parsed = parseParrotLibraryPrefs(stored).songs;
    log("parsed", parsed);
    expect(parsed.columns).toEqual(["artist", "bpm", "f:energy", "f:gone"]);
    expect(parsed.filters).toEqual({ ranges: { "f:energy": { min: 7, max: 10 }, "f:gone": { min: 1 } }, picks: { "f:style": ["Balboa"] }, yes: { "f:live": true } });
    const known = knownParrotSongPrefs(parsed, defs);
    expect(known).toEqual({ sort: "title", columns: ["artist", "bpm", "f:energy"], filters: { ranges: { "f:energy": { min: 7, max: 10 } }, picks: { "f:style": ["Balboa"] }, yes: { "f:live": true } } });
    // Applied as stored, a filter on a gone field does nothing.
    expect(shown({ filters: { ranges: { "f:gone": { min: 1 } } } })).toEqual(["s-a", "s-b", "s-c", "s-d", "s-e"]);
  });

  it("@req PAR-LIB-06 remembered picks lose only what names a gone field, and read as unchanged otherwise, whatever their key order", () => {
    const prefs = parseParrotLibraryPrefs(
      JSON.stringify({
        albums: { sort: "year", filters: { lossless: true } },
        songs: {
          sort: "title",
          order: { field: "f:gone", dir: "desc" },
          columns: ["artist", "bpm", "f:energy", "f:gone"],
          filters: { ranges: { bpm: { min: 120, max: 130 }, "f:gone": { min: 1 } }, picks: { "f:style": ["Balboa"] }, yes: { "f:live": true } },
        },
      })
    );
    const known = withKnownParrotSongPrefs(prefs, defs);
    log("dropped", known);
    expect(known).toEqual({
      ...prefs,
      songs: { sort: "title", columns: ["artist", "bpm", "f:energy"], filters: { ranges: { bpm: { min: 120, max: 130 } }, picks: { "f:style": ["Balboa"] }, yes: { "f:live": true } } },
    });
    // Once dropped, nothing more goes: the caller stores it once, not in a loop.
    expect(withKnownParrotSongPrefs(known!, defs)).toBeNull();
    // Stored and read back (keys in another order), still unchanged.
    expect(withKnownParrotSongPrefs(parseParrotLibraryPrefs(JSON.stringify(known)), defs)).toBeNull();
    // A BPM order and range is built in: never dropped, whatever fields the user has.
    const bpm = parseParrotLibraryPrefs(JSON.stringify({ songs: { sort: "title", order: { field: "bpm", dir: "desc" }, filters: { ranges: { bpm: { min: 120 } } } } }));
    expect(withKnownParrotSongPrefs(bpm, [])).toBeNull();
    // The user's field gone too: its range goes, the BPM one stays.
    expect(withKnownParrotSongPrefs({ ...bpm, songs: { ...bpm.songs, filters: { ranges: { bpm: { min: 120 }, "f:energy": { min: 7 } } } } }, [])?.songs).toEqual({
      sort: "title",
      order: { field: "bpm", dir: "desc" },
      filters: { ranges: { bpm: { min: 120 } } },
    });
  });
});

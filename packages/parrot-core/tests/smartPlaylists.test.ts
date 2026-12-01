/**
 * @test-id PARROT-CORE-SMART-PLAYLISTS-001
 * @level integration
 * @req PAR-PL-07
 * @why A filtered Songs list saved as a playlist keeps the filters, not a fixed list of songs: every device works its
 *   songs out when it reads the playlist, so a song imported or edited to match joins and one that stops matching
 *   leaves. Runs the real ops and queries on a real library file, from a schema-10 library up to schema 14.
 * @covers packages/parrot-core/src/playlists.ts packages/parrot-core/src/libraryView.ts packages/parrot-core/src/queries.ts
 */
import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { createParrotOp, parrotLibraryMigrationStatements, type ParrotLibraryOp } from "@space/parrot-library-db-definition";
import { parrotLibraryStatementsForOps } from "../src/librarySchema";
import { nextParrotSmartPlaylistSort, parrotSmartPlaylistSongs, parrotSmartPlaylistSortArrow } from "../src/libraryView";
import {
  applyPlaylistEditsLocally,
  buildParrotPlaylists,
  decodeParrotPlaylistFilters,
  encodeParrotPlaylistFilters,
  isSmartPlaylist,
  newPlaylistEdit,
  newSmartPlaylistEdit,
  parrotOpStatements,
  parrotPlaylistEditOps,
  parrotSmartPlaylistName,
  readParrotPlaylistLibrary,
  withParrotSmartPlaylistSongs,
  type ParrotPlaylistEdit,
} from "../src/playlists";
import { SONGS_SQL, type SongRow } from "../src/queries";
import { SHELL_EN, SHELL_FR, type ParrotShellKey } from "../src/shellStrings";
import { readParrotSongFieldLibrary, withParrotSongFields, type ParrotSongFieldDef } from "../src/songFields";

const T = "[PARROT-CORE-SMART-PLAYLISTS-001]";
const NOW = Date.UTC(2026, 11, 1, 12);
let counter = 0;
const ctx = { now: NOW, newId: () => `id-${(counter += 1)}` };
const meta = () => ({ id: ctx.newId(), createdAt: new Date(NOW).toISOString() });
const SWING_FAST = { genre: "Lindy hop", ranges: { bpm: { min: 120, max: 130 } } };

const openLibrary = () => {
  const db = new Database(":memory:");
  for (const sql of parrotLibraryMigrationStatements(0)) db.run(sql);
  db.run(`INSERT INTO artists (id, name, sort_name) VALUES ('ar-c', 'Count Basie', 'Basie, Count')`);
  db.run(`INSERT INTO albums (id, title, album_artist_id, year, genre, created_at) VALUES ('al-1', 'April in Paris', 'ar-c', 1957, 'Lindy hop', 100)`);
  return db;
};

const run = (db: Database, ops: readonly ParrotLibraryOp[]) => {
  const version = (db.query("PRAGMA user_version").get() as { user_version: number }).user_version;
  for (const sql of [...parrotLibraryStatementsForOps(version, ops), ...parrotOpStatements(ops)].map((s) => (typeof s === "string" ? { sql: s, params: [] } : s)))
    db.query(sql.sql).run(...((sql.params ?? []) as never[]));
};

/** A song stored with its file imported at `addedAt` and its tempo measured at `bpm`. */
const importSong = (db: Database, id: string, title: string, number: number, addedAt: number, bpm: number | null, genre: string | null = null) => {
  db.run(`INSERT INTO tracks (id, album_id, disc, number, title, artist_id, duration_ms, genre) VALUES (?, 'al-1', 1, ?, ?, 'ar-c', 180000, ?)`, [id, number, title, genre]);
  db.run(
    `INSERT INTO track_files (id, track_id, codec, container, mime, lossless, bitrate_kbps, sample_rate, size_bytes, light_copy, created_at)
     VALUES (?, ?, 'aac', 'm4a', 'audio/mp4', 0, 256, 44100, 300, 0, ?)`,
    [`tf-${id}`, id, addedAt]
  );
  if (bpm !== null) run(db, [createParrotOp("track_bpm.set", { trackId: id, bpm, source: "tags" }, meta())]);
};

const all = (db: Database) => <R>(sql: string) => db.query(sql).all() as R[];
/** What every app does on reading its library: the songs with their fields, then the playlists worked out from them. */
const read = (db: Database) => {
  const fields = readParrotSongFieldLibrary(all(db));
  const songs = withParrotSongFields(all(db)<SongRow>(SONGS_SQL), fields);
  const library = readParrotPlaylistLibrary(all(db));
  const playlists = withParrotSmartPlaylistSongs(library.playlists, songs, { likedSongIds: new Set(), songFields: fields.defs });
  return { songs, library, playlists };
};
const save = (db: Database, edits: ParrotPlaylistEdit[]) => {
  const ops = parrotPlaylistEditOps(readParrotPlaylistLibrary(all(db)), edits, ctx);
  console.log(T, "ops", ops.map((op) => `${op.type} ${JSON.stringify(op.payload)}`));
  run(db, ops);
  return ops;
};
const titles = (db: Database, id: string) => {
  const { songs, playlists } = read(db);
  const playlist = playlists.find((p) => p.id === id)!;
  return playlist.trackIds.map((trackId) => songs.find((song) => song.id === trackId)!.title);
};

describe("a playlist that keeps itself up to date (PAR-PL-07)", () => {
  it("@req PAR-PL-07 keeps the filters, not the songs, and works its songs out on every read: newest added first", () => {
    const db = openLibrary();
    importSong(db, "t1", "Shiny Stockings", 1, 1_000, 124);
    importSong(db, "t2", "Corner Pocket", 2, 3_000, 128);
    importSong(db, "t3", "Lil' Darlin'", 3, 2_000, 66);
    importSong(db, "t4", "Didn't You", 4, 4_000, 125, "Ballad");
    const create = newSmartPlaylistEdit("Lindy hop · BPM 120–130", ctx.newId, SWING_FAST);
    const ops = save(db, [create]);
    expect(ops.map((op) => op.type)).toEqual(["playlist.upsert", "playlist_filters.set"]);
    expect((db.query("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(14);
    // Stored: the filters, no songs.
    expect(db.query("SELECT COUNT(*) AS n FROM playlist_tracks").get()).toEqual({ n: 0 });
    const stored = db.query("SELECT filters FROM playlist_filters WHERE playlist_id = ?").get(create.id) as { filters: string };
    console.log(T, "stored", stored);
    expect(JSON.parse(stored.filters)).toEqual({ filters: SWING_FAST });

    const { library, playlists } = read(db);
    expect(library.playlists[0]).toMatchObject({ id: create.id, trackIds: [], filters: SWING_FAST });
    expect(isSmartPlaylist(library.playlists[0])).toBe(true);
    // Lindy hop (the album's genre) between 120 and 130 BPM, the most recently added first; t4 is a Ballad, t3 too slow.
    expect(playlists[0].trackCount).toBe(2);
    expect(titles(db, create.id)).toEqual(["Corner Pocket", "Shiny Stockings"]);

    // A song imported later that matches joins, first.
    importSong(db, "t5", "Splanky", 5, 5_000, 121);
    expect(titles(db, create.id)).toEqual(["Splanky", "Corner Pocket", "Shiny Stockings"]);
    // A song edited out of the filters leaves; one edited into them joins.
    run(db, [createParrotOp("track_bpm.set", { trackId: "t2", bpm: 150, source: "user" }, meta())]);
    run(db, [createParrotOp("track_bpm.set", { trackId: "t3", bpm: 122, source: "user" }, meta())]);
    console.log(T, "after edits", titles(db, create.id));
    expect(titles(db, create.id)).toEqual(["Splanky", "Lil' Darlin'", "Shiny Stockings"]);
  });

  it("@req PAR-PL-07 songs are never added or removed by hand; rename, filters and delete work", () => {
    const db = openLibrary();
    importSong(db, "t1", "Shiny Stockings", 1, 1_000, 124);
    importSong(db, "t2", "Lil' Darlin'", 2, 2_000, 66);
    const create = newSmartPlaylistEdit("Fast", ctx.newId, SWING_FAST);
    save(db, [{ ...create, trackIds: ["t2"] }]);
    expect(titles(db, create.id)).toEqual(["Shiny Stockings"]);
    // Add and remove are dropped: no op at all.
    expect(save(db, [{ kind: "add", id: create.id, trackIds: ["t2"] }, { kind: "remove", id: create.id, position: 0, trackId: "t1" }])).toEqual([]);
    expect(titles(db, create.id)).toEqual(["Shiny Stockings"]);

    // Its filters change from its page; the name stays.
    const slow = { genre: "Lindy hop", ranges: { bpm: { max: 100 } } };
    const ops = save(db, [{ kind: "setFilters", id: create.id, filters: slow }]);
    expect(ops.map((op) => op.type)).toEqual(["playlist.upsert", "playlist_filters.set"]);
    expect(titles(db, create.id)).toEqual(["Lil' Darlin'"]);
    // The same filters again change nothing.
    expect(save(db, [{ kind: "setFilters", id: create.id, filters: slow }])).toEqual([]);

    save(db, [{ kind: "rename", id: create.id, name: "Slow swing" }]);
    expect(read(db).library.playlists[0]).toMatchObject({ name: "Slow swing", filters: slow });

    // A plain playlist ignores setFilters and stays plain.
    const plain = newPlaylistEdit("Mix", ctx.newId, ["t1"]);
    save(db, [plain, { kind: "setFilters", id: plain.id, filters: slow }]);
    expect(read(db).library.playlists.find((p) => p.id === plain.id)).toEqual(expect.objectContaining({ trackIds: ["t1"] }));
    expect(read(db).library.playlists.find((p) => p.id === plain.id)?.filters).toBeUndefined();

    const gone = save(db, [{ kind: "delete", id: create.id }]);
    expect(gone.map((op) => op.type)).toEqual(["playlist.delete", "playlist_filters.set"]);
    expect(db.query("SELECT COUNT(*) AS n FROM playlist_filters").get()).toEqual({ n: 0 });
    expect(read(db).library.playlists.map((p) => p.id)).toEqual([plain.id]);
  });

  it("@req PAR-PL-07 a library with no such playlist stays at its schema, so older apps keep reading it", () => {
    const db = openLibrary();
    importSong(db, "t1", "Shiny Stockings", 1, 1_000, null);
    const plain = newPlaylistEdit("Mix", ctx.newId, ["t1"]);
    save(db, [plain, { kind: "rename", id: plain.id, name: "Mix 2" }, { kind: "delete", id: plain.id }]);
    expect((db.query("PRAGMA user_version").get() as { user_version: number }).user_version).toBeLessThan(14);
    // Below schema 14 there is no filters table: the read lists plain playlists only.
    expect(readParrotPlaylistLibrary(all(db)).playlists).toEqual([]);
  });

  it("@req PAR-PL-07 the user's sort replaces the newest-added order", () => {
    const songs = [
      { id: "a", albumId: "x", title: "Bravo", artistName: "Z", albumTitle: "", durationMs: 200, bpm: 125, genre: "Lindy hop", addedAt: 1 },
      { id: "b", albumId: "x", title: "Alpha", artistName: "Y", albumTitle: "", durationMs: 100, bpm: 122, genre: "Lindy hop", addedAt: 3 },
      { id: "c", albumId: "x", title: "Charlie", artistName: "X", albumTitle: "", durationMs: 300, bpm: 129, genre: "Lindy hop", addedAt: 2 },
      { id: "d", albumId: "x", title: "Delta", artistName: "W", albumTitle: "", durationMs: 300, bpm: 129, genre: "Lindy hop", addedAt: null },
    ];
    const context = { likedSongIds: new Set<string>() };
    const ids = (sorted?: Parameters<typeof parrotSmartPlaylistSongs>[3]) => parrotSmartPlaylistSongs(songs, SWING_FAST, context, sorted).map((s) => s.id);
    // No date (an older library) sorts last.
    expect(ids()).toEqual(["b", "c", "a", "d"]);
    expect(ids({ sort: "title" })).toEqual(["b", "a", "c", "d"]);
    expect(ids({ sort: "title", order: { field: "bpm", dir: "asc" } })).toEqual(["b", "a", "c", "d"]);
    expect(ids({ sort: "artist" })).toEqual(["d", "c", "b", "a"]);
  });

  it("@req PAR-PL-07 shows a save before it finishes, its songs still worked out from the filters", () => {
    const songs = [
      { id: "s1", albumId: "x", title: "One", artistName: "A", albumTitle: "", durationMs: 1, bpm: 125, genre: "Lindy hop", addedAt: 1 },
      { id: "s2", albumId: "x", title: "Two", artistName: "A", albumTitle: "", durationMs: 1, bpm: 90, genre: "Lindy hop", addedAt: 2 },
    ];
    const context = { likedSongIds: new Set<string>() };
    const create = newSmartPlaylistEdit("Fast", ctx.newId, SWING_FAST);
    const shown = applyPlaylistEditsLocally({ playlists: [], tags: [] }, [create], NOW);
    expect(shown.playlists[0]).toMatchObject({ id: create.id, filters: SWING_FAST });
    expect(withParrotSmartPlaylistSongs(shown.playlists, songs, context)[0].trackIds).toEqual(["s1"]);
    const changed = applyPlaylistEditsLocally(shown, [{ kind: "setFilters", id: create.id, filters: { ranges: { bpm: { max: 100 } } } }], NOW);
    expect(withParrotSmartPlaylistSongs(changed.playlists, songs, context)[0].trackIds).toEqual(["s2"]);
    const gone = applyPlaylistEditsLocally(changed, [{ kind: "delete", id: create.id }], NOW);
    expect(gone.playlists).toEqual([]);
  });

  it("@req PAR-PL-07 stored filters are read leniently; Liked songs never keeps itself up to date", () => {
    expect(decodeParrotPlaylistFilters(encodeParrotPlaylistFilters(SWING_FAST))).toEqual(SWING_FAST);
    expect(decodeParrotPlaylistFilters("not json")).toEqual({});
    // A filter a later version adds is left out here rather than breaking the read.
    expect(decodeParrotPlaylistFilters(JSON.stringify({ filters: { genre: "Swing", mood: "happy" }, sort: "x" }))).toEqual({ genre: "Swing" });
    const list = buildParrotPlaylists(
      [
        { id: "liked-songs", name: "Liked songs", createdAt: 1, updatedAt: 1 },
        { id: "pl-1", name: "Fast", createdAt: 1, updatedAt: 1 },
      ],
      [],
      [
        { playlistId: "liked-songs", filters: encodeParrotPlaylistFilters({ genre: "x" }) },
        { playlistId: "pl-1", filters: encodeParrotPlaylistFilters({ genre: "x" }) },
      ]
    );
    expect(list.map((p) => [p.id, p.filters ?? null])).toEqual([
      ["liked-songs", null],
      ["pl-1", { genre: "x" }],
    ]);
  });

  it("@req PAR-PL-07 offers a name made of the filters, in the app's language", () => {
    const defs: ParrotSongFieldDef[] = [{ id: "mood", name: "Mood", kind: "choice", choices: ["Happy", "Dark"], position: 0 }, { id: "fav", name: "Favourite", kind: "yesno", choices: [], position: 1 }];
    const en = (key: ParrotShellKey, vars?: Record<string, string>) => SHELL_EN[key].replace(/\{(\w+)\}/g, (_, k: string) => vars?.[k] ?? "");
    const fr = (key: ParrotShellKey, vars?: Record<string, string>) => SHELL_FR[key].replace(/\{(\w+)\}/g, (_, k: string) => vars?.[k] ?? "");
    expect(parrotSmartPlaylistName(SWING_FAST, defs, en)).toBe("Lindy hop · BPM 120–130");
    expect(parrotSmartPlaylistName({ ranges: { bpm: { min: 120 } } }, defs, en)).toBe("BPM ≥ 120");
    expect(parrotSmartPlaylistName({ ranges: { bpm: { max: 90 } } }, defs, en)).toBe("BPM ≤ 90");
    const many = { decade: 1950, liked: true, lyrics: true, lossless: true, picks: { "f:mood": ["Happy", "Dark"] }, yes: { "f:fav": true as const } };
    console.log(T, "names", parrotSmartPlaylistName(many, defs, en), "|", parrotSmartPlaylistName(many, defs, fr));
    expect(parrotSmartPlaylistName(many, defs, en)).toBe("1950s · Liked · With lyrics · Lossless · Happy, Dark · Favourite");
    expect(parrotSmartPlaylistName({}, defs, en)).toBe("");
    expect(parrotSmartPlaylistName({ ranges: { duration: { min: 60, max: 240 } } }, defs, en)).toBe("Length 1:00–4:00");
  });

  it("@req PAR-PL-07 a column click sorts ascending, then descending, then back to newest added", () => {
    expect(parrotSmartPlaylistSortArrow(null)).toBeNull();
    expect(parrotSmartPlaylistSortArrow({ sort: "title" })).toEqual({ field: "title", dir: "asc" });
    expect(parrotSmartPlaylistSortArrow({ sort: "year" })).toEqual({ field: "year", dir: "desc" });
    const first = nextParrotSmartPlaylistSort(null, "bpm");
    const second = nextParrotSmartPlaylistSort(first, "bpm");
    const third = nextParrotSmartPlaylistSort(second, "bpm");
    console.log(T, "column clicks", JSON.stringify([first, second, third]));
    expect(first?.order).toEqual({ field: "bpm", dir: "asc" });
    expect(second?.order).toEqual({ field: "bpm", dir: "desc" });
    expect(third).toBeNull();
    // Another column starts over ascending; a named sort's column continues from its own direction.
    expect(nextParrotSmartPlaylistSort(second, "title")?.order).toEqual({ field: "title", dir: "asc" });
    expect(nextParrotSmartPlaylistSort({ sort: "title" }, "title")?.order).toEqual({ field: "title", dir: "desc" });
    expect(nextParrotSmartPlaylistSort({ sort: "year" }, "year")).toBeNull();
  });
});

/**
 * @test-id PARROT-CORE-PROFILE-SCOPE-001
 * @level unit
 * @why ACCT-SQUAD-02 (Chris 2026-12-03: "the only thing common between profiles is the accessible library and the overal
 *      account language ... Anything else is specific to the profile (last song played, playlists, etc.)"; "custom bpms
 *      and fields that we provide should be shared, but custom fields remain per profile"). Two profiles of one account
 *      share one encrypted library: each must see only its own playlists, Liked songs, tags and fields with their
 *      values, while a title edit or a BPM made by one shows for the other. Deleting a profile takes its things with it;
 *      deleting the main profile hands the library's own slot to the next oldest (ACCT-PROF-02).
 * @covers packages/parrot-core/src/profileScope.ts
 * @covers packages/parrot-core/src/playlists.ts
 * @covers packages/parrot-core/src/tags.ts
 * @covers packages/parrot-core/src/songFields.ts
 * @covers packages/parrot-core/src/songFieldChanges.ts
 * @covers packages/parrot-core/src/manage.ts
 * @req ACCT-SQUAD-02[parrot,parrot-web-player]
 * @req PAR-FIELD-01[parrot,parrot-web-player]
 * @req PAR-FIELD-02[parrot,parrot-web-player]
 * @req PAR-PL-01[parrot,parrot-web-player]
 */
import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { createParrotOp, parrotLibraryMigrationStatements, type ParrotLibraryOp } from "@space/parrot-library-db-definition";
import { viewingScopeFor } from "@space/shared/profileViewing";
import { parrotLibraryStatementsForOps } from "../src/librarySchema";
import {
  MAIN_VIEWING_SCOPE,
  PARROT_LIKED_PLAYLIST_ID,
  parrotOpStatements,
  parrotPlaylistEditOps,
  parrotViewingProfileIds,
  planParrotEdit,
  planParrotProfilePromotion,
  planParrotProfileWipe,
  planParrotSongFieldChanges,
  readParrotPlaylistLibrary,
  readParrotSongFieldLibrary,
  scopeParrotOps,
  type ParrotLibraryQuery,
  type ParrotSongFieldDef,
  type ViewingScope,
} from "../src";

const log = (label: string, payload: unknown) => console.info(`[PARROT-CORE-PROFILE-SCOPE-001] ${label}`, JSON.stringify(payload));

const MAIN = MAIN_VIEWING_SCOPE;
const KID = viewingScopeFor({ id: "kid", isMain: false });
const GUEST = viewingScopeFor({ id: "guest", isMain: false });
const meta = { id: "seed", createdAt: "2026-12-03T00:00:00.000Z" };
let n = 0;
const ctx = { now: 1_764_720_000_000, newId: () => `op-${++n}` };
const ids = { artistId: () => "ar", albumId: () => "al" };

const open = () => {
  const db = new Database(":memory:");
  for (const sql of parrotLibraryMigrationStatements(0)) db.run(sql);
  apply(db, [
    createParrotOp("artist.upsert", { id: "ar", musicId: null, name: "Linnet Park", sortName: "Linnet Park" }, meta),
    createParrotOp(
      "album.upsert",
      { id: "al", title: "Meltway", albumArtistId: "ar", year: 2003, kind: "studio", musicId: null, musicEditionId: null, coverObjectKey: null, coverThumbObjectKey: null, createdAt: 1, tracklist: null },
      meta
    ),
    ...["t1", "t2", "t3"].map((id, i) => createParrotOp("track.upsert", { id, albumId: "al", disc: 1, number: i + 1, title: `Song ${i + 1}`, artistId: "ar", durationMs: 180_000, musicId: null }, meta)),
  ]);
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
const all = (db: Database) => <T,>(sql: string) => db.query(sql).all() as T[];

const mood: ParrotSongFieldDef = { id: "mood", name: "Mood", kind: "choice", choices: ["Calm", "Wild"], position: 0 };

/** What `scope`'s profile sees: its playlists with songs, its tags, its fields with each song's values, every tempo. */
const seen = (db: Database, scope: ViewingScope) => {
  const library = readParrotPlaylistLibrary(all(db), scope);
  const fields = readParrotSongFieldLibrary(all(db), scope);
  return {
    playlists: library.playlists.map((p) => ({ id: p.id, name: p.name, trackIds: p.trackIds, filters: p.filters ?? null })),
    tags: library.tags.map((t) => ({ id: t.id, name: t.name, playlistIds: t.playlistIds })),
    fields: fields.defs.map((def) => `${def.id}:${def.name}:${def.choices.join("|")}`),
    songs: Object.fromEntries([...fields.songs].map(([id, extras]) => [id, extras])),
  };
};

/** Each profile likes a song, makes a playlist with a tag and a self-updating playlist on its own field, the same local ids. */
const seedProfile = async (db: Database, scope: ViewingScope, liked: string, choice: string) => {
  const library = readParrotPlaylistLibrary(all(db), scope);
  apply(
    db,
    parrotPlaylistEditOps(
      library,
      [
        { kind: "like", trackId: liked, liked: true },
        { kind: "create", id: "mix", name: `Mix of ${scope.profileId ?? "main"}`, trackIds: [liked] },
        { kind: "tag", id: "mix", tagId: "fav", name: "Favourites" },
        { kind: "create", id: "smart", name: "Smart", filters: { picks: { "f:mood": [choice] } } },
      ],
      { ...ctx, scope }
    )
  );
  const edit = await planParrotEdit(
    queryOf(db),
    { kind: "track", id: liked, edit: { title: `Song ${liked.slice(1)}`, artist: "Linnet Park", album: "Meltway", number: Number(liked.slice(1)), disc: 1, year: 2003, genre: null }, more: { fields: [mood], values: { mood: JSON.stringify([choice]) } } },
    { ...ctx, ids, scope }
  );
  apply(db, edit.ops);
};

const seedAll = async () => {
  const db = open();
  await seedProfile(db, MAIN, "t1", "Calm");
  await seedProfile(db, KID, "t2", "Wild");
  await seedProfile(db, GUEST, "t3", "Calm");
  return db;
};

describe("what each profile keeps for itself (ACCT-SQUAD-02)", () => {
  it("@req ACCT-SQUAD-02 @req PAR-PL-01 each profile sees only its own playlists, Liked songs and tags, under the same local ids", async () => {
    const db = await seedAll();
    const stored = db.query("SELECT id FROM playlists ORDER BY id").all();
    log("stored playlists", stored);
    expect(stored).toEqual([
      { id: "liked-songs" },
      { id: "mix" },
      { id: "p:guest:liked-songs" },
      { id: "p:guest:mix" },
      { id: "p:guest:smart" },
      { id: "p:kid:liked-songs" },
      { id: "p:kid:mix" },
      { id: "p:kid:smart" },
      { id: "smart" },
    ]);
    for (const [scope, liked, choice] of [
      [MAIN, "t1", "Calm"],
      [KID, "t2", "Wild"],
      [GUEST, "t3", "Calm"],
    ] as const) {
      const view = seen(db, scope);
      log(`seen by ${scope.profileId ?? "main"}`, view);
      expect(view.playlists).toEqual([
        { id: PARROT_LIKED_PLAYLIST_ID, name: "Liked songs", trackIds: [liked], filters: null },
        { id: "mix", name: `Mix of ${scope.profileId ?? "main"}`, trackIds: [liked], filters: null },
        { id: "smart", name: "Smart", trackIds: [], filters: { picks: { "f:mood": [choice] } } },
      ]);
      expect(view.tags).toEqual([{ id: "fav", name: "Favourites", playlistIds: ["mix"] }]);
    }
  });

  it("@req PAR-FIELD-01 @req PAR-FIELD-02 a field and its values are the profile's; a typed BPM is every profile's", async () => {
    const db = await seedAll();
    apply(
      db,
      (await planParrotEdit(queryOf(db), { kind: "track", id: "t1", edit: { title: "Song 1", artist: "Linnet Park", album: "Meltway", number: 1, disc: 1, year: 2003, genre: null }, more: { bpm: 128 } }, { ...ctx, ids, scope: KID })).ops
    );
    const main = seen(db, MAIN);
    const kid = seen(db, KID);
    log("fields", { main: [main.fields, main.songs], kid: [kid.fields, kid.songs] });
    expect(main.fields).toEqual(["mood:Mood:Calm|Wild"]);
    expect(kid.fields).toEqual(["mood:Mood:Calm|Wild"]);
    expect(main.songs.t1).toEqual({ bpm: 128, bpmSource: "user", fields: { mood: ["Calm"] } });
    expect(kid.songs.t1).toEqual({ bpm: 128, bpmSource: "user", fields: {} });
    expect(kid.songs.t2?.fields).toEqual({ mood: ["Wild"] });
    expect(main.songs.t2).toBeUndefined();
  });

  it("@req ACCT-SQUAD-02 a title another profile edits is the one every profile reads", async () => {
    const db = await seedAll();
    const edit = await planParrotEdit(
      queryOf(db),
      { kind: "track", id: "t2", edit: { title: "Dicaprio on a boat", artist: "Linnet Park", album: "Meltway", number: 2, disc: 1, year: 2003, genre: null } },
      { ...ctx, ids, scope: KID }
    );
    log("edit ops", edit.ops.map((op) => [op.type, op.payload]));
    // Nothing describing the song carries the profile's prefix.
    expect(edit.ops.every((op) => !JSON.stringify(op.payload).includes("p:kid:"))).toBe(true);
    apply(db, edit.ops);
    expect(db.query("SELECT title FROM tracks WHERE id = 't2'").get()).toEqual({ title: "Dicaprio on a boat" });
  });

  it("@req PAR-FIELD-01 renaming an option or deleting a field reaches only the profile's own songs and playlists", async () => {
    const db = await seedAll();
    const rename = await planParrotSongFieldChanges(queryOf(db), { changed: [{ ...mood, choices: ["Chill", "Wild"] }], choices: { mood: { Calm: "Chill" } } }, { ...ctx, scope: GUEST });
    log("guest rename ops", rename.map((op) => [op.type, op.payload]));
    expect(rename.map((op) => op.type)).toEqual(["song_field.upsert", "song_field_value.set", "playlist_filters.set"]);
    apply(db, scopeParrotOps(GUEST, rename));
    expect(seen(db, GUEST).songs.t3?.fields).toEqual({ mood: ["Chill"] });
    expect(seen(db, GUEST).playlists.find((p) => p.id === "smart")?.filters).toEqual({ picks: { "f:mood": ["Chill"] } });
    expect(seen(db, MAIN).songs.t1?.fields).toEqual({ mood: ["Calm"] });
    expect(seen(db, MAIN).fields).toEqual(["mood:Mood:Calm|Wild"]);

    const drop = await planParrotSongFieldChanges(queryOf(db), { deleted: ["mood"] }, { ...ctx, scope: KID });
    apply(db, scopeParrotOps(KID, drop));
    expect(seen(db, KID).fields).toEqual([]);
    expect(seen(db, KID).playlists.find((p) => p.id === "smart")?.filters).toEqual({});
    expect(seen(db, MAIN).playlists.find((p) => p.id === "smart")?.filters).toEqual({ picks: { "f:mood": ["Calm"] } });
    expect(seen(db, GUEST).fields).toEqual(["mood:Mood:Chill|Wild"]);
  });

  it("@req ACCT-SQUAD-02 only a profile's own ids take its prefix; the song, its tempo and its lyrics stay the account's", () => {
    const ops = [
      createParrotOp("playlist.upsert", { id: "x", name: "X", createdAt: 1, updatedAt: 1 }, meta),
      createParrotOp("playlist_tags.set", { playlistId: "x", tagIds: ["a", "b"] }, meta),
      createParrotOp("song_field_value.set", { trackId: "t1", fieldId: "mood", value: null }, meta),
      createParrotOp("track_bpm.set", { trackId: "t1", bpm: 90, source: "user" }, meta),
      createParrotOp("lyrics.delete", { trackId: "t1" }, meta),
    ];
    const scoped = scopeParrotOps(KID, ops).map((op) => op.payload);
    log("scoped", scoped);
    expect(scoped).toEqual([
      { id: "p:kid:x", name: "X", createdAt: 1, updatedAt: 1 },
      { playlistId: "p:kid:x", tagIds: ["p:kid:a", "p:kid:b"] },
      { trackId: "t1", fieldId: "p:kid:mood", value: null },
      { trackId: "t1", bpm: 90, source: "user" },
      { trackId: "t1" },
    ]);
    expect(scopeParrotOps(MAIN, ops)).toEqual(ops);
  });
});

describe("a profile deleted (ACCT-PROF-02)", () => {
  it("@req ACCT-SQUAD-02 a deleted profile's playlists, tags and fields leave with it; the others keep theirs", async () => {
    const db = await seedAll();
    expect(await parrotViewingProfileIds(queryOf(db))).toEqual(["guest", "kid"]);
    const wipe = await planParrotProfileWipe(queryOf(db), "kid", ctx);
    log("wipe ops", wipe.map((op) => [op.type, op.payload]));
    apply(db, wipe);
    expect(await parrotViewingProfileIds(queryOf(db))).toEqual(["guest"]);
    expect(seen(db, KID)).toEqual({ playlists: [], tags: [], fields: [], songs: {} });
    expect(db.query("SELECT COUNT(*) AS n FROM playlist_tags WHERE playlist_id LIKE 'p:kid:%'").get()).toEqual({ n: 0 });
    expect(db.query("SELECT COUNT(*) AS n FROM playlist_filters WHERE playlist_id LIKE 'p:kid:%'").get()).toEqual({ n: 0 });
    expect(seen(db, GUEST).playlists.map((p) => p.id)).toEqual([PARROT_LIKED_PLAYLIST_ID, "mix", "smart"]);
    expect(seen(db, MAIN).songs.t1?.fields).toEqual({ mood: ["Calm"] });
  });

  it("@req ACCT-SQUAD-02 the main profile deleted, the next oldest takes the library's own slot with everything it had", async () => {
    const db = await seedAll();
    const before = seen(db, KID);
    const promote = await planParrotProfilePromotion(queryOf(db), "kid", ctx);
    log("promotion ops", promote.map((op) => [op.type, op.payload]));
    apply(db, promote);
    const after = seen(db, MAIN);
    log("new main sees", after);
    expect(after).toEqual(before);
    expect(seen(db, KID)).toEqual({ playlists: [], tags: [], fields: [], songs: {} });
    expect(await parrotViewingProfileIds(queryOf(db))).toEqual(["guest"]);
    expect(seen(db, GUEST).songs.t3?.fields).toEqual({ mood: ["Calm"] });
  });
});

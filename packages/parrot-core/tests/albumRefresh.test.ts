/**
 * @test-id PARROT-CORE-ALBUM-REFRESH-001
 * @level unit (real SQLite library, real op statements and edit planner, fake lookup and publish)
 * @why PAR-LIB-12: "Refresh song list" on an album page looks the album up in our music library and stores its full
 *   song list, so songs the user deleted before the list was kept (or never had) show greyed on the page (PAR-LIB-05).
 *   It must find the right album (its music id, else its exact title and artist, never a namesake), and change only
 *   the song list: the user's own title, year and hand-edit flags stay.
 * @req PAR-LIB-12[parrot]
 */
import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import {
  buildParrotOpStatements,
  createParrotOp,
  parrotLibraryMigrationStatements,
  parseParrotTracklist,
  type ParrotLibraryOp,
} from "@space/parrot-library-db-definition";
import type { MusicAlbum, MusicAlbumsQuery } from "@space/shared/api";
import { findParrotAlbumInMusic, rebaseParrotAlbumSongListOps, refreshParrotAlbumSongList } from "../src/albumRefresh";
import { planParrotDelete, planParrotEdit, type ParrotLibraryQuery } from "../src/manage";
import { albumPageRows } from "../src/missingTracks";

const T = "[PARROT-CORE-ALBUM-REFRESH]";
const phase = (name: string) => console.info(`${T} phase: ${name}`);
const meta = { id: "seed", createdAt: "2026-12-13T00:00:00.000Z" };
const NOW = 1_765_584_000_000;
const RG_MELTWAY = "4e2f2d5b-ef0e-3c3d-8d4b-2a8f0e5c5a10";
const RG_HOLLOW = "4e2f2d5b-ef0e-3c3d-8d4b-2a8f0e5c5a20";
const RG_NAMESAKE = "4e2f2d5b-ef0e-3c3d-8d4b-2a8f0e5c5a77";
const LP = { id: "5e1c0a2d-4b7f-4c3a-9d21-7a6b3c9e0f15", name: "Linnet Park" };

const apply = (db: Database, ops: readonly ParrotLibraryOp[]) =>
  db.transaction(() => {
    for (const op of ops)
      for (const statements of Object.values(buildParrotOpStatements(op)))
        for (const { sql, params } of statements ?? []) db.prepare(sql).run(...(params as never[]));
  })();

const queryOf =
  (db: Database): ParrotLibraryQuery =>
  <Row,>(sql: string, params: readonly (string | number | null)[] = []) =>
    db.prepare(sql).all(...(params as never[])) as Row[];

const album = (id: string, title: string, musicId: string | null, year = 2003) =>
  createParrotOp(
    "album.upsert",
    { id, title, albumArtistId: "ar-lp", year, kind: "studio", musicId, musicEditionId: null, coverObjectKey: `assets/${id}`, coverThumbObjectKey: null, createdAt: 1 },
    meta
  );

const track = (id: string, albumId: string, number: number, title: string) =>
  createParrotOp("track.upsert", { id, albumId, disc: 1, number, title, artistId: "ar-lp", durationMs: 180_000, musicId: `rec-${id}` }, meta);

const MELTWAY: MusicAlbum = {
  id: RG_MELTWAY,
  title: "Meltway",
  year: 2003,
  kind: "Album",
  artist: LP,
  tracks: [
    { disc: 1, number: 1, title: "Forecast", durationMs: 13_000, id: "rec-forecast" },
    { disc: 1, number: 2, title: "Don't Linger", durationMs: 187_000, id: "rec-linger" },
    { disc: 1, number: 3, title: "Nook", durationMs: 185_000, id: "rec-nook" },
    { disc: 1, number: 4, title: "Faintly", durationMs: 162_000, id: "rec-faintly" },
  ],
};

const HOLLOW: MusicAlbum = {
  id: RG_HOLLOW,
  title: "Hollow Signal",
  year: 2000,
  kind: "Album",
  artist: LP,
  tracks: [
    { disc: 1, number: 1, title: "Paperboat", durationMs: 184_000, id: "rec-paperboat" },
    { disc: 1, number: 2, title: "One Step Farther", durationMs: 196_000, id: "rec-farther" },
  ],
};

/**
 * Linnet Park: Meltway (music id known, no stored list: its songs 1 and 4 were deleted before deletes kept the list)
 * and Hollow Signal (no music id, imported as kept-as-is, one song held).
 */
const seed = () => {
  const db = new Database(":memory:");
  db.transaction(() => {
    for (const sql of parrotLibraryMigrationStatements(0)) db.run(sql);
  })();
  apply(db, [
    createParrotOp("artist.upsert", { id: "ar-lp", musicId: null, name: "Linnet Park", sortName: "Linnet Park" }, meta),
    album("al-meltway", "Meltway", RG_MELTWAY),
    track("tr-linger", "al-meltway", 2, "Don't Linger"),
    track("tr-nook", "al-meltway", 3, "Nook"),
    album("al-hollow", "Hollow Signal", null, 2000),
    track("tr-paperboat", "al-hollow", 1, "Paperboat"),
  ]);
  return db;
};

type AlbumState = { title: string; year: number | null; musicId: string | null; tracklist: string | null; edited: number; yearEdited: number };
const albumRow = (db: Database, id: string) =>
  db.prepare("SELECT title, year, music_id AS musicId, tracklist, edited, year_edited AS yearEdited FROM albums WHERE id = ?").get(id) as AlbumState;

const lookup = (answers: MusicAlbum[]) => {
  const asked: MusicAlbumsQuery[] = [];
  return { asked, albums: async (question: MusicAlbumsQuery) => (asked.push(question), { results: answers }) };
};

const run = (db: Database, albumId: string, albums: (q: MusicAlbumsQuery) => Promise<{ results: MusicAlbum[] }>, published: ParrotLibraryOp[][] = []) => {
  let n = 0;
  const logs: string[] = [];
  return {
    logs,
    result: refreshParrotAlbumSongList({
      query: queryOf(db),
      albumId,
      albums,
      publish: async (ops) => (published.push(ops), apply(db, ops), true),
      now: () => NOW,
      newId: () => `op-${++n}`,
      log: (message) => logs.push(message),
    }),
  };
};

describe("refreshParrotAlbumSongList", () => {
  it("stores the found song list on an album whose deleted songs were lost, so they show greyed on its page", async () => {
    phase("seed Meltway with songs 1 and 4 gone and no list");
    const db = seed();
    expect(albumRow(db, "al-meltway").tracklist).toBeNull();
    const ask = lookup([MELTWAY]);
    const published: ParrotLibraryOp[][] = [];
    phase("refresh");
    const { result, logs } = run(db, "al-meltway", ask.albums, published);
    expect(await result).toEqual({ outcome: "refreshed", songs: 4 });
    expect(ask.asked).toEqual([{ artist: "Linnet Park", album: "Meltway", id: RG_MELTWAY, limit: 1 }]);
    expect(published).toHaveLength(1);
    expect(published[0]!.map((op) => op.type)).toEqual(["album.upsert"]);
    const stored = parseParrotTracklist(albumRow(db, "al-meltway").tracklist);
    expect(stored?.map((t) => t.title)).toEqual(["Forecast", "Don't Linger", "Nook", "Faintly"]);
    phase("the page rows: 1 and 4 missing, 2 and 3 owned");
    const owned = db.prepare("SELECT id, disc, number FROM tracks WHERE album_id = 'al-meltway' ORDER BY number").all() as { id: string; disc: number; number: number }[];
    const rows = albumPageRows(owned, stored);
    expect(rows.map((row) => (row.kind === "owned" ? `owned ${row.track.number}` : `missing ${row.listed.number}`))).toEqual([
      "missing 1",
      "owned 2",
      "owned 3",
      "missing 4",
    ]);
    expect(logs).toContain("album refresh: song list stored");
  });

  it("says unchanged and publishes nothing when the stored list already is the found one", async () => {
    const db = seed();
    const published: ParrotLibraryOp[][] = [];
    expect(await run(db, "al-meltway", lookup([MELTWAY]).albums, published).result).toEqual({ outcome: "refreshed", songs: 4 });
    expect(await run(db, "al-meltway", lookup([MELTWAY]).albums, published).result).toEqual({ outcome: "unchanged", songs: 4 });
    expect(published).toHaveLength(1);
  });

  it("replaces a list kept at delete time with the full official list", async () => {
    phase("delete Nook after the fix: the delete keeps a list seeded from the album's own songs");
    const db = seed();
    const del = await planParrotDelete(queryOf(db), { kind: "track", id: "tr-nook" }, { now: NOW, newId: () => "del-1" });
    apply(db, del.ops);
    const kept = parseParrotTracklist(albumRow(db, "al-meltway").tracklist);
    expect(kept?.map((t) => t.number)).toEqual([2, 3]);
    expect(await run(db, "al-meltway", lookup([MELTWAY]).albums).result).toEqual({ outcome: "refreshed", songs: 4 });
    expect(parseParrotTracklist(albumRow(db, "al-meltway").tracklist)?.map((t) => t.number)).toEqual([1, 2, 3, 4]);
  });

  it("finds an album with no music id by its exact title and artist, and keeps the found id", async () => {
    const db = seed();
    const namesake: MusicAlbum = { ...HOLLOW, id: RG_NAMESAKE, artist: { id: "x", name: "Hollow Choir" } };
    const ask = lookup([namesake, { ...HOLLOW, title: "Hollow Signal (Live)", id: "rg-live" }, HOLLOW]);
    expect(await run(db, "al-hollow", ask.albums).result).toEqual({ outcome: "refreshed", songs: 2 });
    expect(ask.asked).toEqual([{ artist: "Linnet Park", album: "Hollow Signal", limit: 5 }]);
    const row = albumRow(db, "al-hollow");
    expect(row.musicId).toBe(RG_HOLLOW);
    expect(parseParrotTracklist(row.tracklist)?.map((t) => t.title)).toEqual(["Paperboat", "One Step Farther"]);
  });

  it("matches titles and artists without regard to case, accents or punctuation, and credits beyond the first", () => {
    const answer: MusicAlbum = { ...HOLLOW, title: "HOLLOW  SIGNAL!", artist: { id: "y", name: "Someone" }, artists: [{ id: "y", name: "Someone" }, { id: "z", name: "Linnét Park" }] };
    expect(findParrotAlbumInMusic({ title: "hollow signal", musicId: null, artistName: "Linnet Park" }, [answer])).toBe(answer);
    expect(findParrotAlbumInMusic({ title: "hollow signals", musicId: null, artistName: "Linnet Park" }, [answer])).toBeNull();
    expect(findParrotAlbumInMusic({ title: "Hollow Signal", musicId: RG_HOLLOW.toUpperCase(), artistName: null }, [HOLLOW])).toBe(HOLLOW);
    expect(findParrotAlbumInMusic({ title: "Hollow Signal", musicId: RG_NAMESAKE, artistName: "Linnet Park" }, [HOLLOW])).toBeNull();
  });

  it("says not found, and changes nothing, for a namesake by another artist or an empty answer", async () => {
    const db = seed();
    const published: ParrotLibraryOp[][] = [];
    const namesake: MusicAlbum = { ...HOLLOW, id: RG_NAMESAKE, artist: { id: "x", name: "Hollow Choir" } };
    expect(await run(db, "al-hollow", lookup([namesake]).albums, published).result).toEqual({ outcome: "not-found", songs: 0 });
    expect(await run(db, "al-meltway", lookup([]).albums, published).result).toEqual({ outcome: "not-found", songs: 0 });
    expect(await run(db, "al-meltway", lookup([{ ...MELTWAY, tracks: [] }]).albums, published).result).toEqual({ outcome: "not-found", songs: 0 });
    expect(await run(db, "al-gone", lookup([MELTWAY]).albums, published).result).toEqual({ outcome: "not-found", songs: 0 });
    expect(published).toEqual([]);
    expect(albumRow(db, "al-hollow").musicId).toBeNull();
  });

  it("replays on a library changed meanwhile: the album's newer row, the found list; nothing for an album deleted since", async () => {
    const db = seed();
    const published: ParrotLibraryOp[][] = [];
    await run(db, "al-meltway", lookup([MELTWAY]).albums, published).result;
    const ops = published[0]!;
    phase("another device renames Meltway, then deletes it");
    const other = seed();
    const edit = await planParrotEdit(
      queryOf(other),
      { kind: "album", id: "al-meltway", edit: { title: "Meltway (other device)", albumArtist: "Linnet Park", year: 2003, genre: null } },
      { now: NOW, newId: () => "edit-o", ids: { artistId: () => "ar-lp", albumId: () => "al-meltway" } }
    );
    apply(other, edit.ops);
    const rebased = await rebaseParrotAlbumSongListOps(queryOf(other), ops);
    apply(other, rebased);
    const row = albumRow(other, "al-meltway");
    expect(row.title).toBe("Meltway (other device)");
    expect(parseParrotTracklist(row.tracklist)).toHaveLength(4);
    apply(other, (await planParrotDelete(queryOf(other), { kind: "album", id: "al-meltway" }, { now: NOW, newId: () => "del-o" })).ops);
    expect(await rebaseParrotAlbumSongListOps(queryOf(other), ops)).toEqual([]);
  });

  it("says failed when the lookup throws or the library refuses the change", async () => {
    const db = seed();
    const down = run(db, "al-meltway", async () => {
      throw new Error("503");
    });
    expect(await down.result).toEqual({ outcome: "failed", songs: 0 });
    expect(down.logs).toContain("album refresh: lookup failed");
    const refused = await refreshParrotAlbumSongList({
      query: queryOf(db),
      albumId: "al-meltway",
      albums: lookup([MELTWAY]).albums,
      publish: async () => false,
      now: () => NOW,
      newId: () => "op",
    });
    expect(refused).toEqual({ outcome: "failed", songs: 4 });
    expect(albumRow(db, "al-meltway").tracklist).toBeNull();
  });

  it("keeps the user's own title, year and hand-edit flags", async () => {
    phase("Chris renames Meltway and sets its year by hand");
    const db = seed();
    const edit = await planParrotEdit(
      queryOf(db),
      { kind: "album", id: "al-meltway", edit: { title: "Meltway (my rip)", albumArtist: "Linnet Park", year: 2004, genre: null } },
      { now: NOW, newId: () => "edit-1", ids: { artistId: () => "ar-lp", albumId: () => "al-meltway" } }
    );
    apply(db, edit.ops);
    const before = albumRow(db, "al-meltway");
    expect(before.edited).toBe(1);
    const ask = lookup([MELTWAY]);
    expect(await run(db, "al-meltway", ask.albums).result).toEqual({ outcome: "refreshed", songs: 4 });
    expect(ask.asked[0]).toMatchObject({ album: "Meltway (my rip)", id: RG_MELTWAY });
    const after = albumRow(db, "al-meltway");
    expect({ title: after.title, year: after.year, edited: after.edited, yearEdited: after.yearEdited }).toEqual({
      title: before.title,
      year: before.year,
      edited: before.edited,
      yearEdited: before.yearEdited,
    });
    expect(parseParrotTracklist(after.tracklist)).toHaveLength(4);
  });
});

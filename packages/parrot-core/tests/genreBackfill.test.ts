/**
 * @test-id PARROT-CORE-GENRE-BACKFILL-001
 * @level unit (real SQLite library, fake lookup, publish and device memory)
 * @why PAR-GENRE-01: albums imported before the catalog's votes (or tagged only "Music") hold no genre; the desktop
 *   fills them in the background from our metadata service, by id else by a strict artist and title match, through the
 *   library's normal save. It never touches a genre the user set or a real file genre, gives the album's songs that hold
 *   only a placeholder the same text, and does not ask again an album answered with nothing until a new copy lands.
 * @req PAR-GENRE-01[parrot]
 */
import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { buildParrotOpStatements, createParrotOp, parrotLibraryMigrationStatements, type ParrotLibraryOp } from "@space/parrot-library-db-definition";
import type { MusicAlbum, MusicAlbumsQuery, MusicGenre } from "@space/shared/api";
import {
  rebaseParrotGenreBackfillOps,
  runParrotGenreBackfill,
  type ParrotGenreBackfillArgs,
  type ParrotGenreBackfillMemory,
} from "../src/genreBackfill";
import { buildParrotGenreIndex } from "../src/genres";
import type { ParrotLibraryQuery } from "../src/manage";

const T = "[PARROT-CORE-GENRE-BACKFILL]";
const phase = (name: string) => console.info(`${T} phase: ${name}`);
const meta = { id: "seed", createdAt: "2026-11-10T00:00:00.000Z" };
const NOW = 1_764_547_200_000;
const RG_HT = "0a7e3c1e-0000-4000-8000-0000000000a1";
const RG_NO_VOTES = "0a7e3c1e-0000-4000-8000-0000000000b2";
const RG_FAILS = "0a7e3c1e-0000-4000-8000-0000000000c3";
const V1 = "20261128-002205";
const V2 = "20261205-002205";

const genre = (name: string, parents: string[] = []): MusicGenre => ({ name, otherNames: [], parents });
const catalog = (version: string) => ({
  version,
  genres: [genre("rock"), genre("metal", ["rock"]), genre("nu metal", ["metal"]), genre("alternative metal", ["metal"]), genre("alternative rock", ["rock"]), genre("electronic"), genre("synthwave", ["electronic"])],
});
const INDEX = buildParrotGenreIndex(catalog(V1));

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

const album = (id: string, title: string, artistId: string, musicId: string | null, extra: { genre?: string | null; genreEdited?: boolean } = {}) =>
  createParrotOp("album.upsert", { id, title, albumArtistId: artistId, year: 2000, kind: "studio", musicId, musicEditionId: null, coverObjectKey: null, coverThumbObjectKey: null, createdAt: 1, ...extra }, meta);

const track = (id: string, albumId: string, number: number, extra: { genre?: string | null; genreEdited?: boolean } = {}) =>
  createParrotOp("track.upsert", { id, albumId, disc: 1, number, title: `Song ${id}`, artistId: "ar-lp", durationMs: 180_000, musicId: null, ...extra }, meta);

/**
 * Linnet Park's Hybrid Signal ("Music", by id, voted), Café Tacvba's Ré (no genre, no id, found by name), Paper Hollow
 * (no id, the lookup answers another album), Quiet Room (by id, nobody voted), Broken Wire (by id, the lookup fails),
 * an album whose genre the user emptied, and one tagged Synthwave.
 */
const seed = () => {
  const db = new Database(":memory:");
  db.transaction(() => {
    for (const sql of parrotLibraryMigrationStatements(0)) db.run(sql);
  })();
  apply(db, [
    createParrotOp("artist.upsert", { id: "ar-lp", musicId: null, name: "Linnet Park", sortName: "Linnet Park" }, meta),
    createParrotOp("artist.upsert", { id: "ar-ct", musicId: null, name: "Café Tacvba", sortName: "Café Tacvba" }, meta),
    album("al-ht", "Hybrid Signal", "ar-lp", RG_HT, { genre: "Music" }),
    track("tr-ht-music", "al-ht", 1, { genre: "Music" }),
    track("tr-ht-null", "al-ht", 2),
    track("tr-ht-own", "al-ht", 3, { genre: "Industrial" }),
    track("tr-ht-mine", "al-ht", 4, { genre: "Music", genreEdited: true }),
    album("al-re", "Ré", "ar-ct", null),
    track("tr-re", "al-re", 1, { genre: "" }),
    album("al-paper", "Paper Hollow", "ar-lp", null),
    album("al-quiet", "Quiet Room", "ar-lp", RG_NO_VOTES),
    album("al-broken", "Broken Wire", "ar-lp", RG_FAILS),
    album("al-mine", "Emptied By Me", "ar-lp", RG_HT, { genre: null, genreEdited: true }),
    album("al-synth", "Night Drive", "ar-lp", RG_HT, { genre: "Synthwave" }),
  ]);
  return db;
};

const answer = (id: string | null, title: string, artist: string, genres?: string[]): MusicAlbum => ({
  id,
  title,
  year: 2000,
  kind: "Album",
  artist: { id: null, name: artist },
  tracks: [],
  ...(genres ? { genres } : {}),
});

/** What the metadata service answers, by id or by album title. */
const lookup = (question: MusicAlbumsQuery): MusicAlbum[] => {
  if (question.id === RG_HT) return [answer(RG_HT, "Hybrid Signal", "Linnet Park", ["nu metal", "alternative metal", "alternative rock"])];
  if (question.id === RG_NO_VOTES) return [answer(RG_NO_VOTES, "Quiet Room", "Linnet Park")];
  if (question.id === RG_FAILS) throw new Error("metadata 500");
  if (question.album === "Ré") return [answer("rg-re", "RE", "Cafe Tacuba", ["rock"]), answer("rg-re2", "Re!", "Café Tacvba", ["alternative rock"])];
  if (question.album === "Paper Hollow") return [answer("rg-other", "Paper Hollow (Live)", "Linnet Park", ["rock"])];
  return [];
};

const memoryOf = (initial: ParrotGenreBackfillMemory) => {
  let state = initial;
  return { current: () => state, memory: { read: () => state, write: (next: ParrotGenreBackfillMemory) => void (state = next) } };
};

const harness = (db: Database, initial: ParrotGenreBackfillMemory, overrides: Partial<ParrotGenreBackfillArgs> = {}) => {
  const looked: MusicAlbumsQuery[] = [];
  const published: ParrotLibraryOp[][] = [];
  const memory = memoryOf(initial);
  let n = 0;
  const args: ParrotGenreBackfillArgs = {
    query: () => queryOf(db),
    index: INDEX,
    albums: async (question) => (looked.push(question), { results: lookup(question) }),
    publish: async (ops) => (published.push(ops), apply(db, ops), true),
    memory: memory.memory,
    onError: () => ({ kind: "skip" }),
    now: () => NOW,
    newId: () => `op-${++n}`,
    sleep: async () => undefined,
    log: (line) => console.info(T, "[genres] backfill", line),
    ...overrides,
  };
  return { args, looked, published, memory };
};

const albumGenre = (db: Database, id: string) => (db.prepare("SELECT genre, genre_edited AS edited FROM albums WHERE id = ?").get(id) as { genre: string | null; edited: number });
const trackGenre = (db: Database, id: string) => (db.prepare("SELECT genre, genre_edited AS edited FROM tracks WHERE id = ?").get(id) as { genre: string | null; edited: number });

describe("runParrotGenreBackfill", () => {
  it("fills albums with no genre from the votes, by id else by a strict name match, and leaves the rest alone", async () => {
    const db = seed();
    const h = harness(db, { version: null, tried: [] });
    phase("first pass");
    const report = await runParrotGenreBackfill(h.args);
    console.info(T, "report", JSON.stringify(report), "looked", JSON.stringify(h.looked));

    phase("only the albums with no genre the user did not set are asked; by id when they hold one");
    expect(h.looked.map((q) => [q.album, q.id ?? null])).toEqual([
      ["Broken Wire", RG_FAILS],
      ["Hybrid Signal", RG_HT],
      ["Paper Hollow", null],
      ["Quiet Room", RG_NO_VOTES],
      ["Ré", null],
    ]);
    expect(report).toEqual({ candidates: 5, filled: 2, songsFilled: 2, noVotes: 1, noMatch: 1, skipped: 0, failed: 1, stopped: false });

    phase("Hybrid Signal takes its three votes, not marked as the user's");
    expect(albumGenre(db, "al-ht")).toEqual({ genre: "Nu metal; Alternative metal; Alternative rock", edited: 0 });
    phase("its song tagged only 'Music' takes the album's text; the others keep theirs");
    expect(trackGenre(db, "tr-ht-music")).toEqual({ genre: "Nu metal; Alternative metal; Alternative rock", edited: 0 });
    expect(trackGenre(db, "tr-ht-null")).toEqual({ genre: null, edited: 0 });
    expect(trackGenre(db, "tr-ht-own")).toEqual({ genre: "Industrial", edited: 0 });
    expect(trackGenre(db, "tr-ht-mine")).toEqual({ genre: "Music", edited: 1 });

    phase("Ré matches 'Re!' by Café Tacvba (case, accents, punctuation), not 'RE' by another artist");
    expect(albumGenre(db, "al-re").genre).toBe("Alternative rock");
    expect(trackGenre(db, "tr-re").genre).toBe("Alternative rock");

    phase("no match, no votes, a failure, the user's emptied genre and a real file genre stay as they were");
    expect(albumGenre(db, "al-paper").genre).toBeNull();
    expect(albumGenre(db, "al-quiet").genre).toBeNull();
    expect(albumGenre(db, "al-broken").genre).toBeNull();
    expect(albumGenre(db, "al-mine")).toEqual({ genre: null, edited: 1 });
    expect(albumGenre(db, "al-synth").genre).toBe("Synthwave");

    phase("the albums answered with nothing are remembered with the copy; the failed one is not");
    expect(h.memory.current()).toEqual({ version: V1, tried: ["al-paper", "al-quiet"] });
    expect(h.published.length).toBe(1);
  });

  it("asks again only the failed albums, then everything answered with nothing once a new copy lands", async () => {
    const db = seed();
    const first = harness(db, { version: null, tried: [] });
    await runParrotGenreBackfill(first.args);

    phase("next pass, same copy: only the failed album is asked");
    const again = harness(db, first.memory.current());
    const report = await runParrotGenreBackfill(again.args);
    console.info(T, "second report", JSON.stringify(report));
    expect(again.looked.map((q) => q.album)).toEqual(["Broken Wire"]);
    expect(report).toMatchObject({ candidates: 1, skipped: 2, failed: 1, filled: 0 });

    phase("a new copy: the albums answered with nothing are asked again");
    const fresh = harness(db, again.memory.current(), { index: buildParrotGenreIndex(catalog(V2)) });
    await runParrotGenreBackfill(fresh.args);
    expect(fresh.looked.map((q) => q.album)).toEqual(["Broken Wire", "Paper Hollow", "Quiet Room"]);
    expect(fresh.memory.current()).toEqual({ version: V2, tried: ["al-paper", "al-quiet"] });
  });

  it("stops before asking when signed out or below the ticket floor, and publishes in batches", async () => {
    const db = seed();
    phase("aborted");
    const controller = new AbortController();
    controller.abort();
    const aborted = harness(db, { version: null, tried: [] }, { signal: controller.signal });
    expect((await runParrotGenreBackfill(aborted.args)).stopped).toBe(true);
    expect(aborted.looked).toEqual([]);

    phase("below the ticket floor");
    const poor = harness(db, { version: null, tried: [] }, { canSpend: () => false });
    expect((await runParrotGenreBackfill(poor.args)).stopped).toBe(true);
    expect(poor.looked).toEqual([]);

    phase("a batch of one album per publish");
    const batched = harness(db, { version: null, tried: [] }, { batchSize: 1 });
    await runParrotGenreBackfill(batched.args);
    expect(batched.published.map((ops) => ops.map((op) => op.type))).toEqual([["album.upsert", "track.upsert"], ["album.upsert", "track.upsert"]]);
  });
});

describe("rebaseParrotGenreBackfillOps", () => {
  it("drops an album the user gave a genre meanwhile and a song given a genre meanwhile", async () => {
    const db = seed();
    const h = harness(db, { version: null, tried: [] }, { publish: async (ops) => (h.published.push(ops), true) });
    await runParrotGenreBackfill(h.args);
    const ops = h.published.flat();
    expect(ops.length).toBe(4);

    phase("another device: the user sets Ré's genre, and Hybrid Signal's first song gets a real file genre");
    apply(db, [album("al-re", "Ré", "ar-ct", null, { genre: "Bolero", genreEdited: true }), track("tr-ht-music", "al-ht", 1, { genre: "Industrial" })]);

    const rebased = await rebaseParrotGenreBackfillOps(queryOf(db), ops, INDEX);
    const kinds = rebased.map((op) => [op.type, "id" in op.payload ? op.payload.id : null]);
    console.info(T, "rebased", JSON.stringify(kinds));
    expect(kinds).toEqual([["album.upsert", "al-ht"]]);
    apply(db, rebased);
    expect(albumGenre(db, "al-ht").genre).toBe("Nu metal; Alternative metal; Alternative rock");
    expect(albumGenre(db, "al-re")).toEqual({ genre: "Bolero", edited: 1 });
    expect(trackGenre(db, "tr-ht-music").genre).toBe("Industrial");
  });
});

/**
 * @test-id PARROT-LEFTOVERS-001
 * @level unit
 * @bugfix @regression-proof
 *
 * Why this exists: pieces left by an import cut short or a failed delete stayed in the account for good, taking up the
 * plan. The clean-up may only delete what the current library proves unused: a song's piece deleted by mistake is gone.
 */
import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { buildParrotOpStatements, createParrotOp, parrotLibraryMigrationStatements, type ParrotLibraryOp } from "@space/parrot-library-db-definition";
import { buildMediaObjectKey } from "@space/shared/storagePlacement";
import { deleteParrotLeftovers, parrotKeysInUse } from "../src/leftovers";
import { parrotLibraryStatementsForOps } from "../src/librarySchema";
import type { ParrotLibraryQuery } from "../src/manage";

const T = "[PARROT-LEFTOVERS]";
const NOW = Date.parse("2026-12-23T12:00:00.000Z");
const daysAgo = (days: number) => new Date(NOW - days * 24 * 60 * 60 * 1000).toISOString();
const meta = { id: "seed", createdAt: "2026-12-01T00:00:00.000Z" };
const IN_LIBRARY = "11111111-1111-4111-8111-111111111111";
const CUT_SHORT = "22222222-2222-4222-8222-222222222222";
const RUNNING = "33333333-3333-4333-8333-333333333333";
const songKeys = [0, 1].map((idx) => buildMediaObjectKey(IN_LIBRARY, `nook/${idx}`));
const tagsKey = buildMediaObjectKey(IN_LIBRARY, "nook/tags");
const PICTURES = ["assets/cover", "assets/cover-thumb", "assets/photo", "assets/photo-thumb"];
const USED = [...songKeys, tagsKey, ...PICTURES];

const apply = (db: Database, ops: readonly ParrotLibraryOp[]) =>
  db.transaction(() => {
    const version = db.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version ?? 0;
    for (const sql of parrotLibraryStatementsForOps(version, ops)) db.run(sql);
    for (const op of ops)
      for (const statements of Object.values(buildParrotOpStatements(op)))
        for (const { sql, params } of statements ?? []) db.prepare(sql).run(...(params as never[]));
  })();

/** Linkin Park's Meteora with one song, its cover and the artist's photo; `split` stores the song's tags apart. */
const library = (split = true): ParrotLibraryQuery => {
  const db = new Database(":memory:");
  db.transaction(() => {
    for (const sql of parrotLibraryMigrationStatements(0)) db.run(sql);
  })();
  apply(db, [
    createParrotOp("artist.upsert", { id: "ar", musicId: null, name: "Linkin Park", sortName: "Linkin Park", pictureObjectKey: PICTURES[2]!, pictureThumbObjectKey: PICTURES[3]! }, meta),
    createParrotOp("album.upsert", { id: "al", title: "Meteora", albumArtistId: "ar", year: 2003, kind: "studio", musicId: null, musicEditionId: null, coverObjectKey: PICTURES[0]!, coverThumbObjectKey: PICTURES[1]!, createdAt: 1 }, meta),
    createParrotOp("track.upsert", { id: "nook", albumId: "al", disc: 1, number: 1, title: "Numb", artistId: "ar", durationMs: 1000, musicId: null }, meta),
    createParrotOp(
      "track_file.upsert",
      {
        file: { id: "tf", trackId: "nook", codec: "mp3", container: "mp3", mime: "audio/mpeg", lossless: false, bitrateKbps: 320, sampleRate: 44100, sizeBytes: 10, lightCopy: false, createdAt: 1, ...(split ? { headerBytes: 2, sourceSizeBytes: 12, tagsObjectKey: tagsKey } : {}) },
        chunks: songKeys.map((objectKey, idx) => ({ idx, objectKey, plainOffset: idx * 5, plainSize: 5 })),
      },
      meta
    ),
  ]);
  return (sql, params = []) => db.prepare(sql).all(...(params as never[])) as never[];
};

const world = (over: Partial<Parameters<typeof deleteParrotLeftovers>[0]> = {}, extra: { key: string; updatedAt: string | null }[] = []) => {
  const removed: string[] = [];
  const stored = [...USED.map((key) => ({ key, updatedAt: daysAgo(90) })), ...extra];
  const run = () =>
    deleteParrotLeftovers({
      listStored: async () => stored,
      serverVersion: async () => 7,
      openVersion: () => 7,
      query: library(),
      remove: async (keys) => void removed.push(...keys),
      now: () => NOW,
      ...over,
    });
  return { run, removed };
};
const OLD_LEFTOVERS = [buildMediaObjectKey(CUT_SHORT, "faint/0"), buildMediaObjectKey(CUT_SHORT, "faint/1"), "assets/old-cover"];
const oldLeftovers = OLD_LEFTOVERS.map((key) => ({ key, updatedAt: daysAgo(8) }));

describe("deleteParrotLeftovers", () => {
  // @req STOR-PLACE-06[parrot]
  it("deletes only the old pieces nothing uses, and keeps every song, tag, cover and photo", async () => {
    const { run, removed } = world({}, [
      ...oldLeftovers,
      { key: "assets/new-cover", updatedAt: daysAgo(6) },
      { key: "assets/unknown-age", updatedAt: null },
      { key: "library/ops/1", updatedAt: daysAgo(90) },
    ]);
    const report = await run();
    console.info(T, "old leftovers", { report, removed });
    expect(removed.sort()).toEqual([...OLD_LEFTOVERS].sort());
    expect(report).toEqual({ stored: USED.length + 6, deleted: 3, protectedCount: 2 });
  });

  // @req STOR-PLACE-06[parrot]
  it("keeps every piece of a song still uploading, even its oldest ones", async () => {
    const { run, removed } = world({}, [
      { key: buildMediaObjectKey(RUNNING, "faint/0"), updatedAt: daysAgo(20) },
      { key: buildMediaObjectKey(RUNNING, "faint/1"), updatedAt: daysAgo(1) },
    ]);
    const report = await run();
    console.info(T, "still uploading", { report, removed });
    expect(removed).toEqual([]);
    expect(report?.protectedCount).toBe(2);
  });

  // @req STOR-PLACE-06[parrot]
  it("deletes nothing when the library is not open, not the server's current one, or replaced while it is read", async () => {
    let reads = 0;
    const cases = {
      "not open": { openVersion: () => null },
      "server is newer": { serverVersion: async () => 8 },
      "replaced meanwhile": { openVersion: () => (reads++ === 0 ? 7 : 8) },
    };
    for (const [name, over] of Object.entries(cases)) {
      const { run, removed } = world(over, oldLeftovers);
      const report = await run();
      console.info(T, name, { report, removed });
      expect(report).toBeNull();
      expect(removed).toEqual([]);
    }
  });

  // @req STOR-PLACE-06[parrot]
  it("deletes nothing when any part of the library cannot be read", async () => {
    const whole = library();
    for (const table of ["track_file_chunks", "track_files", "albums", "artists"]) {
      const query: ParrotLibraryQuery = (sql, params) => {
        if (sql.endsWith(`FROM ${table}`)) throw new Error(`${table} unreadable`);
        return whole(sql, params);
      };
      const { run, removed } = world({ query }, oldLeftovers);
      const failure = await run().then(() => null, (error: Error) => error.message);
      console.info(T, "unreadable", { table, failure, removed });
      expect(failure).toBe(`${table} unreadable`);
      expect(removed).toEqual([]);
    }
  });

  it("reads a library that never stored tags apart", async () => {
    const inUse = await parrotKeysInUse(library(false));
    console.info(T, "whole originals", [...inUse]);
    expect([...inUse].sort()).toEqual([...songKeys, ...PICTURES].sort());
  });
});

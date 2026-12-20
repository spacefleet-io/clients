/**
 * @test-id LIB-SUBTITLE-PIECES-001
 * @level integration (real LibraryDb + bun:sqlite)
 *
 * PLAY-TRACK-10: every stored subtitle track gets an index of 5-minute pieces. This pins, on the real LibraryDb:
 *   1. `listSubtitlePieceCandidates` lists every stored track with no index, or an index cut from another file;
 *   2. `setSubtitlePieces` stores the index only while the row still holds the file it was cut from;
 *   3. `getMediaDetails` and the queued `media.upsert` carry the index, and the op replays it into a fresh library;
 *   4. the piece objects belong to the media (its storage keys), stale index included.
 *
 * @req PLAY-TRACK-10[runtime]
 */
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { ensureLibrarySchema, type SqliteDb } from "@space/library-db-definition/migrations";
import { buildOpStatements, isV3MediaUpsert } from "@space/library-db-definition/ops";
import type { LibraryOp } from "@space/shared/libraryOps";
import type { SubtitlePieces } from "@space/shared/subtitlePieces";
import { LibraryDb } from "../src/libraryDb";

const TAG = "[LIB-SUBTITLE-PIECES-001]";
let root = "";

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "sf-subtitle-pieces-"));
  process.env.SF_USER_DATA_PATH = root;
  console.info(`${TAG} setup root=${root}`);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  delete process.env.SF_USER_DATA_PATH;
});

const MOVIE = {
  id: 78_001,
  type: "movie" as const,
  title: "Subtitle Pieces Movie",
  originalTitle: null,
  originalLanguage: "en",
  overview: "",
  year: "2026",
  rating: null,
  posterPath: null,
  backdropPath: null,
  genres: [],
  cast: [],
  trailers: [],
  totalEpisodes: null,
  seasons: [],
  episodes: [],
};

const PLACEMENT = "media/0123456789abcdef0123456789abcdef";
const keyOf = (id: string, format: string) => `${PLACEMENT}/subtitles/${id}.${format}`;

const addTrack = (db: LibraryDb, mediaId: string, id: string, language: string, format: string) =>
  db.addSubtitleTrackWithObject({
    id,
    mediaId,
    fileId: "file-1",
    season: null,
    episode: null,
    language,
    label: `${language} (${format})`,
    objectKey: keyOf(id, format),
    format,
    isDefault: language === "en",
    source: "upload",
  });

const indexFor = (sourceKey: string, format: SubtitlePieces["format"], indices: number[]): SubtitlePieces => ({
  version: 1,
  pieceSeconds: 300,
  sourceKey,
  format,
  pieces: indices.map((index) => ({ index, objectKey: `${PLACEMENT}/subtitle-pieces/${index}-${sourceKey.split("/").at(-1)}`, sizeBytes: 100 + index })),
});

describe("subtitle piece index rows (PLAY-TRACK-10)", () => {
  it("lists tracks still owed pieces and stores an index only for the file it was cut from", async () => {
    const db = await LibraryDb.openLocal("token", "key");
    db.setSyncEnabled(false);
    try {
      const mediaId = await db.addMediaFromCatalog(MOVIE);
      await addTrack(db, mediaId, "sub-en", "en", "srt");
      await addTrack(db, mediaId, "sub-fr", "fr", "SUP");
      await addTrack(db, mediaId, "sub-de", "de", "mkv");

      const before = db.listSubtitlePieceCandidates({ limit: 50 });
      console.info(`${TAG} phase=list-before ${JSON.stringify(before)}`);
      expect(before.map((row) => row.id).sort()).toEqual(["sub-de", "sub-en", "sub-fr"]);
      expect(before.find((row) => row.id === "sub-fr")).toEqual({
        id: "sub-fr",
        mediaId,
        language: "fr",
        objectKey: keyOf("sub-fr", "SUP"),
        format: "sup",
      });
      expect(db.listSubtitlePieceCandidates({ limit: 1 })).toHaveLength(1);

      const enIndex = indexFor(keyOf("sub-en", "srt"), "srt", [0, 2]);
      const stored = db.setSubtitlePieces({ subtitleId: "sub-en", pieces: enIndex });
      const wrongFile = db.setSubtitlePieces({ subtitleId: "sub-fr", pieces: indexFor("media/other.sup", "sup", [0]) });
      const missing = db.setSubtitlePieces({ subtitleId: "nope", pieces: enIndex });
      // An empty index is valid: a track with nothing on screen is never cut again.
      const empty = db.setSubtitlePieces({ subtitleId: "sub-de", pieces: indexFor(keyOf("sub-de", "mkv"), "mkv", []) });
      console.info(`${TAG} phase=set stored=${JSON.stringify(stored)} wrongFile=${JSON.stringify(wrongFile)} missing=${JSON.stringify(missing)} empty=${JSON.stringify(empty)}`);
      expect(stored).toEqual({ stored: true, reason: null });
      expect(wrongFile).toEqual({ stored: false, reason: "object_changed" });
      expect(missing).toEqual({ stored: false, reason: "row_missing" });
      expect(empty).toEqual({ stored: true, reason: null });
      expect(db.listSubtitlePieceCandidates({ limit: 50 }).map((row) => row.id)).toEqual(["sub-fr"]);

      const tracks = db.getMediaDetails(mediaId)?.subtitleTracks ?? [];
      expect(tracks.find((track) => track.id === "sub-en")?.pieces).toEqual(enIndex);
      // No current index → the field is absent, never null (an upsert never clears another device's index).
      expect("pieces" in (tracks.find((track) => track.id === "sub-fr") ?? {})).toBe(false);

      // The row now holds another file: its index is stale, the track is owed pieces again, and the stale pieces
      // still belong to the media until they are collected.
      // Test seam: the private playback handle; no public method swaps a row's file in place.
      const internals = db as unknown as { playbackSqlite: Database };
      internals.playbackSqlite.prepare("UPDATE media_subtitles SET object_key = ? WHERE id = ?;").run(keyOf("sub-en-v2", "srt"), "sub-en");
      const after = db.listSubtitlePieceCandidates({ limit: 50 }).map((row) => row.id).sort();
      const detailsAfter = db.getMediaDetails(mediaId)?.subtitleTracks.find((track) => track.id === "sub-en");
      const storageKeys = db.getMediaObjectKeys(mediaId);
      console.info(`${TAG} phase=stale after=${JSON.stringify(after)} keys=${JSON.stringify(storageKeys)}`);
      expect(after).toEqual(["sub-en", "sub-fr"]);
      expect(detailsAfter?.pieces).toBeUndefined();
      for (const piece of enIndex.pieces) expect(storageKeys).toContain(piece.objectKey);
    } finally {
      db.close();
    }
  });

  it("the queued media.upsert carries the index and replays it into a fresh library", async () => {
    const db = await LibraryDb.openLocal("token", "key");
    try {
      db.setSyncEnabled(true);
      const mediaId = await db.addMediaFromCatalog(MOVIE);
      await addTrack(db, mediaId, "sub-it", "it", "srt");
      const index = indexFor(keyOf("sub-it", "srt"), "srt", [0, 1]);
      db.setSubtitlePieces({ subtitleId: "sub-it", pieces: index });
      // Test seam: the op queue the sync uploads (PendingOp rows are LibraryOps on the wire).
      const ops = (db as unknown as { pendingOps: LibraryOp[] }).pendingOps;
      const upserts = ops.filter((op) => op.type === "media.upsert");
      const last = upserts[upserts.length - 1];
      expect(last?.type === "media.upsert" && isV3MediaUpsert(last)).toBe(true);
      if (last?.type !== "media.upsert" || !isV3MediaUpsert(last)) return;
      expect(last.payload.details.subtitleTracks.find((track) => track.id === "sub-it")?.pieces).toEqual(index);

      const fresh = new Database(":memory:");
      ensureLibrarySchema(fresh as unknown as SqliteDb, "playback");
      let seq = 0;
      for (const statement of buildOpStatements(last, () => `gen-${++seq}`).playback ?? []) {
        fresh.prepare(statement.sql).run(...(statement.params as Array<string | number | null>));
      }
      const replayed = fresh.prepare("SELECT id, pieces FROM media_subtitles WHERE id = 'sub-it';").get() as { id: string; pieces: string | null };
      console.info(`${TAG} phase=replay ${JSON.stringify(replayed)}`);
      fresh.close();
      expect(JSON.parse(replayed.pieces ?? "null")).toEqual(index);
    } finally {
      db.close();
    }
  });
});

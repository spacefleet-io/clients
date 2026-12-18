/**
 * @req PLAY-SUBGET-14[badger-desktop]
 * @req LIB-FMT-02[ci]
 *
 * Desktop metadata step 5 on a library in the old format (`media_files` without `frame_rate`): the column is added,
 * every file is kept and reads as unknown (no backfill). Then a file linked with a frame rate reads it back through
 * `getMediaDetails`, which is what the subtitle ranking reads.
 */
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { desktopMetadataMigrations } from "../src/desktopMigrations";
import { LibraryDb } from "../src/libraryDb";
import type { SqliteDb } from "@space/library-db-definition/migrations";

const log = (phase: string, data: unknown) => console.info(`[frame-rate-upgrade] ${phase}`, JSON.stringify(data));
const asDb = (db: Database) => db as unknown as SqliteDb;

describe("desktop metadata step 5: media_files.frame_rate", () => {
  it("PLAY-SUBGET-14 adds the column and keeps every file, once", () => {
    const metadata = new Database(":memory:");
    metadata.exec(`CREATE TABLE media_files (
      id TEXT PRIMARY KEY, media_id TEXT NOT NULL, filename TEXT NOT NULL, season INTEGER, episode INTEGER,
      added_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'local', template_id TEXT, edition_id TEXT, content_sha256 TEXT,
      original_size_bytes INTEGER)`);
    metadata
      .prepare("INSERT INTO media_files (id, media_id, filename, added_at, original_size_bytes) VALUES (?, ?, ?, ?, ?)")
      .run("f-sintel", "sintel", "Sintel.mkv", "2026-01-01T00:00:00.000Z", 3_000_000);
    const step = desktopMetadataMigrations.find((migration) => migration.version === 5)!;
    log("phase.migrate", { description: step?.description ?? null });
    expect(step.description).toBe("media_files_frame_rate");
    step.up(asDb(metadata));
    step.up(asDb(metadata));
    const columns = (metadata.prepare("PRAGMA table_info(media_files)").all() as Array<{ name: string }>).map((c) => c.name);
    const files = metadata.prepare("SELECT id, original_size_bytes, frame_rate FROM media_files").all();
    log("phase.after", { columns, files });
    expect(columns.filter((c) => c === "frame_rate")).toEqual(["frame_rate"]);
    expect(files).toEqual([{ id: "f-sintel", original_size_bytes: 3_000_000, frame_rate: null }]);
  });
});

describe("media_files.frame_rate round trip", () => {
  let root = "";
  let originalFetch: typeof globalThis.fetch | null = null;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "sf-frame-rate-"));
    process.env.SF_USER_DATA_PATH = root;
    originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => new Response("{}", { status: 503 })) as unknown as typeof globalThis.fetch;
  });
  afterEach(() => {
    if (originalFetch) globalThis.fetch = originalFetch;
    rmSync(root, { recursive: true, force: true });
    delete process.env.SF_USER_DATA_PATH;
  });

  it("PLAY-SUBGET-14 a linked file's frame rate reads back from getMediaDetails; unknown reads null", async () => {
    const db = await LibraryDb.openLocal("token", "key");
    db.setSyncEnabled(false);
    const movie = await db.addMediaFromCatalog({
      id: 45745, type: "movie" as const, title: "Sintel", originalTitle: null, originalLanguage: "en", overview: null,
      year: "2010", rating: null, posterPath: null, backdropPath: null, genres: [], cast: [], trailers: [],
    } as unknown as Parameters<LibraryDb["addMediaFromCatalog"]>[0]);
    const fileId = await db.linkFileToMedia(movie, "Sintel.mkv", null, null, { frameRate: 23.976 });
    const files = db.getMediaDetails(movie)!.files;
    log("phase.read", { fileId, files });
    expect(files.map((f) => ({ id: f.id, frameRate: f.frameRate }))).toEqual([{ id: fileId, frameRate: 23.976 }]);

    // A second file is one more version (INGS-EDIT-02): the first keeps its rate, the new one has none known.
    const unknownId = await db.linkFileToMedia(movie, "Sintel-reencode.mkv", null, null);
    const after = db.getMediaDetails(movie)!.files;
    log("phase.unknown", { after });
    expect(after.find((f) => f.id === unknownId)?.frameRate).toBeNull();
    expect(after.find((f) => f.id === fileId)?.frameRate).toBe(23.976);
  });
});

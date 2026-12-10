/**
 * @req PLAY-SUBGET-14[badger-mobile]
 * @req LIB-FMT-02[ci]
 *
 * The phone's metadata step 6 on a real SQLite file (node:sqlite) in the old format: `media_files` without
 * `frame_rate`. The step adds the column and keeps every file (unknown fps, no backfill); a second run changes nothing.
 */
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";
import { metadataMigrations } from "../src/lib/libraryMigrations";

vi.mock("react-native-quick-crypto", () => ({ default: { randomBytes: (size: number) => Buffer.alloc(size) } }));

const log = (phase: string, data: unknown) => console.info(`[library-frame-rate-migration] ${phase}`, JSON.stringify(data));

const asPhoneDb = (db: DatabaseSync) => ({
  executeSql: async (sql: string, params: unknown[] = []) => {
    const statement = db.prepare(sql);
    const rows = statement.columns().length
      ? (statement.all(...(params as SQLInputValue[])) as Record<string, unknown>[])
      : (statement.run(...(params as SQLInputValue[])), []);
    return [{ rows: { length: rows.length, item: (i: number) => rows[i] } }];
  },
});

describe("phone metadata step 6: media_files.frame_rate", () => {
  it("PLAY-SUBGET-14 adds the column and keeps every file, once", async () => {
    const db = new DatabaseSync(":memory:");
    db.exec(`CREATE TABLE media_files (
      id TEXT PRIMARY KEY, media_id TEXT NOT NULL, filename TEXT NOT NULL, season INTEGER, episode INTEGER,
      added_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'local', template_id TEXT, edition_id TEXT, content_sha256 TEXT,
      original_size_bytes INTEGER)`);
    db.prepare("INSERT INTO media_files (id, media_id, filename, added_at, original_size_bytes) VALUES (?, ?, ?, ?, ?)").run(
      "f-sintel", "sintel", "Sintel.mkv", "2026-01-01T00:00:00.000Z", 3_000_000
    );
    const step = metadataMigrations.find((migration) => migration.version === 6)!;
    log("phase.migrate", { description: step?.description ?? null });
    expect(step.description).toBe("media_files_frame_rate_v6");
    const phoneDb = asPhoneDb(db) as unknown as Parameters<typeof step.up>[0];
    await step.up(phoneDb);
    await step.up(phoneDb);
    const columns = (db.prepare("PRAGMA table_info(media_files)").all() as Array<{ name: string }>).map((c) => c.name);
    const files = db.prepare("SELECT id, original_size_bytes, frame_rate FROM media_files").all();
    log("phase.after", { columns, files });
    expect(columns.filter((c) => c === "frame_rate")).toEqual(["frame_rate"]);
    expect(files).toEqual([{ id: "f-sintel", original_size_bytes: 3_000_000, frame_rate: null }]);
  });
});

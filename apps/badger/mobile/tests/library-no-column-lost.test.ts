/**
 * @test-id MOBILE-LIB-FMT-NO-COLUMN-LOST-001
 * @level unit
 * @req LIB-FMT-03[badger-mobile,badger-tv]
 *
 * @why Older app versions read the same library, so a layout step may only add columns. Every registered step of the
 *   phone and TV app runs one at a time on real SQLite here; a step that drops a column or a table fails the test.
 *   Step 6 of playback moves chunk rows natively (`convertChunkLists`, not run here): it deletes rows, never a table.
 */
import { DatabaseSync } from "node:sqlite";
import type { SQLiteDatabase } from "react-native-sqlite-storage";
import { describe, expect, it, vi } from "vitest";
import {
  coreMigrations,
  ingestMigrations,
  metadataMigrations,
  playbackMigrationsPacked,
  runMigrations,
  snapshotMigrations,
  type Migration,
} from "../src/lib/libraryMigrations";

// Hoisted above the imports: the playback-blob migration pulls react-native-quick-crypto.
vi.mock("react-native-quick-crypto", () => ({ default: { randomBytes: (size: number) => Buffer.alloc(size) } }));

const TAG = "[MOBILE-LIB-FMT-NO-COLUMN-LOST-001]";
const log = (phase: string, data: unknown) => console.info(`${TAG} ${phase} ${JSON.stringify(data)}`);

type Row = Record<string, unknown>;

/** The part of react-native-sqlite-storage the migrations call, over node:sqlite. */
const asPhoneDb = (db: DatabaseSync) =>
  ({
    executeSql: async (sql: string) => {
      const statement = db.prepare(sql);
      const rows = statement.columns().length ? (statement.all() as Row[]) : [];
      if (!statement.columns().length) db.exec(sql);
      return [{ rows: { length: rows.length, item: (i: number) => rows[i] } }];
    },
  }) as unknown as SQLiteDatabase;

/** Every `table.column` of the database. */
const columnsOf = (db: DatabaseSync) =>
  (
    db
      .prepare("SELECT m.name || '.' || c.name AS col FROM sqlite_master m JOIN pragma_table_info(m.name) c WHERE m.type = 'table'")
      .all() as Row[]
  ).map((row) => String(row.col));

/** Runs the steps one version at a time; returns each step with the columns it removed. */
const stepThrough = async (db: DatabaseSync, name: string, migrations: ReadonlyArray<Migration>) => {
  const steps: { version: number; columns: number; lost: string[] }[] = [];
  let before = columnsOf(db);
  for (let i = 1; i <= migrations.length; i += 1) {
    await runMigrations(asPhoneDb(db), migrations.slice(0, i), { dbName: name });
    const after = columnsOf(db);
    steps.push({ version: migrations[i - 1].version, columns: after.length, lost: before.filter((column) => !after.includes(column)) });
    before = after;
  }
  log(`steps.${name}`, steps);
  return steps;
};

describe("no library layout step removes a column (LIB-FMT-03)", () => {
  it.each<[string, ReadonlyArray<Migration>]>([
    ["core", coreMigrations],
    ["metadata", metadataMigrations],
    ["playback", playbackMigrationsPacked(async () => undefined)],
    ["ingest", ingestMigrations],
    ["snapshot", snapshotMigrations],
  ])("%s: every step keeps all the columns before it", async (name, migrations) => {
    const db = new DatabaseSync(":memory:");
    const steps = await stepThrough(db, name, migrations);
    expect(steps[0].columns, "the first step creates the tables").toBeGreaterThan(0);
    expect(steps.filter((step) => step.lost.length > 0)).toEqual([]);
    db.close();
  });

  it("notices a step that drops a column", async () => {
    const db = new DatabaseSync(":memory:");
    const dropping: Migration = {
      version: 4,
      description: "drops_a_column",
      up: async (handle) => {
        await handle.executeSql("ALTER TABLE media_items DROP COLUMN overview;");
      },
    };
    const steps = await stepThrough(db, "core", [...coreMigrations, dropping]);
    expect(steps.at(-1)?.lost).toEqual(["media_items.overview"]);
    db.close();
  });
});

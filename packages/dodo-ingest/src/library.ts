import { DatabaseSync } from "node:sqlite";
import { dodoLibraryMigrationStatements, dodoOpStatements, type DodoLibraryOp } from "@space/dodo-library-db-definition";
import { asRollbackJournalImage } from "@space/library-db-definition/sqliteImage";

/**
 * Dodo's library snapshot as a SQLite database in memory, through `node:sqlite` so the same code runs in Bun (scripts,
 * tests) and in Electron's main process without a native module to rebuild.
 */
export type DodoLibraryDb = DatabaseSync;

const inTransaction = (db: DodoLibraryDb, change: () => void): void => {
  db.exec("BEGIN");
  try {
    change();
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
};

/**
 * Opens a snapshot's bytes (or a new empty library) and brings it to this app's schema. Throws `DodoLibraryTooNewError`
 * for a library a newer Dodo wrote. A snapshot a phone stored in WAL mode gets the rollback-journal header first
 * (LIB-FMT-10): in-memory SQLite refuses a WAL header.
 */
export const openDodoLibrary = (bytes: Uint8Array | null): DodoLibraryDb => {
  const db = new DatabaseSync(":memory:");
  try {
    if (bytes) db.deserialize(asRollbackJournalImage(bytes));
    const { user_version: version } = db.prepare("PRAGMA user_version").get() as { user_version: number };
    const statements = dodoLibraryMigrationStatements(version);
    if (statements.length) {
      inTransaction(db, () => {
        for (const sql of statements) db.exec(sql);
      });
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
};

/** Applies the ops in one transaction, in order. */
export const applyDodoOps = (db: DodoLibraryDb, ops: readonly DodoLibraryOp[]): void =>
  inTransaction(db, () => {
    for (const op of ops) for (const { sql, params } of dodoOpStatements(op)) db.prepare(sql).run(...params);
  });

export const serializeDodoLibrary = (db: DodoLibraryDb): Uint8Array<ArrayBuffer> => new Uint8Array(db.serialize());

/** A Dodo library with every table and no book: what a new account publishes first. */
export const emptyDodoLibraryBytes = (): Uint8Array<ArrayBuffer> => {
  const db = openDodoLibrary(null);
  try {
    return serializeDodoLibrary(db);
  } finally {
    db.close();
  }
};

/**
 * @test-id LIB-DB-HOME-PART-001
 * @level unit (real SQLite: node:sqlite)
 * @req LIB-FMT-15[runtime]
 * @why The Home part of a saved library is a copy with every title's playback data left out. Saved, converted or
 *   installed as the library it would lose that data on every device, so the refusals here are the guard; the rest
 *   proves the part holds what Home reads, belongs to one saved version, and is much smaller than the whole.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import {
  assertWholeLibraryDb,
  HOME_PART_EMPTIED_TABLES,
  HOME_PART_KEPT_TABLES,
  homePartStatements,
  parseHomePartManifest,
  uploadHomePartWith,
} from "../src/homePart";
import { ALL_LIBRARY_DB_GROUPS, tableGroups } from "../src/manifest";
import { getGroupDdlStatements } from "../src/migrations";
import { convertPlaybackToPackedLayout } from "../src/packedPlayback";
import { COMPRESSION_LEVEL, decodeCompressedFrame, type DeflateCodec } from "../src/payloadCompression";
import { publishLibrarySnapshotWith } from "../src/snapshotPublish";
import { isLibraryHomePartImage, LIBRARY_HOME_PART_APPLICATION_ID } from "../src/sqliteImage";

const log = (phase: string, data: unknown) =>
  console.info(`[home-part] ${expect.getState().currentTestName} ${phase} ${JSON.stringify(data)}`);

const codec: DeflateCodec = {
  deflateRaw: (bytes) => new Uint8Array(deflateRawSync(bytes, { level: COMPRESSION_LEVEL })),
  inflateRaw: (bytes) => new Uint8Array(inflateRawSync(bytes)),
};
const sha256Hex = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const KEY = randomBytes(32);
const seal = async (plain: Uint8Array) => {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", KEY, iv);
  return new Uint8Array(Buffer.concat([iv, cipher.update(plain), cipher.final(), cipher.getAuthTag()]));
};
const unseal = (sealed: Uint8Array) => {
  const decipher = createDecipheriv("aes-256-gcm", KEY, sealed.subarray(0, 12));
  decipher.setAuthTag(sealed.subarray(-16));
  return new Uint8Array(Buffer.concat([decipher.update(sealed.subarray(12, -16)), decipher.final()]));
};

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempFile = () => {
  const dir = mkdtempSync(join(tmpdir(), "home-part-"));
  dirs.push(dir);
  return join(dir, "library.sqlite");
};

const TITLES = 75;
// node:sqlite types every row as unknown columns; the statement fixes the shape.
const tablesOf = (db: DatabaseSync) => {
  const rows = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as {
    name: string;
  }[];
  return rows.map((row) => row.name);
};
const count = (db: DatabaseSync, table: string) => {
  const row = db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get() as { n: number };
  return row.n;
};

/** One row with every NOT NULL column filled from its declared type, plus `values`: no schema knowledge to keep in step. */
const insertRow = (db: DatabaseSync, table: string, values: Record<string, string | number | Uint8Array> = {}) => {
  const columns = db.prepare(`PRAGMA table_info("${table}")`).all() as { name: string; type: string; notnull: number; pk: number }[];
  const row = Object.fromEntries(
    columns
      .filter((column) => column.notnull || column.pk || column.name in values)
      .map((column) => [column.name, values[column.name] ?? (/INT|REAL|NUM/i.test(column.type) ? 1 : `${column.name}-1`)])
  );
  const names = Object.keys(row);
  db.prepare(`INSERT INTO "${table}" (${names.map((n) => `"${n}"`).join(", ")}) VALUES (${names.map(() => "?").join(", ")})`).run(
    ...Object.values(row)
  );
};

/** A whole library: 75 titles with a synopsis and a packed chunk list each, and one row in every other table. */
const wholeLibrary = () => {
  const path = tempFile();
  const db = new DatabaseSync(path);
  // Nothing here needs to survive a power cut, and a disk sync per row takes minutes on a busy disk.
  db.exec("PRAGMA foreign_keys = OFF; PRAGMA synchronous = OFF; BEGIN;");
  for (const statement of ALL_LIBRARY_DB_GROUPS.flatMap(getGroupDdlStatements)) db.exec(statement);
  for (let i = 0; i < TITLES; i += 1) {
    insertRow(db, "media_items", { id: `m${i}`, title: `Title ${i}`, overview: `Synopsis ${i} `.repeat(30) });
    insertRow(db, "media_chunk_lists", { owner_id: `f${i}`, key_data: new Uint8Array(randomBytes(20_000)) });
  }
  for (const table of ["media_seasons", "media_episodes"]) insertRow(db, table, { overview: "A synopsis" });
  insertRow(db, "app_settings", { key: "p:profile-1:continue", value: "kept" });
  insertRow(db, "app_settings", { key: "localized_text_v1:m1", value: "left out" });
  for (const table of tablesOf(db)) if (count(db, table) === 0) insertRow(db, table);
  db.exec("COMMIT");
  return { db, path };
};

const homePartOf = (path: string) => {
  const copy = tempFile();
  writeFileSync(copy, readFileSync(path));
  const db = new DatabaseSync(copy);
  // As in wholeLibrary: each statement commits on its own here (VACUUM refuses a transaction), so each would wait on the disk.
  db.exec("PRAGMA synchronous = OFF;");
  for (const statement of homePartStatements(tablesOf(db))) db.exec(statement);
  return { db, bytes: () => new Uint8Array(readFileSync(copy)) };
};

describe("the Home part of a library", () => {
  it("every table of the library is either kept or emptied, never forgotten", () => {
    const known = Object.keys(tableGroups).sort();
    const classified = [...HOME_PART_KEPT_TABLES, ...HOME_PART_EMPTIED_TABLES].sort();
    log("tables", { known: known.length, classified: classified.length });
    expect(classified).toEqual(known);
  });

  it("holds the rows Home reads, none of the heavy ones, and is a small share of the whole", () => {
    const whole = wholeLibrary();
    const part = homePartOf(whole.path);
    const rows = Object.fromEntries(tablesOf(part.db).map((table) => [table, count(part.db, table)]));
    // What travels is the compressed file: an empty table costs a page on disk and next to nothing sent.
    const sizes = { whole: codec.deflateRaw(readFileSync(whole.path)).length, part: codec.deflateRaw(part.bytes()).length };
    log("rows", { rows, sizes });

    expect(rows.media_items).toBe(TITLES);
    for (const table of HOME_PART_KEPT_TABLES) expect(rows[table], table).toBe(table === "app_settings" ? 1 : count(whole.db, table));
    for (const table of HOME_PART_EMPTIED_TABLES) expect(rows[table], table).toBe(0);
    for (const table of ["media_items", "media_seasons", "media_episodes"]) {
      expect(part.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE overview IS NOT NULL`).get(), table).toEqual({ n: 0 });
    }
    expect(part.db.prepare("SELECT key FROM app_settings").all()).toEqual([{ key: "p:profile-1:continue" }]);
    expect(sizes.part).toBeLessThan(sizes.whole / 5);
    // The layout is the library's own: every table is still there.
    expect(tablesOf(part.db).sort()).toEqual(tablesOf(whole.db).sort());
  });

  it("the file itself says it is a part, and nothing publishes, installs or converts it", async () => {
    const whole = wholeLibrary();
    const part = homePartOf(whole.path);
    expect(isLibraryHomePartImage(part.bytes())).toBe(true);
    expect(isLibraryHomePartImage(new Uint8Array(readFileSync(whole.path)))).toBe(false);

    const sent: string[] = [];
    const publish = publishLibrarySnapshotWith(part.bytes(), 1, {
      seal,
      codec,
      sha256Hex: async (bytes) => sha256Hex(bytes),
      randomId: () => "snapshot-8",
      uploadChunk: async (key) => void sent.push(key),
      putSnapshot: async (input) => {
        sent.push(input.snapshotId);
        return { version: 2 };
      },
    });
    await expect(publish).rejects.toThrow("LIBRARY_HOME_PART_REFUSED: publish");
    expect(sent).toEqual([]);

    const converted = () =>
      convertPlaybackToPackedLayout(part.db as unknown as Parameters<typeof convertPlaybackToPackedLayout>[0], "2026-12-23T00:00:00.000Z");
    expect(converted).toThrow("LIBRARY_HOME_PART_REFUSED: convert");
    expect(() => assertWholeLibraryDb(LIBRARY_HOME_PART_APPLICATION_ID, "install")).toThrow("LIBRARY_HOME_PART_REFUSED: install");
    expect(() => assertWholeLibraryDb(0, "install")).not.toThrow();
  });

  it("uploads sealed under its version's id: another version's reader refuses it, and a whole library is not sent as a part", async () => {
    const whole = wholeLibrary();
    const part = homePartOf(whole.path);
    const stored = new Map<string, Uint8Array>();
    const deps = { seal, codec, sha256Hex, uploadChunk: async (key: string, bytes: Uint8Array) => void stored.set(key, bytes) };
    const upload = await uploadHomePartWith(part.bytes(), "snapshot-7", deps);
    const plain = unseal(new Uint8Array(Buffer.from(upload.manifest, "base64")));
    const manifest = parseHomePartManifest(plain, "snapshot-7");
    log("upload", { chunks: upload.chunkRefs.length, sealedBytes: upload.sealedBytes, manifestChars: upload.manifest.length });

    const sealed = Buffer.concat(manifest.chunks.map((chunk) => stored.get(`library/chunks/${chunk.hash}`)!));
    const opened = decodeCompressedFrame(unseal(new Uint8Array(sealed)), codec);
    expect(sha256Hex(opened)).toBe(manifest.dbHash);
    expect(isLibraryHomePartImage(opened)).toBe(true);
    expect(manifest.chunks.map((chunk) => chunk.hash)).toEqual(upload.chunkRefs);

    expect(() => parseHomePartManifest(plain, "snapshot-8")).toThrow("HOME_PART_OTHER_VERSION");
    const { kind: _kind, ...unmarked } = manifest;
    expect(() => parseHomePartManifest(new TextEncoder().encode(JSON.stringify(unmarked)), "snapshot-7")).toThrow(
      "HOME_PART_MANIFEST_INVALID"
    );
    stored.clear();
    await expect(uploadHomePartWith(new Uint8Array(readFileSync(whole.path)), "snapshot-7", deps)).rejects.toThrow(
      "HOME_PART_MARKER_MISSING"
    );
    expect(stored.size).toBe(0);
  });
});

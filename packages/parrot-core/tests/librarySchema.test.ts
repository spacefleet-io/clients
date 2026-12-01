/**
 * testLog: a Parrot build opening a library file saved at a schema newer than it knows latches the shared update
 * screen (reason `library_schema`) before the error propagates; a known schema latches nothing. Opening keeps a library
 * at schema 10; only a change storing a song in parts takes it to schema 11, and only a change using tags to 12 (API-VER-01).
 */
import { afterEach, describe, expect, it } from "bun:test";
import {
  createParrotOp,
  PARROT_LIBRARY_SCHEMA_VERSION,
  PARROT_LIBRARY_FIELDS_SCHEMA_VERSION,
  PARROT_LIBRARY_SMART_PLAYLISTS_SCHEMA_VERSION,
  PARROT_LIBRARY_SPLIT_FILES_SCHEMA_VERSION,
  PARROT_LIBRARY_TAGS_SCHEMA_VERSION,
  PARROT_LIBRARY_WHOLE_FILES_SCHEMA_VERSION,
  ParrotLibraryTooNewError,
} from "@space/parrot-library-db-definition";
import { __resetAppVersionStateForTests, getAppUpdateRequired, LIBRARY_SCHEMA_REASON, setClientIdentity } from "@space/shared/appVersion";
import { parrotLibraryStatementsForOps, parrotLibraryUpgradeStatements } from "../src/librarySchema";

const T = "[PARROT-CORE-LIBRARY-SCHEMA]";

afterEach(() => __resetAppVersionStateForTests());

describe("parrotLibraryUpgradeStatements", () => {
  it("@req PAR-FMT-01 a library newer than this build shows the update screen instead of failing silently", () => {
    setClientIdentity({ app: "parrot", platform: "android", version: "0.1.18" });
    expect(() => parrotLibraryUpgradeStatements(PARROT_LIBRARY_SCHEMA_VERSION + 1)).toThrow(ParrotLibraryTooNewError);
    const latched = getAppUpdateRequired();
    console.log(T, "latched", latched);
    expect(latched).toEqual({
      error: "app_update_required",
      app: "parrot",
      platform: "android",
      version: "0.1.18",
      minVersion: "",
      reason: LIBRARY_SCHEMA_REASON,
    });
  });

  it("@req PAR-FMT-01 a library this build knows is upgraded with nothing latched", () => {
    expect(parrotLibraryUpgradeStatements(0).at(-1)).toBe(`PRAGMA user_version = ${PARROT_LIBRARY_WHOLE_FILES_SCHEMA_VERSION}`);
    expect(parrotLibraryUpgradeStatements(PARROT_LIBRARY_WHOLE_FILES_SCHEMA_VERSION)).toEqual([]);
    expect(parrotLibraryUpgradeStatements(PARROT_LIBRARY_SCHEMA_VERSION)).toEqual([]);
    expect(getAppUpdateRequired()).toBeNull();
  });
});

const meta = { id: "op-1", createdAt: "2026-11-21T00:00:00.000Z" };
const file = {
  id: "tf-1",
  trackId: "t-1",
  codec: "aac",
  container: "m4a",
  mime: "audio/mp4",
  lossless: false,
  bitrateKbps: 256,
  sampleRate: 44_100,
  sizeBytes: 300,
  lightCopy: false,
  createdAt: 1,
};

describe("parrotLibraryStatementsForOps", () => {
  it("@req PAR-FMT-01 only a change storing a song in parts takes a schema-10 library to schema 11", () => {
    const whole = createParrotOp("track_file.upsert", { file, chunks: [] }, meta);
    const split = createParrotOp("track_file.upsert", { file: { ...file, headerBytes: 100, sourceSizeBytes: 400, tagsObjectKey: "tf-1/tags" }, chunks: [] }, meta);
    const forWhole = parrotLibraryStatementsForOps(PARROT_LIBRARY_WHOLE_FILES_SCHEMA_VERSION, [whole]);
    const forSplit = parrotLibraryStatementsForOps(PARROT_LIBRARY_WHOLE_FILES_SCHEMA_VERSION, [whole, split]);
    console.log(T, "whole", forWhole, "split", forSplit);
    expect(forWhole).toEqual([]);
    expect(forSplit.at(-1)).toBe(`PRAGMA user_version = ${PARROT_LIBRARY_SPLIT_FILES_SCHEMA_VERSION}`);
    expect(parrotLibraryStatementsForOps(PARROT_LIBRARY_SPLIT_FILES_SCHEMA_VERSION, [split])).toEqual([]);
    expect(parrotLibraryStatementsForOps(PARROT_LIBRARY_SCHEMA_VERSION, [split])).toEqual([]);
  });

  it("@req PAR-PL-06 only a change using tags takes a schema-10 or 11 library to schema 12", () => {
    const playlist = createParrotOp("playlist.upsert", { id: "p", name: "Gym", createdAt: 1, updatedAt: 1 }, meta);
    const tag = createParrotOp("tag.upsert", { id: "t", name: "workout", pinned: false, usedAt: 1, createdAt: 1, updatedAt: 1 }, meta);
    const carry = createParrotOp("playlist_tags.set", { playlistId: "p", tagIds: ["t"] }, meta);
    const drop = createParrotOp("tag.delete", { id: "t" }, meta);
    expect(parrotLibraryStatementsForOps(PARROT_LIBRARY_WHOLE_FILES_SCHEMA_VERSION, [playlist])).toEqual([]);
    for (const ops of [[playlist, tag], [carry], [drop]]) {
      const from10 = parrotLibraryStatementsForOps(PARROT_LIBRARY_WHOLE_FILES_SCHEMA_VERSION, ops);
      const from11 = parrotLibraryStatementsForOps(PARROT_LIBRARY_SPLIT_FILES_SCHEMA_VERSION, ops);
      console.log(T, "tags", ops.map((op) => op.type), from10.length, from11.length);
      expect(from10.at(-1)).toBe(`PRAGMA user_version = ${PARROT_LIBRARY_TAGS_SCHEMA_VERSION}`);
      expect(from11.at(-1)).toBe(`PRAGMA user_version = ${PARROT_LIBRARY_TAGS_SCHEMA_VERSION}`);
      expect(from10.length).toBeGreaterThan(from11.length);
      expect(parrotLibraryStatementsForOps(PARROT_LIBRARY_TAGS_SCHEMA_VERSION, ops)).toEqual([]);
    }
  });
});

describe("parrotLibraryStatementsForOps for song fields", () => {
  it("@req PAR-FIELD-01 @req PAR-FIELD-02 only a field or tempo change takes a library to schema 13", () => {
    const ops = [
      createParrotOp("song_field.upsert", { id: "f", name: "Energy", kind: "number", choices: null, position: 0, createdAt: 1, updatedAt: 1 }, meta),
      createParrotOp("song_field.delete", { id: "f" }, meta),
      createParrotOp("song_field_value.set", { trackId: "t", fieldId: "f", value: "8" }, meta),
      createParrotOp("track_bpm.set", { trackId: "t", bpm: 124, source: "detected" }, meta),
    ];
    for (const op of ops) {
      for (const from of [PARROT_LIBRARY_WHOLE_FILES_SCHEMA_VERSION, PARROT_LIBRARY_TAGS_SCHEMA_VERSION]) {
        const statements = parrotLibraryStatementsForOps(from, [op]);
        console.log(T, "fields", op.type, from, statements.length);
        expect(statements.at(-1)).toBe(`PRAGMA user_version = ${PARROT_LIBRARY_FIELDS_SCHEMA_VERSION}`);
      }
      expect(parrotLibraryStatementsForOps(PARROT_LIBRARY_FIELDS_SCHEMA_VERSION, [op])).toEqual([]);
      expect(parrotLibraryStatementsForOps(PARROT_LIBRARY_SCHEMA_VERSION, [op])).toEqual([]);
    }
    expect(PARROT_LIBRARY_FIELDS_SCHEMA_VERSION).toBe(13);
  });
});

describe("parrotLibraryStatementsForOps for playlists that keep themselves up to date", () => {
  it("@req PAR-PL-07 only a change keeping a playlist's filters takes a library to schema 14", () => {
    const op = createParrotOp("playlist_filters.set", { playlistId: "pl-1", filters: '{"filters":{"genre":"Swing"}}' }, meta);
    for (const from of [PARROT_LIBRARY_WHOLE_FILES_SCHEMA_VERSION, PARROT_LIBRARY_TAGS_SCHEMA_VERSION, PARROT_LIBRARY_FIELDS_SCHEMA_VERSION]) {
      const statements = parrotLibraryStatementsForOps(from, [op]);
      console.log(T, "smart", from, statements.length);
      expect(statements.at(-1)).toBe(`PRAGMA user_version = ${PARROT_LIBRARY_SMART_PLAYLISTS_SCHEMA_VERSION}`);
      expect(statements.some((sql) => sql.includes("CREATE TABLE playlist_filters"))).toBe(true);
    }
    expect(parrotLibraryStatementsForOps(PARROT_LIBRARY_SMART_PLAYLISTS_SCHEMA_VERSION, [op])).toEqual([]);
    // A plain playlist change stays readable by the builds released before schema 14.
    const plain = createParrotOp("playlist.upsert", { id: "pl-2", name: "Mix", createdAt: 1, updatedAt: 1 }, meta);
    expect(parrotLibraryStatementsForOps(PARROT_LIBRARY_WHOLE_FILES_SCHEMA_VERSION, [plain])).toEqual([]);
    expect(PARROT_LIBRARY_SMART_PLAYLISTS_SCHEMA_VERSION).toBe(14);
    expect(PARROT_LIBRARY_SCHEMA_VERSION).toBe(14);
  });
});

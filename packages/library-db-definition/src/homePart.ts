/**
 * The Home part of a saved library (LIB-FMT-15): the same SQLite library without the rows Home never shows (playback
 * lists, cast, synopses, job history), so a device that has nothing yet shows Home after a small download. It belongs
 * to exactly one saved version and is only ever READ: SQLite's `application_id` marks the file itself, so every step
 * that saves, converts or installs a whole library refuses it (`assertWholeLibraryImage`, `assertWholeLibraryDb`).
 * Platform-neutral: no node:fs, no Buffer.
 */
import { LOCALIZED_TEXT_KEY_PREFIX } from "@space/shared/localizedTexts";
import type { LibraryOp } from "@space/shared/libraryOps";
import { isProfileSettingsKey, mergeProfileSettingsOps } from "@space/shared/profileSettings";
import { buildOpStatements, type IdGenerator, type LibrarySqlStatement } from "./ops";
import { encodeCompressedFrame, type DeflateCodec } from "./payloadCompression";
import { bytesToBase64, LIBRARY_SNAPSHOT_CHUNK_BYTES, type LibrarySnapshotUploadManifest } from "./snapshotPublish";
import {
  asRollbackJournalImage,
  isLibraryHomePartImage,
  LIBRARY_HOME_PART_APPLICATION_ID,
  LibraryHomePartError,
} from "./sqliteImage";

/** Tables whose rows Home reads (or that Home's rows point at). */
export const HOME_PART_KEPT_TABLES: ReadonlyArray<string> = Object.freeze([
  "media_items",
  "media_genres",
  "media_external_ids",
  "app_settings",
  "playlists",
  "playlist_items",
  "media_files",
  "media_editions",
  "media_seasons",
  "media_episodes",
]);

/** Tables kept in the schema, without rows. */
export const HOME_PART_EMPTIED_TABLES: ReadonlyArray<string> = Object.freeze([
  "media_file_desired_formats",
  "people",
  "people_external_ids",
  "media_roles",
  "media_crew",
  "media_trailers",
  "media_skip_markers",
  "media_formats",
  "media_format_chunks",
  "media_audio_tracks",
  "media_audio_chunks",
  "media_subtitles",
  "media_chapters",
  "media_local_downloads",
  "media_chunk_lists",
  "media_file_playback",
  "ingest_jobs",
  "ingest_job_events",
  "media_templates",
  "media_template_formats",
  "media_template_format_chunks",
  "media_template_audio_tracks",
  "media_template_audio_chunks",
  "media_template_subtitles",
  "media_template_chapters",
  "subtitle_ocr_attempts",
  "media_skip_analysis",
]);

const TABLES_WITH_OVERVIEW = ["media_items", "media_seasons", "media_episodes"];

/**
 * The statements that turn a SCRATCH copy of a whole library into its Home part, in order. `tables` are the tables the
 * copy has. Run them one by one outside a transaction: the last one is a VACUUM, which drops the freed pages and keeps
 * the marker.
 */
export const homePartStatements = (tables: Iterable<string>): string[] => {
  const present = new Set(tables);
  return [
    "PRAGMA foreign_keys = OFF;",
    ...HOME_PART_EMPTIED_TABLES.filter((table) => present.has(table)).map((table) => `DELETE FROM "${table}";`),
    ...TABLES_WITH_OVERVIEW.filter((table) => present.has(table)).map(
      (table) => `UPDATE "${table}" SET overview = NULL WHERE overview IS NOT NULL;`
    ),
    ...(present.has("app_settings")
      ? [
          `DELETE FROM app_settings WHERE substr(key, 1, ${LOCALIZED_TEXT_KEY_PREFIX.length}) = '${LOCALIZED_TEXT_KEY_PREFIX}';`,
        ]
      : []),
    `PRAGMA application_id = ${LIBRARY_HOME_PART_APPLICATION_ID};`,
    "VACUUM;",
  ];
};

/** One step of applying a change to a Home part: rows to write, or one row the next step depends on. */
type HomePartOpStep =
  | { kind: "write"; statements: ReadonlyArray<LibrarySqlStatement> }
  | { kind: "read"; sql: string; params: string[] };
type HomePartRow = Record<string, unknown> | null | undefined;

/** The steps of one later change (LIB-SYNC-29), the same for a blocking and an awaited database. */
function* homePartOpSteps(op: LibraryOp, newId: IdGenerator): Generator<HomePartOpStep, void, HomePartRow> {
  if (op.type === "setting.set" && isProfileSettingsKey(op.payload.key)) {
    // ACCT-SQUAD-03: a profile's settings merge field by field with the row already held.
    const { key } = op.payload;
    const held = yield { kind: "read", sql: "SELECT value, updated_at FROM app_settings WHERE key = ?", params: [key] };
    const local = new Map<string, { value: string | null; updatedAt: string }>();
    if (held) local.set(key, { value: held.value === null ? null : String(held.value), updatedAt: String(held.updated_at) });
    for (const merged of mergeProfileSettingsOps([op], local)) {
      yield { kind: "write", statements: buildOpStatements(merged, newId, { packedPlayback: true }).core ?? [] };
    }
    return;
  }
  const { core = [], metadata = [] } = buildOpStatements(op, newId, { packedPlayback: true });
  if (core.length) yield { kind: "write", statements: core };
  if (!metadata.length) return;
  if (op.type === "media.upsert") {
    // LIB-SYNC-08: the title's files and episodes go on only when its core row took this change's clock.
    const { id, updatedAt } = op.payload.details;
    const row = yield { kind: "read", sql: "SELECT updated_at FROM media_items WHERE id = ?", params: [id] };
    if (row?.updated_at !== updatedAt) return;
  }
  yield { kind: "write", statements: metadata };
}

/** An open Home part, whatever SQLite the platform runs it on. */
export type HomePartDb = {
  run: (sql: string, params: ReadonlyArray<unknown>) => void;
  get: (sql: string, params: ReadonlyArray<string>) => HomePartRow;
};

/**
 * Applies one later change to an open Home part (LIB-SYNC-29). Only its core and metadata rows are written: a part
 * holds no playback, templates or job rows. Never opens a transaction. The change must already be checked against the
 * versions this app reads.
 */
export const applyOpToHomePart = (db: HomePartDb, op: LibraryOp, newId: IdGenerator): void => {
  const steps = homePartOpSteps(op, newId);
  let next = steps.next();
  while (!next.done) {
    const step = next.value;
    if (step.kind === "read") {
      next = steps.next(db.get(step.sql, step.params));
      continue;
    }
    for (const { sql, params } of step.statements) db.run(sql, params);
    next = steps.next();
  }
};

/** An open Home part whose database answers later (the phone's). `write` runs its statements in one transaction. */
export type AsyncHomePartDb = {
  write: (statements: ReadonlyArray<LibrarySqlStatement>) => Promise<void>;
  get: (sql: string, params: ReadonlyArray<string>) => Promise<HomePartRow>;
};

/** `applyOpToHomePart` for a database that answers later. */
export const applyOpToHomePartAsync = async (db: AsyncHomePartDb, op: LibraryOp, newId: IdGenerator): Promise<void> => {
  const steps = homePartOpSteps(op, newId);
  let next = steps.next();
  while (!next.done) {
    const step = next.value;
    if (step.kind === "read") {
      next = steps.next(await db.get(step.sql, step.params));
      continue;
    }
    await db.write(step.statements);
    next = steps.next();
  }
};

/** What a save carries for its Home part; the chunks are uploaded before the save. */
export type HomePartUpload = { manifest: string; chunkRefs: string[] };

/** The part's manifest: the snapshot manifest's shape, marked, carrying the id of the whole library it belongs to. */
export type HomePartManifest = LibrarySnapshotUploadManifest & { kind: "home-part" };

export const buildHomePartManifest = (input: {
  /** The id of the whole library saved with this part. */
  snapshotId: string;
  dbSizeBytes: number;
  dbHash: string;
  chunkSizeBytes: number;
  chunks: ReadonlyArray<{ hash: string; size: number }>;
}): HomePartManifest => ({
  kind: "home-part",
  schemaVersion: 1,
  snapshotId: input.snapshotId,
  createdAt: new Date().toISOString(),
  dbSizeBytes: input.dbSizeBytes,
  chunkSizeBytes: input.chunkSizeBytes,
  chunkCount: input.chunks.length,
  chunks: input.chunks.map(({ hash, size }, index) => ({ index, hash, size })),
  encryption: { algorithm: "AES-256-GCM", ivSize: 12, tagSize: 16 },
  dbHash: input.dbHash,
});

/**
 * The opened manifest of a Home part, checked: it must be marked as a part and belong to the saved version the server
 * named, so neither a whole library nor another version's part is taken for it.
 */
export const parseHomePartManifest = (plain: Uint8Array, snapshotId: string): HomePartManifest => {
  const manifest = JSON.parse(new TextDecoder().decode(plain)) as Partial<HomePartManifest>;
  if (manifest.kind !== "home-part" || !Array.isArray(manifest.chunks)) throw new Error("HOME_PART_MANIFEST_INVALID");
  if (manifest.snapshotId !== snapshotId) throw new Error("HOME_PART_OTHER_VERSION");
  return manifest as HomePartManifest;
};

export type HomePartSealDeps = {
  /** The library envelope (AES-256-GCM) with the account's library key. */
  seal: (plaintext: Uint8Array) => Promise<Uint8Array>;
  codec: DeflateCodec;
  sha256Hex: (bytes: Uint8Array) => Promise<string> | string;
  /** Stores one chunk under `objectKey` (`library/chunks/<hash>`) through the storage tunnel. */
  uploadChunk: (objectKey: string, bytes: Uint8Array) => Promise<void>;
};

/** Seals and uploads the Home part of the whole library saved as `snapshotId`; refuses bytes that are not a part. */
export const uploadHomePartWith = async (
  partBytes: Uint8Array,
  snapshotId: string,
  deps: HomePartSealDeps
): Promise<HomePartUpload & { sealedBytes: number }> => {
  if (!isLibraryHomePartImage(partBytes)) throw new Error("HOME_PART_MARKER_MISSING");
  const image = asRollbackJournalImage(partBytes);
  const sealed = await deps.seal(encodeCompressedFrame(image, deps.codec));
  const chunks: { hash: string; size: number }[] = [];
  for (let offset = 0; offset < sealed.length; offset += LIBRARY_SNAPSHOT_CHUNK_BYTES) {
    const data = sealed.slice(offset, offset + LIBRARY_SNAPSHOT_CHUNK_BYTES);
    const hash = await deps.sha256Hex(data);
    await deps.uploadChunk(`library/chunks/${hash}`, data);
    chunks.push({ hash, size: data.length });
  }
  const manifest = buildHomePartManifest({
    snapshotId,
    dbSizeBytes: image.length,
    dbHash: await deps.sha256Hex(image),
    chunkSizeBytes: LIBRARY_SNAPSHOT_CHUNK_BYTES,
    chunks,
  });
  return {
    manifest: bytesToBase64(await deps.seal(new TextEncoder().encode(JSON.stringify(manifest)))),
    chunkRefs: chunks.map((chunk) => chunk.hash),
    sealedBytes: sealed.length,
  };
};

/** Refuses to install, convert or save an OPEN database that is a Home part. `applicationId`: `PRAGMA application_id`. */
export const assertWholeLibraryDb = (applicationId: number, action: string): void => {
  if (applicationId === LIBRARY_HOME_PART_APPLICATION_ID) throw new LibraryHomePartError(action);
};

import {
  PARROT_LIBRARY_FIELDS_SCHEMA_VERSION,
  PARROT_LIBRARY_SMART_PLAYLISTS_SCHEMA_VERSION,
  PARROT_LIBRARY_SPLIT_FILES_SCHEMA_VERSION,
  PARROT_LIBRARY_TAGS_SCHEMA_VERSION,
  ParrotLibraryTooNewError,
  parrotLibraryMigrationStatements,
} from "@space/parrot-library-db-definition/migrations";
import { isSplitTrackFile, type ParrotLibraryOp } from "@space/parrot-library-db-definition/ops";
import { LIBRARY_SCHEMA_REASON, requireLibraryUpdate } from "@space/shared/appVersion";

/**
 * The statements that bring a library file at `fileVersion` to the schema it is kept at while its songs are stored
 * whole (schema 10; a file already at 11 stays there). A file at a schema this build does not know (another device
 * saved it with a newer Parrot) latches the update screen with reason `library_schema` before the error propagates, so
 * every Parrot app asks for an update instead of failing silently (PAR-FMT-01, API-VER-01).
 */
export const parrotLibraryUpgradeStatements = (fileVersion: number): string[] => {
  try {
    return parrotLibraryMigrationStatements(fileVersion);
  } catch (error) {
    if (error instanceof ParrotLibraryTooNewError) requireLibraryUpdate(LIBRARY_SCHEMA_REASON);
    throw error;
  }
};

const TAG_OP_TYPES: ReadonlySet<ParrotLibraryOp["type"]> = new Set(["tag.upsert", "tag.delete", "playlist_tags.set"]);
const FIELD_OP_TYPES: ReadonlySet<ParrotLibraryOp["type"]> = new Set(["song_field.upsert", "song_field.delete", "song_field_value.set", "track_bpm.set"]);

/**
 * The statements to run before applying `ops` to a library at `fileVersion`: schema 14 when one of them keeps a
 * playlist's filters (PAR-PL-07), schema 13 when one uses song fields or tempo (PAR-FIELD-01, PAR-FIELD-02), schema 12
 * when one uses playlist tags (PAR-PL-06), schema 11 when one stores a file in parts (only imports for an account
 * switched to it make such a change, API-VER-01), none otherwise. A library is never brought past what its own changes
 * need, so an account that uses none of them stays readable by the builds released before them.
 */
export const parrotLibraryStatementsForOps = (fileVersion: number, ops: readonly ParrotLibraryOp[]): string[] => {
  const target = ops.some((op) => op.type === "playlist_filters.set")
    ? PARROT_LIBRARY_SMART_PLAYLISTS_SCHEMA_VERSION
    : ops.some((op) => FIELD_OP_TYPES.has(op.type))
      ? PARROT_LIBRARY_FIELDS_SCHEMA_VERSION
      : ops.some((op) => TAG_OP_TYPES.has(op.type))
        ? PARROT_LIBRARY_TAGS_SCHEMA_VERSION
        : ops.some((op) => op.type === "track_file.upsert" && isSplitTrackFile(op.payload.file))
          ? PARROT_LIBRARY_SPLIT_FILES_SCHEMA_VERSION
          : null;
  return target === null ? [] : parrotLibraryMigrationStatements(fileVersion, target);
};

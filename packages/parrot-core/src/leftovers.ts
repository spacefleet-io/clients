/**
 * STOR-PLACE-06 in Parrot: deletes the stored pieces no song, cover or artist photo of the library uses any more (an
 * import cut short, a replaced cover whose delete failed). Shared by the computer and the phone, which run it in their
 * save queue so no save of this device lands in between.
 */
import { PARROT_LIBRARY_SPLIT_FILES_SCHEMA_VERSION } from "@space/parrot-library-db-definition";
import { findStorageLeftovers, type StoredPiece } from "@space/shared/storageLeftovers";
import type { ParrotLibraryQuery } from "./manage";

/** Every stored piece the library names, whichever row names it. A failed read rejects: nothing may be judged then. */
export const parrotKeysInUse = async (query: ParrotLibraryQuery): Promise<Set<string>> => {
  const [version] = await query<{ user_version: number }>("PRAGMA user_version");
  const sources = [
    "SELECT object_key AS key FROM track_file_chunks",
    "SELECT cover_object_key AS key FROM albums",
    "SELECT cover_thumb_object_key AS key FROM albums",
    "SELECT picture_object_key AS key FROM artists",
    "SELECT picture_thumb_object_key AS key FROM artists",
    // Only a library at schema 11 stores a file's tags apart (PAR-FMT-01, API-VER-01).
    ...((version?.user_version ?? 0) >= PARROT_LIBRARY_SPLIT_FILES_SCHEMA_VERSION ? ["SELECT tags_object_key AS key FROM track_files"] : []),
  ];
  const inUse = new Set<string>();
  for (const sql of sources) for (const { key } of await query<{ key: string | null }>(sql)) if (key) inUse.add(key);
  return inUse;
};

export type ParrotLeftoverReport = { stored: number; deleted: number; protectedCount: number };

/**
 * Null when nothing was judged: no library is open, or it is not the server's current one (another device published
 * since), whose newer songs would look like leftovers.
 */
export const deleteParrotLeftovers = async (args: {
  listStored: () => Promise<ReadonlyArray<StoredPiece>>;
  /** The version of the library the server holds. */
  serverVersion: () => Promise<number>;
  /** The version of the open library; null when none is open or the account changed meanwhile. */
  openVersion: () => number | null;
  query: ParrotLibraryQuery;
  remove: (keys: string[]) => Promise<unknown>;
  now: () => number;
}): Promise<ParrotLeftoverReport | null> => {
  const open = args.openVersion();
  if (!open) return null;
  // Listed before the version is asked: a piece stored for a later library is then never in the list.
  const stored = await args.listStored();
  if ((await args.serverVersion()) !== open) return null;
  const inUse = await parrotKeysInUse(args.query);
  if (args.openVersion() !== open) return null;
  // One wait for everything, pictures too: a cover may be the user's own file, which nothing can fetch again.
  const { leftovers, protectedCount } = findStorageLeftovers({ stored, inUse, now: args.now() });
  if (leftovers.length > 0) await args.remove(leftovers);
  return { stored: stored.length, deleted: leftovers.length, protectedCount };
};

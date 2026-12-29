// Parrot's saves from the phone (playlists and hearts PAR-PL-02/03/04, edits PAR-META-16, deletes PAR-LIB-03): the
// shared phone save loop (@space/mobile-shell/phone-app/library-saves) with Parrot's library, ops and playlist edits.
import {
  parrotLibraryStatementsForOps,
  parrotOpStatements,
  parrotPlaylistEditOps,
  type ParrotPlaylist,
  type ParrotPlaylistEdit,
  type ParrotTag,
  type ViewingScope,
} from "@space/parrot-core";
import { createPhoneLibrarySaver, type PhoneLibrarySaver, type PhoneLibrarySaverDeps } from "@space/mobile-shell/phone-app/library-saves";
import type { ParrotLibraryOp } from "@space/parrot-library-db-definition";

/**
 * The open library as a save sees it: the server version it was read at, its SQLite schema (`PRAGMA user_version`),
 * and the active profile's playlists and their tags (PAR-PL-06), read in its `scope` (ACCT-SQUAD-02).
 */
export type PhoneLibraryState = { baseVersion: number; schemaVersion: number; scope: ViewingScope; playlists: ParrotPlaylist[]; tags: ParrotTag[] };

export type PhoneSaveDeps = Omit<PhoneLibrarySaverDeps<PhoneLibraryState, ParrotLibraryOp>, "app" | "statementsFor"> & {
  now: () => number;
  newId: () => string;
};

export type PhoneOpsSaver = PhoneLibrarySaver<PhoneLibraryState, ParrotLibraryOp> & {
  /** Playlist, heart and tag edits (PAR-PL-02/03/04/06), the active profile's (ACCT-SQUAD-02). */
  savePlaylistEdits: (edits: readonly ParrotPlaylistEdit[]) => Promise<number>;
};

export const createPhoneOpsSaver = ({ now, newId, ...deps }: PhoneSaveDeps): PhoneOpsSaver => {
  const saver = createPhoneLibrarySaver<PhoneLibraryState, ParrotLibraryOp>({
    ...deps,
    app: "parrot",
    // After the schema steps the ops need (tags bring the library to schema 12, PAR-PL-06).
    statementsFor: (library, ops) => [
      ...parrotLibraryStatementsForOps(library.schemaVersion, ops).map((sql) => ({ sql, params: [] })),
      ...parrotOpStatements(ops),
    ],
  });
  return {
    ...saver,
    savePlaylistEdits: (edits) =>
      saver.save(`${edits.length} playlist edit(s)`, (library) =>
        parrotPlaylistEditOps({ playlists: library.playlists, tags: library.tags }, edits, { now: now(), newId, scope: library.scope })
      ),
  };
};

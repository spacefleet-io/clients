// Saving library edits as a new encrypted snapshot (PAR-UP-03, PAR-PL-03), the loop every library app
// and client shares: the desktop (Node), the browser (@space/web-vault/librarySnapshotPublish) and the phone. No Node,
// no SQLite engine here: each client passes how it opens, changes and publishes its own database.

/** An open library and the server version it was read at (0: the server has none yet). */
export type LibraryEditsState<Db> = { db: Db; baseVersion: number };

export type LibraryEditsDeps<Db, Op> = {
  /** The account's latest snapshot, opened (an empty library at version 0 when there is none). */
  loadLatest: () => Promise<LibraryEditsState<Db>>;
  /** Applies ops to an open library, in one transaction (async for SQLite clients that only run async). */
  applyOps: (db: Db, ops: readonly Op[]) => void | Promise<void>;
  /** Publishes `db` as the snapshot after `baseVersion`; resolves to the server's new version. */
  publish: (db: Db, baseVersion: number) => Promise<number>;
  /** True when `publish` failed because another device published first (`isLibraryPublishConflict`). */
  isConflict: (error: unknown) => boolean;
  /** Frees a library this save no longer holds. */
  close?: (db: Db) => void;
  log?: (message: string) => void;
};

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Times one save is published when other devices keep saving first. Two devices working through the same library (a
 * computer working through a library while the phone saves too) can each beat the other several times in a row.
 */
export const LIBRARY_PUBLISH_ATTEMPTS = 5;

/**
 * Publishes `state.db`, where this save's ops are already applied, over `state.baseVersion`. Each time another device
 * published first, it opens the latest snapshot, applies `replay(latest)` (the same change rebuilt on that library)
 * and publishes again, up to LIBRARY_PUBLISH_ATTEMPTS publishes in all. Any other failure, or a conflict on the last
 * one, throws. `state` then holds the library the save ended on: the published one with its new version, or after a
 * failed replay the latest library plus the replayed ops (unpublished). A replaced database is closed only once the
 * latest one is open, so `state` always works.
 */
export const publishLibraryEdits = async <Db, Op>(
  state: LibraryEditsState<Db>,
  replay: (latest: Db) => readonly Op[] | Promise<readonly Op[]>,
  deps: LibraryEditsDeps<Db, Op>
): Promise<number> => {
  const log = deps.log ?? (() => undefined);
  for (let attempt = 1; ; attempt += 1) {
    try {
      const version = await deps.publish(state.db, state.baseVersion);
      state.baseVersion = version;
      log(`published library snapshot v${version}`);
      return version;
    } catch (error) {
      const failed = `publish on v${state.baseVersion} failed (${errorText(error)})`;
      if (!deps.isConflict(error)) {
        log(failed);
        throw error;
      }
      if (attempt >= LIBRARY_PUBLISH_ATTEMPTS) {
        log(`${failed}; giving up after ${attempt} tries`);
        throw error;
      }
      log(`${failed}; replaying on the latest snapshot (try ${attempt} of ${LIBRARY_PUBLISH_ATTEMPTS})`);
    }
    const latest = await deps.loadLatest();
    let ops: readonly Op[];
    try {
      ops = await replay(latest.db);
      await deps.applyOps(latest.db, ops);
    } catch (replayError) {
      deps.close?.(latest.db);
      throw replayError;
    }
    deps.close?.(state.db);
    state.db = latest.db;
    state.baseVersion = latest.baseVersion;
    log(`replayed ${ops.length} op(s) on v${latest.baseVersion}`);
  }
};

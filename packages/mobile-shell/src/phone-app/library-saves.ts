// Saving a change from a library app's phone: the change becomes library ops on the phone's open copy, which is
// published as the account's next encrypted snapshot. The loop is the one every library app shares
// (`publishLibraryEdits`, @space/shared) and the snapshot steps are the shared platform-neutral ones
// (@space/library-db-definition/snapshotPublish); this module only orders the saves and undoes a failed one, so it runs
// in a test without React Native.
import { publishLibraryEdits } from "@space/shared/libraryEdits";
import { isLibraryPublishConflict } from "@space/shared/libraryPublishConflict";
import { publishLibrarySnapshotWith, type LibrarySnapshotPublishDeps } from "@space/library-db-definition/snapshotPublish";

export type PhoneLibraryStatement = { readonly sql: string; readonly params: readonly unknown[] };

export type PhoneLibrarySaverDeps<Library extends { baseVersion: number }, Op> = {
  /** Names the app in the log lines (`[parrot-save] …`). */
  app: string;
  /** The library open on the phone now, with the server version it was read at. */
  current: () => Promise<Library>;
  /** Downloads and opens the account's latest snapshot in place of the open one (another device published first). */
  loadLatest: () => Promise<Library>;
  /** The statements that write `ops` into `library`, after any schema steps they need. */
  statementsFor: (library: Library, ops: readonly Op[]) => readonly PhoneLibraryStatement[];
  /** Runs the statements on the open library in one transaction. */
  run: (statements: readonly PhoneLibraryStatement[]) => Promise<void>;
  /** The open library's SQLite file, every change written. */
  readBytes: () => Promise<Uint8Array>;
  /** Marks the open library as the server's `version` once it is published. */
  published: (version: number) => void;
  /** After a failed save: the server's library again, so the screens never show a change the server lacks. */
  reload: () => Promise<void>;
  /**
   * Copies the open library before a save changes it; the function it returns puts that copy back. Used when the
   * server's library cannot be opened after a failed save (no connection), so the change is still undone. The app
   * ending before `published` undoes it too, at the next start.
   */
  keep: () => Promise<() => Promise<void>>;
  /**
   * The open library changed (a change was written into it or undone, or a save landed at a new version): the screens
   * read it again at once.
   */
  changed: () => void;
  snapshot: LibrarySnapshotPublishDeps;
  log?: (message: string) => void;
};

/** Plans a change on the library open now; run again on a newer library after another device published first. */
export type PhoneOpsBuild<Library, Op> = (library: Library) => readonly Op[] | Promise<readonly Op[]>;

export type PhoneLibrarySaver<Library, Op> = {
  /** Runs a whole save (planning, storage, publish) after the ones before it. */
  serial: <T>(task: () => Promise<T>) => Promise<T>;
  /** From inside `serial`: applies `ops` and publishes them, resolving to the published version. */
  publish: (label: string, ops: readonly Op[], build: PhoneOpsBuild<Library, Op>) => Promise<number>;
  /** Plans `build` on the open library and publishes it, in turn. */
  save: (label: string, build: PhoneOpsBuild<Library, Op>) => Promise<number>;
};

/**
 * One save at a time, each built on the library the previous one left. On any failure the server's library is opened
 * again and the error rethrown (the screen undoes its change and says so).
 */
export const createPhoneLibrarySaver = <Library extends { baseVersion: number }, Op>(deps: PhoneLibrarySaverDeps<Library, Op>): PhoneLibrarySaver<Library, Op> => {
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(task: () => Promise<T>): Promise<T> => {
    const next = queue.then(task, task);
    queue = next.catch(() => undefined);
    return next;
  };
  const publish = async (label: string, ops: readonly Op[], build: PhoneOpsBuild<Library, Op>): Promise<number> => {
    const opened = await deps.current();
    let restore = await deps.keep();
    try {
      // The change shows at once: written into the open copy, then published in the background.
      await deps.run(deps.statementsFor(opened, ops));
      deps.changed();
      const version = await publishLibraryEdits({ db: opened, baseVersion: opened.baseVersion }, build, {
        loadLatest: async () => {
          const latest = await deps.loadLatest();
          // The change is written into this one next: it is the library to go back to from here.
          restore = await deps.keep();
          return { db: latest, baseVersion: latest.baseVersion };
        },
        applyOps: async (library, replayed) => {
          await deps.run(deps.statementsFor(library, replayed));
          deps.changed();
        },
        publish: async (_library, baseVersion) => (await publishLibrarySnapshotWith(await deps.readBytes(), baseVersion, deps.snapshot)).version,
        isConflict: isLibraryPublishConflict,
        log: (message) => deps.log?.(`[${deps.app}-publish] ${message}`),
      });
      deps.published(version);
      // The publish may have landed on another device's newer library (opened by `loadLatest`): the screens that read
      // by version read that one now, not at the next restart.
      deps.changed();
      return version;
    } catch (error) {
      deps.log?.(`[${deps.app}-save] ${label} not saved (${error instanceof Error ? error.message : String(error)})`);
      try {
        await deps.reload();
      } catch (reloadError) {
        deps.log?.(`[${deps.app}-save] reload after the failed save failed (${String(reloadError)}); putting the copy from before the change back`);
        await restore().catch((restoreError: unknown) => deps.log?.(`[${deps.app}-save] putting the copy back failed (${String(restoreError)})`));
      }
      deps.changed();
      throw error;
    }
  };
  const save = (label: string, build: PhoneOpsBuild<Library, Op>): Promise<number> =>
    serial(async () => publish(label, await build(await deps.current()), build));
  return { serial, publish, save };
};

import { mkdir } from "node:fs/promises";

/** What "Open log folder" answers the window: the folder it opened, or why the system could not open it. */
export type LogFolderOpenResult = { ok: true; path: string } | { ok: false; path: string; error: string };

/**
 * UX-SUP-08: Settings > Help & feedback "Open log folder" in Badger desktop and Parrot desktop. Main creates the logs
 * folder when it is missing (a first run that has not written a line yet) and hands it to the system file manager
 * (Electron's `shell.openPath`, which answers "" on success and the reason otherwise). Each app passes its own channel.
 */
export const registerLogFolderIpc = (
  ipc: { handle(channel: string, listener: () => Promise<LogFolderOpenResult>): void },
  channel: string,
  deps: {
    /** The logs folder, `<userData>/logs`. */
    dir: string;
    /** Electron's `shell.openPath`. */
    openPath: (path: string) => Promise<string>;
    log: (line: string) => void;
    makeDir?: (dir: string) => Promise<unknown>;
  },
) => {
  const makeDir = deps.makeDir ?? ((dir: string) => mkdir(dir, { recursive: true }));
  const open = async (): Promise<LogFolderOpenResult> => {
    deps.log(`[log-folder] opening ${deps.dir}`);
    try {
      await makeDir(deps.dir);
      const error = await deps.openPath(deps.dir);
      if (!error) {
        deps.log(`[log-folder] opened ${deps.dir}`);
        return { ok: true, path: deps.dir };
      }
      deps.log(`[log-folder] the system could not open ${deps.dir}: ${error}`);
      return { ok: false, path: deps.dir, error };
    } catch (failure) {
      const error = failure instanceof Error ? failure.message : String(failure);
      deps.log(`[log-folder] could not open ${deps.dir}: ${error}`);
      return { ok: false, path: deps.dir, error };
    }
  };
  ipc.handle(channel, open);
  return { open };
};

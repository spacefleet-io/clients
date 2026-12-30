/**
 * How the library opens at a start (OFFL-NET-01, PAR-OFFL-03): from the sealed copy on this computer, at once, with the
 * server's library read behind it. Electron-free: `index.ts` hands in where the copy lives and what the window hears.
 */
import { createSaveChain } from "@space/desktop-shell/save-chain";
import { openLibraryCopy, removeLibraryCopy, saveLibraryCopy } from "@space/library-db-runtime/libraryCopy";

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

type Lines = { log: (line: string) => void; fail: (line: string) => void };

/** The library's copy in `dir`: written, read and removed one at a time, so a write never outlives a sign-out. */
export const createLibraryCopy = ({ dir, log, fail }: Lines & { dir: string }) => {
  const turns = createSaveChain();
  /** What the file holds, once known. */
  let held: { key: string; version: number | null } | null = null;
  /** The newest write or removal asked: an older write still waiting its turn is skipped. */
  let asked = 0;
  return {
    keep: (key: string, dbBytes: Uint8Array, version: number | null): Promise<void> => {
      const turn = ++asked;
      return turns
        .run(async () => {
          if (turn !== asked || (version !== null && held?.key === key && held.version === version)) return;
          held = null;
          await saveLibraryCopy(dir, key, dbBytes, version);
          held = { key, version };
          log(`[kept] library v${version ?? "none"} kept on this computer`);
        })
        .catch((error: unknown) => fail(`[kept] could not keep the library on this computer: ${errorText(error)}`));
    },
    open: (key: string) =>
      turns.run(async () => {
        const copy = await openLibraryCopy(dir, key);
        if (copy) held = { key, version: copy.version };
        return copy;
      }),
    remove: (): Promise<void> => {
      asked += 1;
      return turns
        .run(async () => {
          held = null;
          await removeLibraryCopy(dir);
        })
        .catch((error: unknown) => fail(`[kept] could not remove the library kept on this computer: ${errorText(error)}`));
    },
  };
};

/**
 * The window's first read of the library: the copy when there is one, and the server's library when it comes. Without a
 * copy the window waits for the server. Reads of one session asked meanwhile share the first one's answer.
 */
export const createFirstOpen = <Result>(options: {
  /** Opens the copy as the library shown; false when there is none. */
  openCopy: () => Promise<boolean>;
  /** Reads the server's library and makes it the one shown. */
  load: () => Promise<Result>;
  shown: () => Promise<Result>;
  version: () => number | null;
  /** The library shown is another one than the window was given: it must read it again. */
  changed: () => void;
  fail: (line: string) => void;
}) => {
  let opening: { session: string; result: Promise<Result> } | null = null;

  const follow = async (first: number | null) => {
    try {
      await options.load();
      if (options.version() !== first) options.changed();
    } catch (error) {
      options.fail(`[library] could not follow the server's library: ${errorText(error)}`);
    }
  };

  const open = async () => {
    if (!(await options.openCopy())) return options.load();
    const first = options.version();
    const result = await options.shown();
    void follow(first);
    return result;
  };

  return (session: string): Promise<Result> => {
    if (opening?.session === session) return opening.result;
    const mine = { session, result: open() };
    opening = mine;
    const settled = () => {
      if (opening === mine) opening = null;
    };
    mine.result.then(settled, settled);
    return mine.result;
  };
};

// Where adding music stands on the phone (PAR-UP-17): nothing open, the picked files being read, or their review. Kept
// outside the page that shows it, so files can also arrive from another app.
import type { PickedFile } from "@space/mobile-upload";
import type { AddMusicReview } from "./addMusicReview";

export type AddMusicFlowState =
  /** `problem`: why the last pick opened no review. */
  | { step: "idle"; problem: "unreadable" | "library" | null }
  | { step: "reading"; done: number; total: number }
  | { step: "review"; review: AddMusicReview };

type FlowDeps = {
  /** Waits for the account's library, making it when it has none; false when it cannot open. */
  openLibrary: () => Promise<boolean>;
  openReview: (picked: readonly PickedFile[], options: { onProgress: (done: number, total: number) => void; signal: AbortSignal }) => Promise<AddMusicReview>;
  releaseFile: (file: PickedFile) => Promise<void>;
  /** No picked file is being read or reviewed any more. */
  onIdle: () => void;
  log: (event: string, detail: Record<string, unknown>) => void;
};

export type AddMusicFlow = {
  state: () => AddMusicFlowState;
  subscribe: (listener: () => void) => () => void;
  /**
   * Reads picked files and opens their review; the files go back when it does not open. Files that arrive while others
   * are read or reviewed wait for their turn.
   */
  open: (picked: readonly PickedFile[]) => Promise<void>;
  stopReading: () => void;
  /** The review was answered: imported or cancelled. */
  closeReview: () => void;
  /** Sign-out: what was picked goes back, nothing is imported. */
  stop: () => void;
};

export const createAddMusicFlow = ({ openLibrary, openReview, releaseFile, onIdle, log }: FlowDeps): AddMusicFlow => {
  let state: AddMusicFlowState = { step: "idle", problem: null };
  let reading: AbortController | null = null;
  let waiting: readonly PickedFile[] = [];
  let stopped = false;
  const listeners = new Set<() => void>();
  const set = (next: AddMusicFlowState) => {
    state = next;
    for (const listener of [...listeners]) listener();
    if (next.step !== "idle") return;
    if (waiting.length === 0) return onIdle();
    const picked = waiting;
    waiting = [];
    void open(picked);
  };
  const release = (files: readonly PickedFile[]) => {
    for (const file of files) releaseFile(file).catch((error: unknown) => log("add_music.release_failed", { error: String(error) }));
  };

  const open = async (picked: readonly PickedFile[]): Promise<void> => {
    if (stopped) return release(picked);
    if (state.step !== "idle") {
      waiting = [...waiting, ...picked];
      return;
    }
    const run = new AbortController();
    reading = run;
    set({ step: "reading", done: 0, total: 0 });
    let problem: "unreadable" | "library" = "library";
    try {
      const opened = await openLibrary();
      if (!opened || run.signal.aborted) {
        release(picked);
      } else {
        problem = "unreadable";
        const review = await openReview(picked, {
          signal: run.signal,
          onProgress: (done, total) => {
            if (!run.signal.aborted) set({ step: "reading", done, total });
          },
        });
        if (!run.signal.aborted) return set({ step: "review", review });
        await review.calls.cancelImport();
      }
    } catch (error) {
      if (problem === "library") release(picked);
      if (!run.signal.aborted) log("add_music.open_failed", { problem, error: String(error) });
    } finally {
      if (reading === run) reading = null;
    }
    if (!run.signal.aborted) set({ step: "idle", problem });
  };

  return {
    state: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },

    open,

    stopReading: () => {
      if (!reading) return;
      reading.abort();
      reading = null;
      set({ step: "idle", problem: null });
    },

    closeReview: () => {
      if (state.step === "review") set({ step: "idle", problem: null });
    },

    stop: () => {
      stopped = true;
      release(waiting);
      waiting = [];
      reading?.abort();
      reading = null;
      if (state.step === "review") {
        void state.review.calls.cancelImport().catch((error: unknown) => log("add_music.cancel_failed", { error: String(error) }));
      }
      listeners.clear();
    },
  };
};

type LibraryStatus = "idle" | "loading" | "ready" | "missing" | "error";
/** A library that has not opened by then is told as such: the reading never waits on a dead connection. */
const LIBRARY_WAIT_MS = 30_000;

/**
 * Waits for the account's library to be open. An account that only used Badger has none: it is made here, once the user
 * picked songs, so looking at the picker creates nothing.
 */
export const openLibraryForSongs = async (library: {
  status: () => LibraryStatus;
  /** Runs at each change of the status. */
  subscribe: (listener: (status: LibraryStatus) => void) => () => void;
  create: () => Promise<void>;
  reload: () => void;
}): Promise<boolean> => {
  // Executor form: the app's runtime code does not rely on `Promise.withResolvers` under Hermes.
  const next = (wanted: readonly LibraryStatus[]) =>
    new Promise<LibraryStatus>((resolve) => {
      const settle = (status: LibraryStatus) => {
        unsubscribe();
        clearTimeout(deadline);
        resolve(status);
      };
      const unsubscribe = library.subscribe((status) => {
        if (wanted.includes(status)) settle(status);
      });
      const deadline = setTimeout(() => settle("error"), LIBRARY_WAIT_MS);
    });

  let status = library.status();
  if (status !== "ready" && status !== "missing") {
    const settled = next(["ready", "missing", "error"]);
    if (status !== "loading") library.reload();
    status = await settled;
  }
  if (status === "missing") {
    await library.create();
    const opened = next(["ready", "error"]);
    library.reload();
    status = await opened;
  }
  return status === "ready";
};

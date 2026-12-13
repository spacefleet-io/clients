/**
 * INGS-AWAKE-01: while an import is still being processed or uploaded, the computer does not go to sleep, so a user
 * can start a big import and walk away. Once no work is left, the computer may sleep again.
 *
 * Uses Electron's `powerSaveBlocker` with "prevent-app-suspension" (macOS, Windows and Linux): the system stays awake
 * but the screen may still dim and turn off. Electron-free: each app hands in the blocker and says, per source of
 * work, whether it is busy; the computer stays awake while any source is.
 */

/** The part of Electron's `powerSaveBlocker` this uses. */
export type PowerSaveBlockerLike = {
  start: (type: "prevent-app-suspension") => number;
  stop: (id: number) => void;
  isStarted: (id: number) => boolean;
};

export type KeepAwake = {
  /** Says whether `source` (e.g. "runtime-jobs", "import") has work still to process or upload. */
  set: (source: string, busy: boolean) => void;
  /** True while the computer is kept awake. */
  active: () => boolean;
  /** Lets the computer sleep again and forgets every source (on quit). */
  release: (reason: string) => void;
};

export const createKeepAwake = (deps: { blocker: PowerSaveBlockerLike; log: (line: string) => void }): KeepAwake => {
  const busy = new Set<string>();
  let blockerId: number | null = null;

  /** Ends the blocker; returns its id for the caller's log line, or null when none was running. */
  const stop = (): number | null => {
    if (blockerId === null) return null;
    const ended = blockerId;
    if (deps.blocker.isStarted(ended)) deps.blocker.stop(ended);
    blockerId = null;
    return ended;
  };

  const apply = (source: string, sourceBusy: boolean) => {
    if (busy.size === 0) {
      const ended = stop();
      if (ended !== null) deps.log(`[keep-awake] stop: ${source} has no work left (blocker ${ended})`);
      return;
    }
    // A blocker the system ended on its own is started again.
    if (blockerId !== null && deps.blocker.isStarted(blockerId)) return;
    try {
      blockerId = deps.blocker.start("prevent-app-suspension");
      deps.log(
        `[keep-awake] start: ${source} ${sourceBusy ? "has work" : "has no work left"}; busy: ${[...busy].join(", ")} (blocker ${blockerId})`
      );
    } catch (error) {
      blockerId = null;
      deps.log(`[keep-awake] start failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  return {
    set: (source, value) => {
      const started = blockerId !== null && deps.blocker.isStarted(blockerId);
      if (busy.has(source) === value && (!value || started)) return;
      if (value) busy.add(source);
      else busy.delete(source);
      apply(source, value);
    },
    active: () => blockerId !== null && deps.blocker.isStarted(blockerId),
    release: (reason) => {
      busy.clear();
      const ended = stop();
      if (ended !== null) deps.log(`[keep-awake] stop: ${reason} (blocker ${ended})`);
    },
  };
};

/** A job still to process or upload: waiting its turn or running. Ended and interrupted jobs do no work. */
export const isJobStillWorking = (job: { status: string }): boolean => job.status === "queued" || job.status === "running";

export type JobWorkWatch = {
  /** Looks at the jobs now (call it when a job changes); one look at a time. */
  check: () => Promise<void>;
  stop: () => void;
};

/**
 * Looks at an app's jobs now and every `intervalMs`, and tells `keepAwake` whether `source` still has work. A list
 * that cannot be read (runtime down, signed out) keeps the last answer: one failed look does not let the computer
 * sleep in the middle of an upload.
 */
export const watchJobsForKeepAwake = (deps: {
  keepAwake: KeepAwake;
  source: string;
  list: () => Promise<readonly { status: string }[] | null>;
  log: (line: string) => void;
  intervalMs?: number;
}): JobWorkWatch => {
  let looking = false;
  let again = false;
  const check = async (): Promise<void> => {
    if (looking) {
      again = true;
      return;
    }
    looking = true;
    try {
      do {
        again = false;
        let jobs: readonly { status: string }[] | null = null;
        try {
          jobs = await deps.list();
        } catch (error) {
          deps.log(`[keep-awake] ${deps.source} jobs not read: ${error instanceof Error ? error.message : String(error)}`);
        }
        if (jobs) deps.keepAwake.set(deps.source, jobs.some(isJobStillWorking));
      } while (again);
    } finally {
      looking = false;
    }
  };
  const timer = setInterval(() => void check(), deps.intervalMs ?? 15_000);
  timer.unref?.();
  void check();
  return { check, stop: () => clearInterval(timer) };
};

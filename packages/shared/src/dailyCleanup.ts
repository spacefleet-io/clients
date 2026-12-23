/**
 * STOR-PLACE-06: runs an app's leftover clean-up in the background, once a day at most. A failure is only logged and
 * waits for the next day; a run that judged nothing (null: the library was not current) does not use up the day.
 * Portable: no DOM, no node:*.
 */
export const DAILY_CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
/** Lets the app's first screens and its other start-up work go first. */
export const DAILY_CLEANUP_DELAY_MS = 60_000;

export type DailyCleanup = {
  /** The library is open: runs shortly, unless a run finished less than a day ago. */
  kick: () => void;
  stop: () => void;
};

export const createDailyCleanup = (deps: {
  run: () => Promise<object | null>;
  /** When the last run finished, in ms; 0 when none did. */
  readLast: () => number | Promise<number>;
  writeLast: (at: number) => void | Promise<void>;
  onDone: (result: object) => void;
  onError: (reason: string) => void;
}): DailyCleanup => {
  let stopped = false;
  let running = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const runDue = async () => {
    if (stopped || running) return;
    running = true;
    try {
      const age = Date.now() - (await deps.readLast());
      // A clock set back leaves a time in the future: it does not count.
      if (stopped || (age >= 0 && age < DAILY_CLEANUP_INTERVAL_MS)) return;
      const result = await deps.run().catch((error: unknown) => {
        deps.onError(error instanceof Error ? error.message : String(error));
        return "failed" as const;
      });
      if (result !== "failed") deps.onDone(result ?? { skipped: "library_not_current" });
      if (result && !stopped) await deps.writeLast(Date.now());
    } catch (error) {
      deps.onError(error instanceof Error ? error.message : String(error));
    } finally {
      running = false;
    }
  };

  return {
    kick: () => {
      if (stopped || timer) return;
      timer = setTimeout(() => {
        timer = null;
        void runDue();
      }, DAILY_CLEANUP_DELAY_MS);
    },
    stop: () => {
      stopped = true;
      clearTimeout(timer ?? undefined);
    },
  };
};

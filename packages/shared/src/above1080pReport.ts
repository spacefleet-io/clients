/**
 * ACCT-SCALE-01: while the automatic plan is on, an app that can read the library tells the server one yes or no: does it
 * hold videos above 1080p? The plan then never moves below Standard under them. Asked and sent only while the plan is on
 * (PRIV-SRV-02). An answer that never arrives counts as yes, so a failure only waits for the next change.
 * Portable: no DOM, no node:*.
 */
export const ABOVE_1080P_REPORT_DELAY_MS = 30_000;
/** At most one read of the account per this long, however often the library changes. */
export const ABOVE_1080P_REPORT_INTERVAL_MS = 10 * 60_000;

export type Above1080pReports = {
  /** The library opened or changed: answers shortly. */
  changed: () => void;
  stop: () => void;
};

export const createAbove1080pReports = (deps: {
  token: () => string | null;
  /** Null when the library cannot be judged yet (an import runs, or this copy is behind the server): asked again later. */
  readStored: () => Promise<boolean | null>;
  readStatus: (token: string) => Promise<{ autoScale: object | null }>;
  report: (token: string, stored: boolean) => Promise<{ kept: boolean }>;
  onDone: (result: { stored: boolean; kept: boolean }) => void;
  onSkipped: (reason: "library_not_ready" | "account_changed") => void;
  onError: (reason: string) => void;
}): Above1080pReports => {
  let stopped = false;
  let running = false;
  let changedWhileRunning = false;
  let lastRunAt: number | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  /** False when the library must be read again later. */
  const answer = async (): Promise<boolean> => {
    const token = deps.token();
    if (!token) return true;
    const { autoScale } = await deps.readStatus(token);
    if (stopped || autoScale === null) return true;
    const stored = await deps.readStored();
    if (stopped) return true;
    if (stored === null) {
      deps.onSkipped("library_not_ready");
      return false;
    }
    if (deps.token() !== token) {
      deps.onSkipped("account_changed");
      return false;
    }
    deps.onDone({ stored, kept: (await deps.report(token, stored)).kept });
    return true;
  };

  const run = async () => {
    timer = null;
    running = true;
    changedWhileRunning = false;
    lastRunAt = Date.now();
    let answered = true;
    try {
      answered = await answer();
    } catch (error) {
      deps.onError(error instanceof Error ? error.message : String(error));
    } finally {
      running = false;
    }
    if (!answered || changedWhileRunning) schedule();
  };

  const schedule = () => {
    if (stopped || timer) return;
    const now = Date.now();
    const sinceLast = lastRunAt === null ? Infinity : Math.max(0, now - lastRunAt);
    timer = setTimeout(() => void run(), Math.max(ABOVE_1080P_REPORT_DELAY_MS, ABOVE_1080P_REPORT_INTERVAL_MS - sinceLast));
  };

  return {
    changed: () => {
      if (running) changedWhileRunning = true;
      else schedule();
    },
    stop: () => {
      stopped = true;
      clearTimeout(timer ?? undefined);
    },
  };
};

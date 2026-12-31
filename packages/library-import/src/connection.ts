import { classifyUploadError } from "@space/shared/uploadErrors";

const FIRST_WAIT_MS = 1_000;
const LONGEST_WAIT_MS = 30_000;

/** Resolves after `ms`, or at once on abort. */
export const pause = (ms: number, signal?: AbortSignal): Promise<void> => {
  const { promise, resolve } = Promise.withResolvers<void>();
  if (ms <= 0 || signal?.aborted) {
    resolve();
    return promise;
  }
  const done = () => {
    clearTimeout(timer);
    signal?.removeEventListener("abort", done);
    resolve();
  };
  const timer = setTimeout(done, ms);
  signal?.addEventListener("abort", done, { once: true });
  return promise;
};

export type ConnectionHold = {
  /**
   * `work`, tried again without limit while only the connection or the server is at fault. Any other error is thrown at
   * once, and the last one as soon as the import or `signal` stops.
   */
  run: <T>(work: () => Promise<T>, signal?: AbortSignal) => Promise<T>;
};

export type ConnectionHoldOptions = {
  log: (message: string) => void;
  /** True when the first piece of work starts waiting, false when none waits any more. */
  onChange: (waiting: boolean) => void;
  /** The import's own stop. */
  signal?: AbortSignal;
  wait?: (ms: number, signal?: AbortSignal) => Promise<void>;
};

/** INGS-RESUME-01: a lost connection pauses an import instead of failing its files. The wait doubles from 1 s to 30 s. */
export const createConnectionHold = ({ log, onChange, signal, wait = pause }: ConnectionHoldOptions): ConnectionHold => {
  let held = 0;
  let back = new AbortController();
  return {
    async run(work, workSignal) {
      const stops = [signal, workSignal].filter((stop) => stop !== undefined);
      const stopped = () => stops.some((stop) => stop.aborted);
      let delay = FIRST_WAIT_MS;
      let holding = false;
      try {
        for (;;) {
          try {
            const done = await work();
            if (holding) {
              // The connection is back: the others need not sit out their wait.
              back.abort();
              back = new AbortController();
            }
            return done;
          } catch (error) {
            if (stopped() || classifyUploadError(error) !== "connection") throw error;
            if (!holding) {
              holding = true;
              held += 1;
              if (held === 1) {
                log(`connection lost (${error instanceof Error ? error.message : String(error)}); what is left waits for it`);
                onChange(true);
              }
            }
            const again = back.signal;
            await wait(delay, AbortSignal.any([...stops, again]));
            if (stopped()) throw error;
            delay = again.aborted ? FIRST_WAIT_MS : Math.min(delay * 2, LONGEST_WAIT_MS);
          }
        }
      } finally {
        if (holding) {
          held -= 1;
          if (held === 0) {
            log(stopped() ? "the wait for the connection ends with the import" : "nothing waits for the connection any more");
            onChange(false);
          }
        }
      }
    },
  };
};

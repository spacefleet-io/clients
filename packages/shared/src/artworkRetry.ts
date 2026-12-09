/**
 * Reading a picture again after its read failed (UX-WAIT-05). On a flaky connection (a train, a weak signal) a poster's
 * download fails while the next one gets through; a tile that took that one failure as final kept its fallback for the
 * whole session. Every app's artwork hook (Badger desktop, phone and TV, web player) reads through this: the tile shows
 * its fallback after a failed read and the picture fades in over it once a later read gets through (`artworkReducer`).
 *
 * The waits grow, so a picture that is really gone costs one read a minute, not one per render, and the reads never
 * stop while the tile is shown: an outage on a train lasts longer than any fixed count of tries. The hook also starts a
 * new run when the device comes back online, so a recovered picture does not wait for the next minute.
 * Built on the shared retry loop (`./retry`, REL-FAM-03).
 */
import { retry } from "./retry";

/** Waits before the 2nd, 3rd, … read of a picture; the last one repeats for as long as the tile is shown. */
export const ARTWORK_RETRY_BACKOFF_MS = [2_000, 5_000, 10_000, 20_000, 40_000, 60_000] as const;

export type ArtworkRetryTimers = {
  set: (callback: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
};

export type ArtworkRetryMiss = { attempt: number; waitMs: number; error: unknown };

export type ArtworkRetryRun = {
  /** The picture's address, or null: no picture, or the run was cancelled. Never rejects. */
  done: Promise<string | null>;
  /** Stops the run (the tile went away or shows another title): no further read starts. */
  cancel: () => void;
};

const defaultTimers: ArtworkRetryTimers = {
  set: (callback, ms) => setTimeout(callback, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

class ArtworkRetryCancelled extends Error {
  constructor() {
    super("artwork retry cancelled");
    this.name = "ArtworkRetryCancelled";
  }
}

export const artworkRetryWaitMs = (attempt: number): number =>
  ARTWORK_RETRY_BACKOFF_MS[Math.min(Math.max(attempt, 1), ARTWORK_RETRY_BACKOFF_MS.length) - 1];

/**
 * Runs `read` until it answers or the run is cancelled. A thrown read is a failure worth another try (the network, a
 * timeout, a busy server): `onMiss` is told (the tile shows its fallback meanwhile) and the read runs again after
 * `artworkRetryWaitMs`, with no limit on the tries. A read that returns null means there is no picture to show: the run
 * ends there, without another try.
 */
export const readArtworkWithRetry = (
  read: (attempt: number) => Promise<string | null>,
  options: {
    onMiss?: (miss: ArtworkRetryMiss) => void;
    timers?: ArtworkRetryTimers;
  } = {},
): ArtworkRetryRun => {
  const timers = options.timers ?? defaultTimers;
  let cancelled = false;
  let pendingWait: { handle: unknown; reject: (error: unknown) => void } | null = null;

  const sleep = (ms: number) => {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    if (cancelled) {
      reject(new ArtworkRetryCancelled());
      return promise;
    }
    const handle = timers.set(() => {
      pendingWait = null;
      resolve();
    }, ms);
    pendingWait = { handle, reject };
    return promise;
  };

  const done = retry(
    async (attempt) => {
      if (cancelled) throw new ArtworkRetryCancelled();
      return read(attempt);
    },
    {
      attempts: Number.POSITIVE_INFINITY,
      retryable: (error) => !(error instanceof ArtworkRetryCancelled) && !cancelled,
      backoffMs: (attempt) => artworkRetryWaitMs(attempt),
      onRetry: ({ attempt, waitMs, error }) => {
        if (!cancelled) options.onMiss?.({ attempt, waitMs, error });
      },
      sleep,
    },
  ).catch(() => null);

  return {
    done: done.then((url) => (cancelled ? null : url)),
    cancel: () => {
      if (cancelled) return;
      cancelled = true;
      const wait = pendingWait;
      pendingWait = null;
      if (wait) {
        timers.clear(wait.handle);
        wait.reject(new ArtworkRetryCancelled());
      }
    },
  };
};

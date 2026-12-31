import type { LibraryEditsState } from "@space/shared/libraryEdits";

/** PAR-UP-14: a publish goes out once this many jobs wait for one... */
const PUBLISH_BATCH_JOBS = 8;
/** ...or this long after the first of them, or at once when nothing else of the import can join it. */
const PUBLISH_BATCH_MS = 2000;
/** Publishes that may fail in a row before the jobs waiting for them fail. */
const PUBLISH_FAILURES_IN_A_ROW = 5;

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export type LibraryWriterOptions<Db extends { close: () => void }, Op> = {
  batchJobs?: number;
  batchMs?: number;
  log: (message: string) => void;
  applyOps: (db: Db, ops: Op[]) => void;
  /** Publishes the library with `replay`'s ops on it; resolves to the version it went out as. */
  save: (state: LibraryEditsState<Db>, replay: (latest: Db) => Op[]) => Promise<number>;
  /** True when some live job may still add ops to the next publish soon; `waiting`: the jobs waiting for that publish. */
  othersBusy: (waiting: ReadonlySet<string>) => boolean;
  /** Ops found beside the jobs that join each publish, made just before it. */
  extraOps?: (db: Db) => Op[];
  /** An op as it is replayed on the latest library (the same op without it). */
  replayOp?: (latest: Db, op: Op) => Op;
  /**
   * Runs one publish in the app's save queue. A publish beside the queue makes the app's own saves lose twice in a row
   * and fail with version_conflict. Without it, publishes go out at once.
   */
  saveTurn?: (save: () => Promise<void>) => Promise<void>;
  /**
   * Runs one publish again until the connection is back (INGS-RESUME-01). It waits outside the save turn, so the app's
   * own saves are not held behind an import.
   */
  whenConnected?: <T>(work: () => Promise<T>) => Promise<T>;
  /** The import stops: a failed publish is not tried again. */
  signal?: AbortSignal;
  /** A publish went out, still inside the save turn: `db` is the writer's own and changes after this returns. */
  onPublished?: (published: { version: number; db: Db }) => void | Promise<void>;
  /** The last publish of the import starts. */
  onLastPublish?: () => void;
  /** A publish is over and its jobs know. */
  onPublishEnd?: (version: number) => void;
};

export type LibraryWriter<Db, Op> = {
  /** Starts on the account's latest library. */
  open: (state: LibraryEditsState<Db>) => void;
  isOpen: () => boolean;
  db: () => Db;
  /** Applies the ops `build` makes from the library as it is now, once no publish is out; they go out with the next publish. */
  apply: (build: (library: Db) => Op[]) => Promise<Op[]>;
  /** Resolves once the ops applied so far (this job's) are published. */
  published: (jobId: string) => Promise<void>;
  /** Looks again whether a publish can go out now (a job ended, or waits for another). */
  schedule: () => void;
  /** Publishes what is left, as the last publish of the import: its failure fails the import. */
  publishLast: () => Promise<void>;
  close: () => void;
};

/**
 * The one writer of an import's library. It waits while a publish is out (a publish that meets another device's save
 * swaps the library for the latest one and would drop ops applied meanwhile), and jobs are published in batches
 * (PAR-UP-14). A job's `published` resolves once its ops are out.
 */
export const createLibraryWriter = <Db extends { close: () => void }, Op>(options: LibraryWriterOptions<Db, Op>): LibraryWriter<Db, Op> => {
  const { log } = options;
  const batchJobs = Math.max(1, options.batchJobs ?? PUBLISH_BATCH_JOBS);
  const batchMs = options.batchMs ?? PUBLISH_BATCH_MS;
  let state: LibraryEditsState<Db> | null = null;
  let pending: Op[] = [];
  let waiters: Array<{ resolve: () => void; reject: (error: unknown) => void }> = [];
  const waiting = new Set<string>();
  let publishing: Promise<void> | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let failures = 0;

  const db = () => {
    if (!state) throw new Error("the import has not opened the library yet");
    return state.db;
  };

  const applyNow = (ops: Op[]) => {
    if (!ops.length) return;
    options.applyOps(db(), ops);
    pending.push(...ops);
  };

  const schedule = () => {
    if (!state || publishing || (!pending.length && !waiters.length)) return;
    if (waiters.length >= batchJobs || !options.othersBusy(waiting)) {
      void publish(false);
      return;
    }
    timer ??= setTimeout(() => {
      timer = null;
      void publish(false);
    }, batchMs);
  };

  /**
   * Publishes every op applied so far, in one snapshot PUT. Another writer (a save of the app, another device) may
   * publish meanwhile: `save` replays the batch on its snapshot and publishes again. A publish between jobs that still
   * fails keeps its ops for the next one and its jobs waiting; after PUBLISH_FAILURES_IN_A_ROW such failures, the jobs
   * waiting for it fail.
   */
  const publish = (final: boolean): Promise<void> => {
    if (publishing) return publishing.then(() => (final ? publish(true) : undefined));
    if (timer) clearTimeout(timer);
    timer = null;
    const run = async () => {
      if (state && options.extraOps) applyNow(options.extraOps(state.db));
      const batch = pending;
      const batchWaiters = waiters;
      if (!batch.length) {
        for (const waiter of batchWaiters) waiter.resolve();
        waiters = [];
        return;
      }
      pending = [];
      waiters = [];
      if (final) options.onLastPublish?.();
      log(`publishing ${batch.length} op(s) of ${batchWaiters.length} job(s)${final ? " (last publish of the import)" : ""}`);
      let version = 0;
      const { replayOp } = options;
      const save = async () => {
        // The user may stop the import while this publish waits its turn.
        if (!state) throw new Error("the import was closed before this publish");
        version = await options.save(state, (latest) => (replayOp ? batch.map((op) => replayOp(latest, op)) : batch));
        if (state) await options.onPublished?.({ version, db: state.db });
      };
      try {
        const send = () => (options.saveTurn ? options.saveTurn(save) : save());
        await (options.whenConnected ? options.whenConnected(send) : send());
      } catch (error) {
        if (!state) {
          log(`publish of ${batch.length} op(s) dropped: ${errorText(error)}`);
          for (const waiter of batchWaiters) waiter.reject(error);
          if (final) throw error;
          return;
        }
        pending = [...batch, ...pending];
        failures += 1;
        if (final || failures >= PUBLISH_FAILURES_IN_A_ROW || options.signal?.aborted) {
          for (const waiter of batchWaiters) waiter.reject(error);
          if (final) throw error;
          log(`publish failed ${failures} times in a row (${errorText(error)}); its ${batchWaiters.length} job(s) fail, its ${batch.length} op(s) go out with the next publish`);
          return;
        }
        waiters = [...batchWaiters, ...waiters];
        log(`publish failed (${errorText(error)}); its ${batch.length} op(s) go out with the next publish`);
        return;
      }
      failures = 0;
      for (const waiter of batchWaiters) waiter.resolve();
      options.onPublishEnd?.(version);
    };
    const out = run().finally(() => {
      publishing = null;
      // A failed publish between jobs is tried again after the batch wait; never once the import stops, where each try would fail at once.
      if (!options.signal?.aborted && (pending.length || waiters.length)) schedule();
    });
    publishing = out.catch(() => undefined);
    return out;
  };

  return {
    open(opened) {
      state = opened;
    },
    isOpen: () => state !== null,
    db,
    async apply(build) {
      while (publishing) await publishing;
      const ops = build(db());
      applyNow(ops);
      return ops;
    },
    published(jobId) {
      const { promise, resolve, reject } = Promise.withResolvers<void>();
      waiters.push({ resolve, reject });
      waiting.add(jobId);
      schedule();
      return promise.finally(() => waiting.delete(jobId));
    },
    schedule,
    publishLast: () => publish(true),
    close() {
      if (timer) clearTimeout(timer);
      timer = null;
      state?.db.close();
      state = null;
    },
  };
};

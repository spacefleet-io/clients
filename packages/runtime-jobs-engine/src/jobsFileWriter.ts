/**
 * Keeps the runtime jobs file (`runtime_jobs.db`) off the event loop (#7661,
 * RT-JOBS-08).
 *
 * bun:sqlite runs every statement on the calling thread. WAL +
 * `synchronous=NORMAL` avoids the fsync of a commit, but not its write: on a
 * busy disk a `pwrite64` to the `-wal` file blocked the runtime until
 * /runtime/health missed its 2 s limit; the guardian kills a runtime that
 * keeps missing it.
 *
 * So the event loop works on an in-memory copy of the database, and one worker
 * thread owns the file. Every write statement runs on the copy first and is
 * then sent, in order, to the worker, which replays it. Reads never touch the
 * disk. Writes made while the worker is busy go to it together, in one
 * transaction.
 */
import { Worker } from "node:worker_threads";

export type JobsDbStatement = {
  all: (...params: unknown[]) => unknown[];
  run: (...params: unknown[]) => unknown;
  get: (...params: unknown[]) => unknown;
};

export type JobsDb = {
  exec: (sql: string) => unknown;
  close: () => void;
  prepare: (sql: string) => JobsDbStatement;
};

/** One write statement, as run on the in-memory copy. */
type WriteOp = { sql: string; params?: unknown[] };
type TableName = "runtime_jobs" | "runtime_job_steps" | "runtime_job_events";
type Row = Record<string, unknown>;

type WorkerMessage =
  | { type: "rows"; table: TableName; rows: Row[] }
  | { type: "ready"; lastEventId: number }
  | { type: "open-failed"; error: string }
  | { type: "done"; skipped: Array<{ sql: string; error: string }> }
  | { type: "failing"; error: string }
  | { type: "closed"; lost: number; error: string | null };

/** How long `close()` waits for the disk; the runtime's whole shutdown has 3.5 s. */
export const CLOSE_WAIT_MS = 1_500;

/**
 * Plain CommonJS evaluated in the worker, so a bundled or compiled runtime
 * needs no extra file.
 *
 * A transient error (busy, read-only, I/O, disk full, cannot open…) keeps the
 * batch and retries it every second. Any other error can never succeed, so
 * that one statement is skipped and reported.
 */
const WORKER_SOURCE = String.raw`
const { parentPort, workerData } = require("node:worker_threads");
const TRANSIENT = new Set([5, 6, 7, 8, 10, 13, 14]);
const RETRY_MS = 1000;
const ROWS_PER_MESSAGE = 500;
const errorText = (e) => (e && e.message ? e.message : String(e));
const isTransient = (e) => TRANSIENT.has(Number(e && (e.errcode ?? e.errno)) & 255);
const isPragma = (sql) => /^\s*PRAGMA\b/i.test(sql);

let db;
const statements = new Map();
const prepare = (sql) => {
  let statement = statements.get(sql);
  if (!statement) statements.set(sql, (statement = db.prepare(sql)));
  return statement;
};

const open = () => {
  const driver = require(workerData.driver);
  db = workerData.driver === "node:sqlite" ? new driver.DatabaseSync(workerData.path) : new driver.Database(workerData.path);
  db.exec("PRAGMA busy_timeout=5000;");
  db.exec("PRAGMA journal_mode=WAL;");
  db.exec("PRAGMA synchronous=NORMAL;");
  db.exec("PRAGMA foreign_keys=ON;");
  for (const sql of workerData.migrations) db.exec(sql);
  for (const table of ["runtime_jobs", "runtime_job_steps", "runtime_job_events"]) {
    let after = -1;
    for (;;) {
      const rows = prepare("SELECT rowid AS copy_rowid, * FROM " + table + " WHERE rowid > ? ORDER BY rowid LIMIT " + ROWS_PER_MESSAGE).all(after);
      if (rows.length === 0) break;
      after = rows[rows.length - 1].copy_rowid;
      parentPort.postMessage({ type: "rows", table, rows });
    }
  }
  const sequence = prepare("SELECT seq FROM sqlite_sequence WHERE name = 'runtime_job_events'").all();
  parentPort.postMessage({ type: "ready", lastEventId: sequence.length ? sequence[0].seq : 0 });
};

/** Statements not yet committed to the file, oldest first. */
let queue = [];
let retryTimer = null;

/** Commits the queue; returns the error that stopped it, or null. */
const drain = (skipped) => {
  while (queue.length > 0) {
    let count = 0;
    const skippedHere = [];
    try {
      if (isPragma(queue[0].sql)) {
        // Outside a transaction: secure_delete and wal_checkpoint do nothing inside one.
        count = 1;
        prepare(queue[0].sql).all();
      } else {
        db.exec("BEGIN IMMEDIATE");
        for (; count < queue.length && !isPragma(queue[count].sql); count += 1) {
          const op = queue[count];
          try {
            prepare(op.sql).run(...(op.params ?? []));
          } catch (error) {
            if (isTransient(error)) throw error;
            skippedHere.push({ sql: op.sql, error: errorText(error) });
          }
        }
        db.exec("COMMIT");
      }
    } catch (error) {
      try { db.exec("ROLLBACK"); } catch {}
      return error;
    }
    skipped.push(...skippedHere);
    queue = queue.slice(count);
  }
  return null;
};

const work = () => {
  const skipped = [];
  const error = drain(skipped);
  if (!error) {
    parentPort.postMessage({ type: "done", skipped });
    return;
  }
  parentPort.postMessage({ type: "failing", error: errorText(error) });
  retryTimer = setTimeout(work, RETRY_MS);
};

const close = () => {
  clearTimeout(retryTimer);
  let error = drain([]);
  const lost = queue.length;
  try {
    // An open statement would keep the bun:sqlite file, and its -wal, open.
    for (const statement of statements.values()) if (statement.finalize) statement.finalize();
    db.close();
  } catch (closeError) {
    error = error ?? closeError;
  }
  parentPort.postMessage({ type: "closed", lost, error: error ? errorText(error) : null });
  parentPort.close();
};

parentPort.on("message", (msg) => {
  queue.push(...msg.ops);
  if (msg.type === "close") close();
  else work();
});

try {
  open();
} catch (error) {
  parentPort.postMessage({ type: "open-failed", error: errorText(error) });
  parentPort.close();
}
`;

const logEvent = (level: "info" | "warn" | "error", event: string, data: Record<string, unknown>): void =>
  console[level](JSON.stringify({ event: `runtime.jobs.file.${event}`, ...data }));

export type JobsFile = {
  /** The in-memory copy; every write made through it also goes to the file. */
  readonly db: JobsDb;
  /**
   * Resolves once every write made so far is in the file. Also resolves when
   * the file cannot be written now: the writes stay queued and are retried.
   */
  flush(): Promise<void>;
  /** Writes what is left and closes the file; waits {@link CLOSE_WAIT_MS} at most. */
  close(): Promise<void>;
};

/**
 * Opens the file on a worker thread and copies it into `memory`, an empty
 * in-memory database that already has the schema and that this file closes
 * from now on. Rejects when the file cannot be opened.
 */
export const openJobsFile = async (options: {
  path: string;
  driver: "node:sqlite" | "bun:sqlite";
  migrations: string[];
  memory: JobsDb;
}): Promise<JobsFile> => {
  const { path, driver, migrations, memory } = options;
  const openedAt = Date.now();
  const worker = new Worker(WORKER_SOURCE, { eval: true, workerData: { path, driver, migrations } });

  let pending: WriteOp[] = [];
  /** A batch is with the worker; the next one goes when it reports back. */
  let inflight = false;
  let sendScheduled = false;
  let failingSince: number | null = null;
  let dead: string | null = null;
  let closing = false;
  /** The worker is expected to be gone: its exit is no news. */
  let released = false;
  let pendingWaiters: Array<() => void> = [];
  let inflightWaiters: Array<() => void> = [];
  const opened = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<void>();

  const releaseWaiters = (): void => {
    const waiters = [...inflightWaiters, ...pendingWaiters];
    inflightWaiters = [];
    pendingWaiters = [];
    for (const resolve of waiters) resolve();
  };

  const send = (): void => {
    sendScheduled = false;
    if (inflight || dead || closing || pending.length === 0) return;
    inflight = true;
    inflightWaiters = pendingWaiters;
    pendingWaiters = [];
    const ops = pending;
    pending = [];
    // The process must not end by itself with writes on their way.
    worker.ref();
    worker.postMessage({ type: "write", ops });
  };

  const queue = (ops: WriteOp[]): void => {
    if (ops.length === 0) return;
    pending.push(...ops);
    if (inflight || sendScheduled) return;
    sendScheduled = true;
    queueMicrotask(send);
  };

  const die = (reason: string): void => {
    if (dead) return;
    dead = reason;
    if (!released) logEvent("error", "worker_died", { reason, unsavedStatements: pending.length });
    opened.reject(new Error(`runtime jobs file: ${reason}`));
    closed.resolve();
    releaseWaiters();
  };

  const columns = new Map<TableName, string[]>();
  const copyRows = (table: TableName, rows: Row[]): void => {
    let names = columns.get(table);
    if (!names) {
      names = (memory.prepare(`PRAGMA table_info(${table});`).all() as Array<{ name: string }>).map((c) => c.name);
      columns.set(table, names);
    }
    const insert = memory.prepare(
      `INSERT INTO ${table} (${names.join(",")}) VALUES (${names.map(() => "?").join(",")});`
    );
    for (const row of rows) insert.run(...names.map((name) => row[name]));
  };

  let copied = 0;
  const onMessage = (msg: WorkerMessage): void => {
    switch (msg.type) {
      case "rows":
        copyRows(msg.table, msg.rows);
        copied += msg.rows.length;
        return;
      case "ready":
        // Ids of trimmed events are never given out again.
        memory.exec("DELETE FROM sqlite_sequence;");
        memory
          .prepare("INSERT INTO sqlite_sequence (name, seq) VALUES ('runtime_job_events', ?);")
          .run(msg.lastEventId);
        opened.resolve();
        return;
      case "open-failed":
        released = true;
        die(msg.error);
        return;
      case "failing":
        if (failingSince === null) {
          failingSince = Date.now();
          logEvent("error", "write_failing", { error: msg.error });
        }
        releaseWaiters();
        return;
      case "done": {
        for (const { sql, error } of msg.skipped) {
          logEvent("error", "statement_skipped", { error, sql: sql.trim().slice(0, 200) });
        }
        if (failingSince !== null) {
          logEvent("info", "write_recovered", { failedForMs: Date.now() - failingSince });
          failingSince = null;
        }
        inflight = false;
        const waiters = inflightWaiters;
        inflightWaiters = [];
        for (const resolve of waiters) resolve();
        if (pending.length > 0) send();
        else worker.unref();
        return;
      }
      case "closed":
        released = true;
        if (msg.error) logEvent("error", "close_failed", { error: msg.error, unsavedStatements: msg.lost });
        closed.resolve();
    }
  };
  worker.on("message", (msg: WorkerMessage) => {
    try {
      onMessage(msg);
    } catch (error) {
      die(error instanceof Error ? error.message : String(error));
      void worker.terminate();
    }
  });
  worker.on("error", (error) => die(error instanceof Error ? error.message : String(error)));
  worker.on("exit", (code) => die(`worker exited with code ${code}`));

  // Rows arrive parent and child tables apart, and the file may hold old orphans.
  memory.exec("PRAGMA foreign_keys=OFF;");
  memory.exec("BEGIN");
  try {
    await opened.promise;
  } catch (error) {
    memory.close();
    throw error;
  }
  memory.exec("COMMIT");
  memory.exec("PRAGMA foreign_keys=ON;");
  worker.unref();
  logEvent("info", "opened", { rows: copied, ms: Date.now() - openedAt });

  /** Statements of the open transaction; they go to the file only if it commits. */
  let transaction: WriteOp[] | null = null;
  const record = (op: WriteOp): void => {
    if (transaction) transaction.push(op);
    else queue([op]);
  };
  // Before the copy changes: a write that can never be saved must fail.
  const assertWritable = (): void => {
    if (dead) throw new Error(`runtime jobs file: ${dead}`);
  };

  const db: JobsDb = {
    exec(sql) {
      const verb = /^\s*(\w+)/.exec(sql)?.[1]?.toUpperCase();
      if (verb !== "ROLLBACK") assertWritable();
      memory.exec(sql);
      if (verb === "BEGIN") transaction = [];
      else if (verb === "ROLLBACK") transaction = null;
      else if (verb === "COMMIT") {
        const ops = transaction ?? [];
        transaction = null;
        queue(ops);
      } else record({ sql });
    },
    prepare(sql) {
      const statement = memory.prepare(sql);
      return {
        all: (...params) => statement.all(...params),
        get: (...params) => statement.get(...params),
        run: (...params) => {
          assertWritable();
          const result = statement.run(...params);
          record({ sql, params });
          return result;
        },
      };
    },
    close: () => memory.close(),
  };

  return {
    db,
    flush() {
      if (dead || failingSince !== null || (!inflight && pending.length === 0)) return Promise.resolve();
      return new Promise((resolve) => (pending.length > 0 ? pendingWaiters : inflightWaiters).push(resolve));
    },
    async close() {
      if (closing) return closed.promise;
      closing = true;
      if (!dead) {
        worker.ref();
        const ops = pending;
        pending = [];
        worker.postMessage({ type: "close", ops });
        const timer = setTimeout(() => {
          logEvent("warn", "close_timeout", { waitedMs: CLOSE_WAIT_MS });
          released = true;
          void worker.terminate();
          closed.resolve();
        }, CLOSE_WAIT_MS);
        await closed.promise;
        clearTimeout(timer);
        worker.unref();
      }
      releaseWaiters();
      memory.close();
    },
  };
};

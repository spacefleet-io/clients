/**
 * RT-LOG-03: the runtime's log lines are written by a worker thread, never by the event loop.
 *
 * stdout and stderr are `runtime.log`, a plain file, and a write to a file is synchronous: while the file system
 * makes the writer wait, the calling thread waits with it. BADGER-DESKTOP-62: an idle runtime logged one line while
 * btrfs waited for metadata room (`wait_reserve_ticket`), and `/runtime/health` and every library call hung for
 * about 10 s behind that line.
 *
 * Each line is posted to the worker, which writes it with `writeSync`. The worker runs on its own thread, so lines
 * logged just before the event loop hangs (or the guardian kills the runtime) still reach the file. The writer keeps
 * a copy of every line until the worker has written it: at exit it waits up to {@link EXIT_WAIT_MS} for the rest,
 * and if the worker dies it writes them itself and goes on synchronously, as before.
 */
import { writeSync } from "node:fs";
import { formatWithOptions } from "node:util";
import { Worker } from "node:worker_threads";

/** Unwritten text kept while the disk is stalled; lines beyond it are dropped and counted. */
export const MAX_PENDING_CHARS = 8 * 1024 * 1024;
/** How long an exit waits for the worker. The shutdown watchdog stays the bound on the whole drain. */
const EXIT_WAIT_MS = 1_000;

export type LogWriter = {
  write(text: string): void;
  /** Blocks until every line is written, or `timeoutMs` passed. */
  flushSync(timeoutMs: number): void;
};

// CommonJS source run with `eval: true`, like walCheckpointer.ts: the compiled runtime needs no worker file.
// A failed write (disk full) counts as done: there is nowhere to report it.
const WORKER_SOURCE = `
const { parentPort, workerData } = require("node:worker_threads");
const { writeSync } = require("node:fs");
const done = new Int32Array(workerData.done);
parentPort.on("message", (text) => {
  try {
    const bytes = Buffer.from(text);
    for (let at = 0; at < bytes.length; ) at += writeSync(workerData.fd, bytes, at);
  } catch {}
  Atomics.add(done, 0, 1);
  Atomics.notify(done, 0);
});
`;

const writeAllSync = (fd: number, text: string): void => {
  try {
    const bytes = Buffer.from(text);
    for (let at = 0; at < bytes.length; ) at += writeSync(fd, bytes, at);
  } catch {
    // Nowhere to report it.
  }
};

export const createLogWriter = (fd: number, maxPendingChars = MAX_PENDING_CHARS): LogWriter => {
  const done = new Int32Array(new SharedArrayBuffer(4));
  const pending: string[] = [];
  let pendingChars = 0;
  /** Lines the worker had written when `pending` was last trimmed (the counter wraps, differences do not). */
  let trimmed = 0;
  let dropped = 0;
  let workerFailed = false;

  const trim = (): void => {
    const written = Atomics.load(done, 0);
    for (; trimmed !== written; trimmed = (trimmed + 1) | 0) pendingChars -= pending.shift()?.length ?? 0;
  };

  const worker = new Worker(WORKER_SOURCE, { eval: true, workerData: { fd, done: done.buffer } });
  // An idle log writer must not keep a drained runtime alive.
  worker.unref();
  worker.on("error", (error: unknown) => {
    if (workerFailed) return;
    workerFailed = true;
    trim();
    writeAllSync(fd, `${pending.join("")}[runtime] log writer failed, logging on the event loop: ${error instanceof Error ? error.message : String(error)}\n`);
    pending.length = 0;
    pendingChars = 0;
  });

  const post = (text: string): void => {
    pending.push(text);
    pendingChars += text.length;
    worker.postMessage(text);
  };

  return {
    write(text) {
      if (workerFailed) {
        writeAllSync(fd, text);
        return;
      }
      trim();
      if (pending.length > 0 && pendingChars + text.length > maxPendingChars) {
        dropped += 1;
        return;
      }
      if (dropped > 0) {
        post(`[runtime] log writer dropped ${dropped} line(s): the disk did not take them in time\n`);
        dropped = 0;
      }
      post(text);
    },
    flushSync(timeoutMs) {
      const deadline = performance.now() + timeoutMs;
      for (trim(); pending.length > 0; trim()) {
        const left = deadline - performance.now();
        if (left <= 0) return;
        Atomics.wait(done, 0, trimmed, left);
      }
    },
  };
};

/** Sends `console.*` to `writer`, and what is left of it to the file when the process exits. */
export const routeConsoleTo = (writer: LogWriter): void => {
  const line = (...args: unknown[]): void => writer.write(`${formatWithOptions({ colors: false }, ...args)}\n`);
  console.log = line;
  console.info = line;
  console.debug = line;
  console.warn = line;
  console.error = line;
  process.on("exit", () => writer.flushSync(EXIT_WAIT_MS));
};

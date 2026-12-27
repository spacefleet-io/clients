/**
 * Bun preload for runtime-relaunch-drain.integration.test.ts (#25 P4).
 *
 * Reproduces the slow SIGTERM drain seen in the ultimate stress baseline: the
 * last connection to a WAL database checkpoints and fsyncs on close, which
 * took 4.7–14.2 s on a stalled disk.
 *
 * `runtime_jobs.db` is opened by a worker thread
 * (packages/runtime-jobs-engine/src/jobsFileWriter.ts), so this wraps `Worker`:
 * in the worker that owns that file, closing it blocks the thread for
 * SF_TEST_SLOW_CLOSE_MS first.
 */
import { createRequire, syncBuiltinESMExports } from "node:module";
import type { WorkerOptions } from "node:worker_threads";

const slowMs = Number(process.env.SF_TEST_SLOW_CLOSE_MS ?? 0);
const threads = createRequire(import.meta.url)("node:worker_threads") as typeof import("node:worker_threads");
const RealWorker = threads.Worker;

const slowClose = `
{
  const { DatabaseSync, Database } = require(require("node:worker_threads").workerData.driver);
  const proto = (DatabaseSync ?? Database).prototype;
  const close = proto.close;
  proto.close = function (...args) {
    require("node:fs").writeSync(2, "[slow-last-close] blocking ${slowMs} ms\\n");
    // A native sleep, like a thread stuck in an fsync: terminate() cannot interrupt it.
    Bun.sleepSync(${slowMs});
    return close.apply(this, args);
  };
}
`;

threads.Worker = class extends RealWorker {
  constructor(source: string | URL, options?: WorkerOptions) {
    const jobsFile = options?.eval === true && String(options.workerData?.path).endsWith("runtime_jobs.db");
    super(jobsFile && slowMs > 0 ? slowClose + String(source) : source, options);
  }
};
syncBuiltinESMExports();

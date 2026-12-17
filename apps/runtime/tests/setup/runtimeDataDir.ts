/**
 * Every test FILE gets its own runtime data dir (`SPACEFLEET_RUNTIME_DATA_DIR`), under the run's throwaway root that
 * vitest.config.ts makes and removes at exit. A file that imports the runtime entry opens runtime_jobs.db there at
 * module scope and switches it to WAL; two such files booting at once in different workers on one shared dir collide:
 * "database is locked", EngineV2 boot fails and its routes answer 503 (ci run 34218: runtime-auth-sweep and
 * runtime-request-guard, both failed at enableOffLoopWal). Runs before the test file is imported; a suite that sets
 * its own dir still wins.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = process.env.SF_RUNTIME_VITEST_DATA_ROOT?.trim() || tmpdir();
process.env.SPACEFLEET_RUNTIME_DATA_DIR = mkdtempSync(join(root, "file-"));
console.info(`[runtime-test-setup] runtime data dir ${process.env.SPACEFLEET_RUNTIME_DATA_DIR}`);

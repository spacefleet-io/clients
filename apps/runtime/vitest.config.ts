import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "vitest/config";

// Tests import the runtime entry, which opens runtime_jobs.db and the key/job/event stores in the runtime data dir at
// module scope. The default dir is the user's persistent one (Linux ~/.local/share/SpaceFleet/runtime), shared with an
// installed runtime: give every run a throwaway root instead, whatever the shell exports, and every test file its own
// dir under it (tests/setup/runtimeDataDir.ts).
const runtimeDataRoot = mkdtempSync(join(tmpdir(), "sf-runtime-vitest-"));
process.on("exit", () => rmSync(runtimeDataRoot, { recursive: true, force: true }));

export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    include: ["tests/**/*.test.ts"],
    // Its own runtime data dir for every test file, then a throwaway SF_TRANSCODE_DIR for every test (job dirs,
    // pending preview runs).
    setupFiles: ["tests/setup/runtimeDataDir.ts", "tests/setup/transcodeDir.ts"],
    clearMocks: true,
    mockReset: true,
    restoreMocks: true,
    env: { SF_RUNTIME_VITEST_DATA_ROOT: runtimeDataRoot },
    // Several runtime tests do dynamic-import + module-init work (e.g.
    // BadgerModule) that exceeds vitest's 5 s default on a cold-cache run.
    // 30 s ceiling: real failures still surface fast; cold-init no longer
    // false-fails the suite.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});

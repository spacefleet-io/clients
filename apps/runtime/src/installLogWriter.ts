/**
 * Side-effect module, imported by `index.ts` before anything that logs or creates a logger: when stdout and stderr
 * are one plain file (`runtime.log`, as the guardian spawns the runtime), log lines are written off the event loop
 * (RT-LOG-03). A terminal or a pipe keeps the direct console. Skipped under vitest, which owns its console.
 */
import { fstatSync } from "node:fs";
import { setDefaultLogOutput } from "@space/logger";
import { createLogWriter, routeConsoleTo } from "./core/logWriter";

const stdioIsOneFile = (): boolean => {
  try {
    const out = fstatSync(1, { bigint: true });
    const err = fstatSync(2, { bigint: true });
    return out.isFile() && err.isFile() && out.dev === err.dev && out.ino === err.ino;
  } catch {
    return false;
  }
};

if (!process.env.VITEST && typeof Bun !== "undefined" && stdioIsOneFile()) {
  const writer = createLogWriter(1);
  routeConsoleTo(writer);
  setDefaultLogOutput(writer);
}

import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const LOGGER_SRC = resolve(import.meta.dirname, "../src/index.ts");

/**
 * A child that logs one pretty line and dies at once, with no exit handler to flush anything: the line is only
 * there when the logger wrote it before `warn` returned. That is what a service's last line needs, because the
 * shutdown routine logs `shutdown_forced` and calls process.exit(1) right after (REL-CD-06).
 *
 * `fs.write` never runs in the child, as when the process dies before its background write starts. Without that, an
 * async write usually wins the race against SIGKILL, and only many children at once would catch it.
 */
const writeChildScript = (dir: string): string => {
  const script = join(dir, "child.ts");
  writeFileSync(
    script,
    [
      `import fs from "node:fs";`,
      `import { createLogger } from ${JSON.stringify(LOGGER_SRC)};`,
      `fs.write = (() => fs.writeSync(2, "async_write_dropped\\n")) as never;`,
      `const logger = createLogger({ service: "exit-flush", pretty: true });`,
      `logger.warn({ event: "shutdown_forced" }, "last_line_before_exit");`,
      `process.kill(process.pid, "SIGKILL");`,
    ].join("\n"),
  );
  return script;
};

type ChildRun = { stdout: string; stderr: string; code: number | null; signal: NodeJS.Signals | null };

const runChild = async (script: string): Promise<ChildRun> => {
  const started = performance.now();
  const log = (step: string, detail: unknown) =>
    console.log(`[logger:exit-flush] +${Math.round(performance.now() - started)}ms ${step}: ${JSON.stringify(detail)}`);
  const child = spawn("bun", [script], { stdio: ["ignore", "pipe", "pipe"] });
  log("spawned", { pid: child.pid });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => {
    stdout += chunk;
    log("stdout", String(chunk));
  });
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
    log("stderr", String(chunk));
  });
  const { promise: closed, resolve: done, reject } = Promise.withResolvers<ChildRun>();
  child.once("error", reject);
  child.once("close", (code, signal) => {
    log("closed", { code, signal });
    done({ stdout, stderr, code, signal });
  });
  return closed;
};

describe("@space/logger pretty output at exit @req REL-LOG-02[migration-worker]", () => {
  it("a pretty line is written before the call returns, so a process that ends right after keeps it", async () => {
    const run = await runChild(writeChildScript(mkdtempSync(join(tmpdir(), "sf-logger-exit-"))));
    expect(run.signal).toBe("SIGKILL");
    expect(run.stderr).toBe("");
    expect(run.stdout).toContain("last_line_before_exit");
  });
});

/**
 * RT-LOG-03: a disk that does not take the log must not stop the runtime's event loop.
 *
 * BADGER-DESKTOP-62: an idle runtime sat about 10 s in `write runtime.log` (btrfs `wait_reserve_ticket`), and
 * `/runtime/health` hung with it. A FIFO nobody reads stands in for the stalled file: once its buffer is full, a
 * write to it blocks the writing thread the same way. Bun children, as the writer is Bun's worker and `console`.
 *
 * @req RT-LOG-03
 * @bugfix @regression-proof
 */
import { spawn, spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const SRC = resolve(__dirname, "../src");
const env = { ...process.env, VITEST: "", NODE_ENV: "production" };
let dir = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sf-log-writer-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const writerImport = `import { createLogWriter, routeConsoleTo } from ${JSON.stringify(join(SRC, "core/logWriter.ts"))};`;

/** Runs `source` with stdout and stderr on one append-mode file, as the guardian spawns the runtime. */
const runToFile = (source: string) => {
  const script = join(dir, "child.ts");
  const logPath = join(dir, "runtime.log");
  writeFileSync(script, source);
  const fd = openSync(logPath, "a");
  const { status, signal } = spawnSync("bun", [script], { cwd: resolve(SRC, ".."), env, stdio: ["ignore", fd, fd], timeout: 20_000 });
  closeSync(fd);
  const log = readFileSync(logPath, "utf8");
  console.info(`[log-writer:child] ${JSON.stringify({ status, signal, chars: log.length, tail: log.slice(-300) })}`);
  return { status, log };
};

describe("runtime log writer", () => {
  it.skipIf(process.platform === "win32")("keeps the event loop running while the log does not take writes, and says what it dropped", async () => {
    const fifo = join(dir, "log.fifo");
    const alive = join(dir, "alive");
    expect(spawnSync("mkfifo", [fifo]).status).toBe(0);
    const script = join(dir, "child.ts");
    writeFileSync(
      script,
      `${writerImport}
import { writeFileSync } from "node:fs";
routeConsoleTo(createLogWriter(1, 1_000_000));
for (let i = 0; i < 3_000; i += 1) console.log("line " + i + " " + "x".repeat(1_000));
setTimeout(() => writeFileSync(${JSON.stringify(alive)}, "yes"), 50);
setInterval(() => console.error("tick"), 100);
`,
    );
    const child = spawn("sh", ["-c", `exec 1<>"$0" 2>&1; exec bun "$1"`, fifo, script], { env, stdio: "ignore" });
    try {
      for (let i = 0; i < 100 && !existsSync(alive); i += 1) await sleep(100);
      expect(existsSync(alive)).toBe(true);

      const reader = spawn("cat", [fifo], { stdio: ["ignore", "pipe", "ignore"] });
      let read = "";
      reader.stdout.on("data", (chunk: Buffer) => (read += chunk.toString()));
      for (let i = 0; i < 100 && !read.includes("tick"); i += 1) await sleep(100);
      reader.kill("SIGKILL");
      const kept = [...read.matchAll(/^line (\d+) /gm)].map((m) => Number(m[1]));
      const droppedLine = /log writer dropped (\d+) line/.exec(read);
      console.info(`[log-writer:stalled] ${JSON.stringify({ kept: kept.length, dropped: droppedLine?.[0], tail: read.slice(-200) })}`);
      expect(kept.length).toBeGreaterThan(900);
      expect(kept).toEqual(kept.map((_, i) => i));
      // Ticks of the stalled seconds are dropped too.
      expect(kept.length + Number(droppedLine?.[1])).toBeGreaterThanOrEqual(3_000);
    } finally {
      child.kill("SIGKILL");
    }
  });

  it("writes every line in order when the process exits right after logging", () => {
    const { status, log } = runToFile(`${writerImport}
routeConsoleTo(createLogWriter(1));
for (let i = 0; i < 5_000; i += 1) (i % 2 ? console.error : console.log)("line %d é", i);
process.exit(7);
`);
    expect(status).toBe(7);
    expect(log).toBe(Array.from({ length: 5_000 }, (_, i) => `line ${i} é\n`).join(""));
  });

  it("keeps the lines and the error of a process that crashes", () => {
    const { status, log } = runToFile(`${writerImport}
routeConsoleTo(createLogWriter(1));
console.log("before the crash");
setTimeout(() => { console.log("last line"); throw new Error("boom"); }, 10);
`);
    expect(status).not.toBe(0);
    expect(log).toContain("before the crash\n");
    expect(log).toContain("last line\n");
    expect(log).toContain("boom");
  });

  it("takes the console and the shared loggers over when stdio is one file, and lets the process end", () => {
    const { status, log } = runToFile(`import ${JSON.stringify(join(SRC, "installLogWriter.ts"))};
import { createLogger } from ${JSON.stringify(resolve(SRC, "../../../packages/logger/src/index.ts"))};
console.log("console " + console.log.name);
createLogger({ service: "probe" }).warn("from the logger");
console.log("after");
`);
    expect(status).toBe(0);
    const lines = log.trimEnd().split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe("console line");
    expect(JSON.parse(lines[1]!)).toMatchObject({ service: "probe", msg: "from the logger" });
    expect(lines[2]).toBe("after");
  });
});

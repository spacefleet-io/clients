/**
 * @test-id error-report-log-file
 * @level unit
 * @req UX-SUP-08
 * @why Chris 2026-12-17 (chat, local log file): the desktop apps' log lived in memory only and was gone at quit. The
 *   shared sink writes it to `<userData>/logs`, capped and rotated, scrubbing the window's lines (REL-LOG-06), and a
 *   failing disk never takes the app down.
 */
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createLogFile, LOG_FILE_SCRUBBED_SOURCES, nodeLogFileFs, rotatedLogFileName, type LogFileFs } from "../src/logFile";

const P = "[log-file]";
const dirs: string[] = [];
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "sf-log-file-"));
  dirs.push(dir);
  return join(dir, "logs");
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const fixedNow = () => new Date("2026-12-17T10:00:00.000Z");
const read = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : "");

describe("log file", () => {
  it("@req UX-SUP-08 creates the logs folder and writes each line stamped with its level and source", async () => {
    const dir = tempDir();
    const file = createLogFile({ fileName: "main.log", now: fixedNow });
    file.open(dir);
    file.write("main", "info", "[startup] ready");
    file.write("window", "warn", "player stalled");
    await file.flush();
    const text = read(join(dir, "main.log"));
    console.info(P, "written", JSON.stringify(text));
    expect(file.path).toBe(join(dir, "main.log"));
    expect(file.dir).toBe(dir);
    expect(text).toBe("2026-12-17T10:00:00.000Z [INFO] [main] [startup] ready\n2026-12-17T10:00:00.000Z [WARN] [window] player stalled\n");
  });

  it("@req UX-SUP-08 keeps the lines written before the folder is known and writes them once it opens", async () => {
    const dir = tempDir();
    const file = createLogFile({ fileName: "main.log", now: fixedNow });
    file.write("main", "info", "before open");
    await file.flush();
    expect(existsSync(join(dir, "main.log"))).toBe(false);
    file.open(dir);
    file.write("main", "info", "after open");
    await file.flush();
    const text = read(join(dir, "main.log"));
    console.info(P, "buffered", JSON.stringify(text));
    expect(text.split("\n").filter(Boolean)).toEqual([
      "2026-12-17T10:00:00.000Z [INFO] [main] before open",
      "2026-12-17T10:00:00.000Z [INFO] [main] after open",
    ]);
  });

  it("@req UX-SUP-08 appends to the file a previous run left", async () => {
    const dir = tempDir();
    const first = createLogFile({ fileName: "main.log", now: fixedNow });
    first.open(dir);
    first.write("main", "info", "run one");
    await first.flush();
    const second = createLogFile({ fileName: "main.log", now: fixedNow });
    second.open(dir);
    second.write("main", "info", "run two");
    await second.flush();
    expect(read(join(dir, "main.log"))).toContain("run one\n2026-12-17T10:00:00.000Z [INFO] [main] run two\n");
  });

  it("@req UX-SUP-08 @req REL-LOG-06 scrubs the window's lines and writes main's whole, as the one policy constant says", async () => {
    expect(LOG_FILE_SCRUBBED_SOURCES).toEqual({ main: false, window: true });
    const dir = tempDir();
    const file = createLogFile({ fileName: "main.log", now: fixedNow });
    file.open(dir);
    const line = 'GET https://cdn.example.com/a?token=x failed for "Dune Part Two" at /home/me/Movies/Dune.mkv';
    file.write("window", "error", line);
    file.write("main", "info", "[library] added /home/me/Movies/Dune.mkv");
    await file.flush();
    const [windowLine, mainLine] = read(join(dir, "main.log")).split("\n");
    console.info(P, "scrubbed", windowLine, "| whole", mainLine);
    expect(windowLine).toMatch(/^2026-12-17T10:00:00\.000Z \[ERROR\] \[window\] GET /);
    expect(windowLine).not.toContain("example.com");
    expect(windowLine).not.toContain("Dune");
    expect(windowLine).not.toContain("/home/me");
    expect(mainLine).toBe("2026-12-17T10:00:00.000Z [INFO] [main] [library] added /home/me/Movies/Dune.mkv");
  });

  it("@req UX-SUP-08 keeps one entry per line: a line break inside a message is written as \\n", async () => {
    const dir = tempDir();
    const file = createLogFile({ fileName: "main.log", now: fixedNow });
    file.open(dir);
    file.write("main", "error", "first\nsecond");
    file.writeLine("2026-12-17T10:00:00.000Z [parrot] a\r\nb");
    await file.flush();
    expect(read(join(dir, "main.log"))).toBe("2026-12-17T10:00:00.000Z [ERROR] [main] first\\nsecond\n2026-12-17T10:00:00.000Z [parrot] a\\nb\n");
  });

  it("@req UX-SUP-08 rotates past the size cap and keeps only the newest rotated files", async () => {
    const dir = tempDir();
    // Each written line is 64 bytes ("<iso 24> [INFO] [main] " = 39 + 24-char text + "\n"); 3 fit under 200 bytes.
    const file = createLogFile({ fileName: "main.log", maxBytes: 200, keep: 2, now: fixedNow });
    file.open(dir);
    for (let index = 0; index < 12; index += 1) {
      file.write("main", "info", `line ${String(index).padStart(2, "0")} ${"x".repeat(16)}`);
      await file.flush();
    }
    const names = readdirSync(dir).sort();
    console.info(P, "rotated", names, names.map((name) => readFileSync(join(dir, name)).length));
    expect(names).toEqual(["main.1.log", "main.2.log", "main.log"]);
    for (const name of names) expect(readFileSync(join(dir, name)).length).toBeLessThanOrEqual(200);
    const lineNumbers = (name: string) => [...read(join(dir, name)).matchAll(/line (\d\d)/g)].map((match) => Number(match[1]));
    expect(lineNumbers("main.2.log")).toEqual([3, 4, 5]);
    expect(lineNumbers("main.1.log")).toEqual([6, 7, 8]);
    expect(lineNumbers("main.log")).toEqual([9, 10, 11]);
  });

  it("@req UX-SUP-08 rotates a file a previous run left over the cap before writing to it", async () => {
    const dir = tempDir();
    const seed = createLogFile({ fileName: "parrot-main.log", now: fixedNow });
    seed.open(dir);
    seed.writeLine("x".repeat(299));
    await seed.flush();
    const file = createLogFile({ fileName: "parrot-main.log", maxBytes: 300, keep: 3, now: fixedNow });
    file.open(dir);
    file.writeLine("fresh");
    await file.flush();
    expect(read(join(dir, "parrot-main.log"))).toBe("fresh\n");
    expect(read(join(dir, "parrot-main.1.log"))).toHaveLength(300);
  });

  it("names the rotated files before the extension", () => {
    expect(rotatedLogFileName("main.log", 1)).toBe("main.1.log");
    expect(rotatedLogFileName("parrot-main.log", 3)).toBe("parrot-main.3.log");
    expect(rotatedLogFileName("main", 2)).toBe("main.2");
  });

  it("@req UX-SUP-08 survives a failing disk: warns once, keeps taking lines, and writes again once the disk works", async () => {
    const dir = tempDir();
    const warnings: string[] = [];
    let broken = true;
    const fs: LogFileFs = {
      ...nodeLogFileFs,
      append: async (path, data) => {
        if (broken) throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
        await nodeLogFileFs.append(path, data);
      },
    };
    const file = createLogFile({ fileName: "main.log", now: fixedNow, fs, warn: (message) => warnings.push(message) });
    file.open(dir);
    for (let index = 0; index < 5; index += 1) {
      expect(() => file.write("main", "info", `lost ${index}`)).not.toThrow();
      await file.flush();
    }
    console.info(P, "while failing", warnings);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("ENOSPC");
    expect(warnings[0]).toContain(join(dir, "main.log"));

    broken = false;
    file.write("main", "info", "back");
    await file.flush();
    console.info(P, "after recovery", warnings, JSON.stringify(read(join(dir, "main.log"))));
    expect(read(join(dir, "main.log"))).toContain("[INFO] [main] back\n");
    expect(warnings[1]).toContain("written again");

    broken = true;
    file.write("main", "info", "second outage");
    await file.flush();
    expect(warnings).toHaveLength(3);
  });

  it("@req UX-SUP-08 survives a logs folder that cannot be created", async () => {
    const root = tempDir();
    writeFileSync(join(root, "..", "blocker"), "a file where the folder should be");
    const warnings: string[] = [];
    const file = createLogFile({ fileName: "main.log", warn: (message) => warnings.push(message) });
    file.open(join(root, "..", "blocker", "logs"));
    file.write("main", "info", "nowhere to go");
    await file.flush();
    console.info(P, "no folder", warnings);
    expect(warnings).toHaveLength(1);
  });

  it("@req UX-SUP-08 drops the oldest lines past the queue bound and says how many", async () => {
    const dir = tempDir();
    const file = createLogFile({ fileName: "main.log", maxQueued: 3, now: fixedNow });
    for (let index = 0; index < 5; index += 1) file.write("main", "info", `queued ${index}`);
    file.open(dir);
    await file.flush();
    const lines = read(join(dir, "main.log")).split("\n").filter(Boolean);
    console.info(P, "bounded", lines);
    expect(lines).toEqual([
      "2026-12-17T10:00:00.000Z [WARN] [log-file] 2 line(s) dropped: the file could not keep up",
      "2026-12-17T10:00:00.000Z [INFO] [main] queued 2",
      "2026-12-17T10:00:00.000Z [INFO] [main] queued 3",
      "2026-12-17T10:00:00.000Z [INFO] [main] queued 4",
    ]);
  });

  it("@req UX-SUP-08 writes what is still queued synchronously at exit", () => {
    const dir = tempDir();
    const file = createLogFile({ fileName: "main.log", now: fixedNow });
    file.open(dir);
    file.write("main", "info", "last words");
    file.flushSync();
    expect(read(join(dir, "main.log"))).toBe("2026-12-17T10:00:00.000Z [INFO] [main] last words\n");
  });
});

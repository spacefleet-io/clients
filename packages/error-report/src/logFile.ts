import { appendFileSync, mkdirSync } from "node:fs";
import { appendFile, mkdir, rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { MAX_LOG_LINE_LENGTH, scrubText } from "./scrub";

/**
 * UX-SUP-08: the desktop apps' local log file, kept in the app's data folder (`<userData>/logs`) so what happened can be
 * read after the app quit (the feedback log, UX-SUP-02, lives in memory only). Size-capped and rotated: the current file
 * plus `keep` older ones (`main.log`, `main.1.log` … `main.3.log`), each at most `maxBytes`. Writes are queued and
 * appended asynchronously, so logging never blocks the main process; a disk that refuses a write costs one warning
 * and the lines of that batch, never the process.
 */

/** Where a line comes from: the main process, or the app's window (its console). */
export type LogFileSource = "main" | "window";

/**
 * The scrub policy of the log file, in ONE place (REL-LOG-06): the sources whose lines go through `scrubText` before
 * they are written. The window's lines come from the renderer and its libraries (a failed fetch prints its URL, a
 * player error the song's file), so they are scrubbed as the feedback log scrubs them. Main's lines are written whole,
 * as `parrot-main.log` always kept them: they are the app's own diagnostic lines, never a token or key (pino's redact
 * still applies), and they stay on this computer. Set `main: true` to scrub every line.
 */
export const LOG_FILE_SCRUBBED_SOURCES: Readonly<Record<LogFileSource, boolean>> = { main: false, window: true };

/** Size of one file before it is rotated, in bytes. */
export const LOG_FILE_MAX_BYTES = 5 * 1024 * 1024;
/** How many rotated files are kept next to the current one. */
export const LOG_FILE_KEEP = 3;
/** Lines held while the file is not open yet or a write is in flight; the oldest go first past it. */
export const LOG_FILE_MAX_QUEUED = 5000;
/** Longest line written whole (a main line holding a big object is cut there). */
export const LOG_FILE_MAX_LINE = 8 * 1024;

/** The filesystem calls the sink makes; Node's by default, swapped in tests to make the disk fail. */
export interface LogFileFs {
  mkdir(dir: string): Promise<void>;
  /** The file's size, 0 when it does not exist. */
  size(path: string): Promise<number>;
  append(path: string, data: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
  appendSync(path: string, data: string): void;
}

export const nodeLogFileFs: LogFileFs = {
  mkdir: async (dir) => {
    await mkdir(dir, { recursive: true });
  },
  size: async (path) => {
    try {
      return (await stat(path)).size;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
      throw error;
    }
  },
  append: (path, data) => appendFile(path, data, "utf8"),
  rename: async (from, to) => {
    try {
      await rename(from, to);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  },
  remove: (path) => rm(path, { force: true }),
  appendSync: (path, data) => {
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, data, "utf8");
  },
};

export interface LogFileOptions {
  /** The current file's name, e.g. `main.log`; the rotated ones insert `.1` … before the extension. */
  fileName: string;
  maxBytes?: number;
  keep?: number;
  maxQueued?: number;
  now?: () => Date;
  /** Told once per outage that the file cannot be written; stderr by default (never the app's logger: it feeds this sink). */
  warn?: (message: string) => void;
  fs?: LogFileFs;
}

export interface LogFile {
  /** Opens the file in `dir` (created when missing). Lines written before are kept and written then. */
  open(dir: string): void;
  /** A line from `source`, stamped `<iso> [LEVEL] [source] text`, scrubbed when the policy says so. */
  write(source: LogFileSource, level: string, text: string): void;
  /** A line the app already stamped and shaped (Parrot's `parrot-main.log` lines), written as it is. */
  writeLine(line: string): void;
  /** Resolves once every queued line was written (or dropped on a failing disk). */
  flush(): Promise<void>;
  /** Writes what is still queued synchronously: for `process.on("exit")`, when no async write can finish. */
  flushSync(): void;
  /** The logs folder once opened. */
  readonly dir: string | null;
  /** The current file's path once opened. */
  readonly path: string | null;
}

/** `main.log` → `main.2.log`; a name without an extension gets `.2` at the end. */
export function rotatedLogFileName(fileName: string, index: number): string {
  const dot = fileName.lastIndexOf(".");
  return dot > 0 ? `${fileName.slice(0, dot)}.${index}${fileName.slice(dot)}` : `${fileName}.${index}`;
}

const oneLine = (text: string) => text.replace(/\r?\n/g, "\\n");

export function createLogFile(options: LogFileOptions): LogFile {
  const maxBytes = options.maxBytes ?? LOG_FILE_MAX_BYTES;
  const keep = options.keep ?? LOG_FILE_KEEP;
  const maxQueued = options.maxQueued ?? LOG_FILE_MAX_QUEUED;
  const now = options.now ?? (() => new Date());
  const warn = options.warn ?? ((message: string) => process.stderr.write(`${message}\n`));
  const fs = options.fs ?? nodeLogFileFs;

  let dir: string | null = null;
  let path: string | null = null;
  let queue: string[] = [];
  let dropped = 0;
  /** The current file's size; null until read (again, after a failure). */
  let size: number | null = null;
  let draining: Promise<void> | null = null;
  let failing = false;

  const enqueue = (line: string) => {
    queue.push(line.endsWith("\n") ? line : `${line}\n`);
    if (queue.length > maxQueued) {
      const over = queue.length - maxQueued;
      queue.splice(0, over);
      dropped += over;
    }
    if (path && !draining) draining = drain();
  };

  const takeDropped = () => {
    if (!dropped) return;
    queue.unshift(`${now().toISOString()} [WARN] [log-file] ${dropped} line(s) dropped: the file could not keep up\n`);
    dropped = 0;
  };

  const rotate = async (current: string) => {
    const at = (index: number) => join(dir!, rotatedLogFileName(options.fileName, index));
    await fs.remove(at(keep));
    for (let index = keep - 1; index >= 1; index -= 1) await fs.rename(at(index), at(index + 1));
    if (keep > 0) await fs.rename(current, at(1));
    else await fs.remove(current);
    size = 0;
  };

  const drain = async () => {
    try {
      while (path && queue.length) {
        const current = path;
        try {
          if (size === null) {
            await fs.mkdir(dir!);
            size = await fs.size(current);
          }
          takeDropped();
          // `flushSync` may have taken the queue while the folder was being read.
          if (!queue.length) break;
          if (size > 0 && size + Buffer.byteLength(queue[0]!) > maxBytes) await rotate(current);
          const room = maxBytes - size;
          let bytes = 0;
          let count = 0;
          while (count < queue.length) {
            const length = Buffer.byteLength(queue[count]!);
            if (count > 0 && bytes + length > room) break;
            bytes += length;
            count += 1;
          }
          await fs.append(current, queue.splice(0, count).join(""));
          size += bytes;
          if (failing) {
            failing = false;
            warn(`[log-file] ${current} is written again`);
          }
        } catch (error) {
          // A full or read-only disk: the batch being appended is lost (the console still has it; lines not taken yet
          // wait in the bounded queue), the process goes on, and the next line tries again from a fresh size. One
          // warning per outage.
          size = null;
          if (!failing) {
            failing = true;
            warn(`[log-file] cannot write ${current}: ${error instanceof Error ? error.message : String(error)}; lines go to the console only until it works again`);
          }
          return;
        }
      }
    } finally {
      draining = null;
    }
  };

  return {
    open(folder) {
      dir = folder;
      path = join(folder, options.fileName);
      size = null;
      if (queue.length && !draining) draining = drain();
    },
    write(source, level, text) {
      const body = LOG_FILE_SCRUBBED_SOURCES[source] ? scrubText(text, MAX_LOG_LINE_LENGTH) : oneLine(text).slice(0, LOG_FILE_MAX_LINE);
      enqueue(`${now().toISOString()} [${level.toUpperCase()}] [${source}] ${oneLine(body)}`);
    },
    writeLine(line) {
      enqueue(oneLine(line).slice(0, LOG_FILE_MAX_LINE));
    },
    async flush() {
      while (draining) await draining;
    },
    flushSync() {
      if (!path || !queue.length) return;
      takeDropped();
      const rest = queue;
      queue = [];
      size = null;
      try {
        fs.appendSync(path, rest.join(""));
      } catch {
        // Exiting: nothing left to tell.
      }
    },
    get dir() {
      return dir;
    },
    get path() {
      return path;
    },
  };
}

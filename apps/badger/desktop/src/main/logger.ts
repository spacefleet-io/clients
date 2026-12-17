import { childLogger, createLogger } from "@space/logger";
import { createErrorLog } from "@space/error-report/error-log";
import { createReportTrail } from "@space/error-report/report-details";
import { createLogFile, type LogFile } from "@space/error-report/log-file";
import { teeLoggerToTrail } from "./reportContext";

/**
 * UX-SUP-08: `<userData>/logs/main.log`, main's info, warning and error lines and the window's, capped at 5 MB with 3
 * rotated files. Lines written before `index.ts` opens it (once userData is set) wait in memory.
 */
export const mainLogFile = createLogFile({ fileName: "main.log" });

const PINO_LEVEL_NAMES: Record<number, string> = { 10: "trace", 20: "debug", 30: "info", 40: "warn", 50: "error", 60: "fatal" };
/** Pino's own fields and the ones every line carries: the file's stamp says the time and level. */
const LOG_FILE_SKIPPED_FIELDS = new Set(["level", "time", "pid", "hostname", "service", "env", "msg", "scope", "v"]);

const fieldText = (key: string, value: unknown): string => {
  if (key === "err" && value && typeof value === "object") {
    const err = value as { type?: unknown; message?: unknown };
    return `${String(err.type ?? "Error")}: ${String(err.message ?? "")}`;
  }
  return typeof value === "string" ? value : JSON.stringify(value);
};

/** One pino JSON line as the file's text: `[scope] msg key=value …` (an error's type and message, never its stack). */
export const logFileTextFromPino = (json: string): { level: string; text: string } | null => {
  let entry: Record<string, unknown>;
  try {
    entry = JSON.parse(json) as Record<string, unknown>;
  } catch {
    const text = json.trim();
    return text ? { level: "info", text } : null;
  }
  const level = PINO_LEVEL_NAMES[Number(entry.level)] ?? "info";
  const parts: string[] = [];
  if (typeof entry.scope === "string") parts.push(`[${entry.scope}]`);
  if (entry.msg !== undefined) parts.push(String(entry.msg));
  for (const [key, value] of Object.entries(entry)) {
    if (LOG_FILE_SKIPPED_FIELDS.has(key) || value === undefined) continue;
    parts.push(`${key}=${fieldText(key, value)}`);
  }
  return { level, text: parts.join(" ") };
};

/** A pino destination that writes each line (redacted by pino already) to `logFile` as a `main` line. */
export const logFileStream = (logFile: Pick<LogFile, "write">) => ({
  write(json: string) {
    const line = logFileTextFromPino(json);
    if (line) logFile.write("main", line.level, line.text);
  },
});

/**
 * Only main writes the file: the preload imports this module too (`scopeLogger`), runs pino's browser build, which has
 * no multistream, and its lines already reach the file as the window's (`recordRendererConsole`).
 */
const isMainProcess = process.type === "browser";

export const logger = createLogger({
  service: "desktop-main",
  pretty: process.env.NODE_ENV !== "production",
  ...(isMainProcess ? { tee: { stream: logFileStream(mainLogFile), level: "info" } } : {}),
});

/**
 * REL-LOG-06: main's last log lines (info and above, scrubbed as recorded), the window's too, for an opted-in error
 * report. Kept from the first line on; `index.ts` plugs it in with `setReportTrail`.
 */
export const mainReportTrail = createReportTrail();

/**
 * UX-SUP-02, UX-SUP-05: the log every feedback message carries, main's info, warning and error lines and the
 * window's, scrubbed as recorded. Kept from the first line on; `index.ts` hands it to `registerFeedbackIpc`.
 */
export const mainErrorLog = createErrorLog();

export const scopeLogger = (scope: string, options: { reported?: boolean } = {}) =>
  teeLoggerToTrail(childLogger(logger, { scope }), scope, mainReportTrail, { ...options, errorLog: mainErrorLog });

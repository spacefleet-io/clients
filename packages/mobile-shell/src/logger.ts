/**
 * The phone apps' structured logger (Badger, Parrot: REL-FAM-03, one app basis).
 *
 * In dev builds all levels are emitted: debug/info via console.log, warn/error via console.warn, so the on-device
 * LogBox (yellow "Open debugger to view warnings" banner) only shows real warnings. In production builds, only warn
 * and error are emitted. A Badger profile build made for dev-stack testing (SF_DEV_TICKET_KEY=1, which a release build
 * refuses) emits all levels too: the TV harness follows the app through its info lines.
 *
 * Every info/warn/error line, in production builds too, also goes to the app's feedback log (`readErrorLog`): the
 * newest lines, scrubbed as they are recorded, kept in memory only and sent with every feedback message (UX-SUP-02,
 * UX-SUP-05).
 * Every info/warn/error line, in production builds too, also goes to the error-report trail: the last lines, scrubbed
 * as they are recorded, kept in memory only and sent solely with an error report the user opted in to (REL-LOG-06).
 *
 * Usage:
 *   const log = scopeLogger("auth");
 *   log.info("login.start", { email });
 *   log.error("login.failed", { status: 401 });
 */
import { createErrorLog } from "@space/error-report/error-log";
import { logFieldsLineOf, logReportErrorOf, logReportLineOf, reportLogLine } from "@space/error-report/log-reports";
import { createReportTrail, setReportTrail } from "@space/error-report/report-details";

type LogLevel = "debug" | "info" | "warn" | "error";

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

// React Native defines `__DEV__` as a global; a test runner without it gets production behaviour.
// `process.env.SF_DEV_TICKET_KEY` must stay spelled out: Badger's babel plugin replaces that exact expression.
const minLevel: LogLevel = (typeof __DEV__ !== "undefined" && __DEV__) || process.env.SF_DEV_TICKET_KEY === "1" ? "debug" : "warn";

const errorLog = createErrorLog();
const reportTrail = createReportTrail();
setReportTrail(reportTrail);

export const readErrorLog = (): string => errorLog.read();

const emit = (level: LogLevel, scope: string, event: string, data: Record<string, unknown> | undefined, reports: boolean) => {
  const prefix = `[${level.toUpperCase()}] [${scope}]`;
  const payload = data ? JSON.stringify(data) : undefined;
  if (level !== "debug") {
    const line = `${event}${payload ? ` ${payload}` : ""}`;
    reportTrail.record(level, scope, line);
    errorLog.record(level, scope, data ? logFieldsLineOf(event, data) : event);
    if (level !== "info") {
      // REL-LOG-06 (Chris 2026-12-08): reported on its own while error reports are on (a no-op while off): the event
      // and its code fields, so one recurring line is one issue whatever its other fields hold.
      const reported = reports ? logReportLineOf(event, data ?? {}) : undefined;
      if (reported) reportLogLine(level, scope, reported, data ? logReportErrorOf(data) : undefined);
    }
  }
  if (LEVEL_RANK[level] < LEVEL_RANK[minLevel]) return;
  const sink = level === "debug" || level === "info" ? console.log : console.warn;
  if (payload) {
    sink(`${prefix} ${event}`, payload);
  } else {
    sink(`${prefix} ${event}`);
  }
};

export type MobileLogger = {
  debug: (event: string, data?: Record<string, unknown>) => void;
  info: (event: string, data?: Record<string, unknown>) => void;
  warn: (event: string, data?: Record<string, unknown>) => void;
  error: (event: string, data?: Record<string, unknown>) => void;
};

/**
 * `reported: false` (REL-LOG-31): the scope's warn and error lines still go to the device log, the error log and the
 * report trail, but are never reported on their own (REL-LOG-06): lines about answers the calling code handles itself.
 */
export const scopeLogger = (scope: string, options: { reported?: boolean } = {}): MobileLogger => {
  const reports = options.reported ?? true;
  return {
    debug: (event, data) => emit("debug", scope, event, data, reports),
    info: (event, data) => emit("info", scope, event, data, reports),
    warn: (event, data) => emit("warn", scope, event, data, reports),
    error: (event, data) => emit("error", scope, event, data, reports),
  };
};

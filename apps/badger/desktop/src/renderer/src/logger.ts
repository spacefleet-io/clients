import { logReportErrorOf, logReportLineOf, reportLogLine } from "@space/error-report/log-reports";
import { createBrowserLogger, type BrowserLogger, type BrowserLogTap } from "@space/logger/browser";

/**
 * REL-LOG-06 (Chris 2026-12-08): with error reports on, each warn, error and fatal line of this window is reported on
 * its own: its message and code fields under its scope, with the Error it was logged with. A no-op while reports are
 * off. Main does not report the window's console lines it records, so each line is reported once.
 */
export const reportRendererLogLine: BrowserLogTap = (level, fields, text) => {
  const line = logReportLineOf(text, fields);
  if (!line) return;
  const scope = typeof fields.scope === "string" ? fields.scope : "renderer";
  reportLogLine(level === "warn" ? "warn" : "error", scope, line, logReportErrorOf(fields));
};

/**
 * Shared renderer-side logger for badger-desktop. Wraps `console.*` with
 * level gating so debug traces are available in dev (`VITE_SF_LOG_LEVEL=debug`
 * or `__sfLog.setLevel("trace")` from DevTools) and silenced in production.
 *
 * Import and scope via `.child({ scope: "..." })` at the top of each module:
 *
 *   import { rendererLogger } from "@/logger";
 *   const log = rendererLogger.child({ scope: "play-trace" });
 *   log.debug({ id }, "handlePlayMedia:click");
 *
 * Do NOT call `console.*` directly — an ESLint rule will flag it.
 */
export const rendererLogger: BrowserLogger = createBrowserLogger({
  service: "badger-desktop-renderer",
  tap: reportRendererLogLine,
});

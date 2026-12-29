/**
 * REL-LOG-06: what an opted-in report from a desktop app carries besides the error, so it can be diagnosed without
 * asking the user: the main process's log trail (its own lines and the window's, scrubbed as recorded) and a few
 * anonymous facts about the computer (`./desktopFacts`). The window adds only its screen; a window's report reaches
 * the main process and gets the trail and these facts here.
 */
import { setDesktopReportDetails, type DesktopFactsDeps } from "./desktopFacts";
import { reportLogLine } from "./logReports";
import { createReportTrail, setReportTrail, type ReportTrail, type ReportTrailLevel } from "./reportDetails";

/** A window console level (Electron's `console-message`) as a trail level; debug lines stay out. */
export const trailLevelOf = (consoleLevel: string): ReportTrailLevel | null =>
  consoleLevel === "info" ? "info" : consoleLevel === "warning" ? "warn" : consoleLevel === "error" ? "error" : null;

/**
 * REL-LOG-06 (Chris 2026-12-08): with error reports on, each warning and error line of the window is reported on its
 * own, under scope `window` (the window has no logger of its own; its reporting code's `[error-report]` lines are
 * skipped by the reporter). A no-op while reports are off.
 */
export const reportWindowConsole = (consoleLevel: string, message: string): void => {
  if (consoleLevel === "warning") reportLogLine("warn", "window", message);
  else if (consoleLevel === "error") reportLogLine("error", "window", message);
};

/**
 * Plugs this process's report trail and facts in (once, at start) and returns the trail the main log and the window's
 * console lines feed. `language` is read at report time; the background job is set by the app once its state exists.
 */
export const plugReportContext = (deps: DesktopFactsDeps): ReportTrail => {
  const trail = createReportTrail();
  setReportTrail(trail);
  setDesktopReportDetails(deps);
  return trail;
};

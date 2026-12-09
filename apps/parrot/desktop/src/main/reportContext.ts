/**
 * REL-LOG-06: what an opted-in report from Parrot desktop carries besides the error, so it can be diagnosed without
 * asking the user: the main process's log trail (its own lines and the window's, scrubbed as recorded) and a few
 * anonymous facts about the computer (`@space/error-report/desktop-facts`). Kept out of `index.ts`, which needs a
 * running Electron, so tests drive it. The window adds only its screen (renderer `reportScreen.ts`); a window's report
 * reaches this process and gets the trail and these facts here.
 */
import { setDesktopReportDetails, type DesktopFactsDeps } from "@space/error-report/desktop-facts";
import { reportLogLine } from "@space/error-report/log-reports";
import { createReportTrail, setReportTrail, type ReportTrail, type ReportTrailLevel } from "@space/error-report/report-details";
import type { ParrotExportJob, ParrotImportStatus } from "../shared/ipc";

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

const IMPORT_BUSY: Record<ParrotImportStatus["phase"], boolean> = {
  idle: false,
  scanning: true,
  review: true,
  uploading: true,
  publishing: true,
  done: false,
  failed: false,
  cancelled: false,
};

/** What runs in the background right now, as fixed words ("import uploading + export"); nothing when idle. */
export const backgroundJob = (state: { importPhase: ParrotImportStatus["phase"]; exports: readonly Pick<ParrotExportJob, "phase">[] }): string | undefined => {
  const jobs: string[] = [];
  if (IMPORT_BUSY[state.importPhase]) jobs.push(`import ${state.importPhase}`);
  if (state.exports.some((job) => job.phase === "running")) jobs.push("export");
  return jobs.length > 0 ? jobs.join(" + ") : undefined;
};

/**
 * Plugs this process's report trail and facts in (once, at start) and returns the trail the main log and the window's
 * console lines feed. `language` is read at report time; the background job is set by `index.ts` once its state exists.
 */
export const plugReportContext = (deps: DesktopFactsDeps): ReportTrail => {
  const trail = createReportTrail();
  setReportTrail(trail);
  setDesktopReportDetails(deps);
  return trail;
};

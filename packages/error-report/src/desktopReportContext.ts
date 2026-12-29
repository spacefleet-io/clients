/**
 * REL-LOG-06: what an opted-in report from a desktop app carries besides the error, so it can be diagnosed without
 * asking the user: the main process's log trail (its own lines and the window's, scrubbed as recorded) and a few
 * anonymous facts about the computer (`./desktopFacts`). The window adds only its screen; a window's report reaches
 * the main process and gets the trail and these facts here.
 */
import { setDesktopReportDetails, type DesktopFactsDeps } from "./desktopFacts";
import { reportLogLine } from "./logReports";
import { scrubText } from "./scrub";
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
 * The info lines of the window every desktop app's main log keeps: what a window drop held and why a file drag was not
 * taken (UX-ADD-01, `useWindowFileDrop` in `@space/desktop-shell/window-drop`): ordinary use, so info and never an
 * error report, yet the only trace a drop that "doesn't work" leaves. Only counts, fixed words, the hook's own element
 * marks and the drag's MIME types vary in them, so a line of exactly one of these shapes holds nothing to scrub and is
 * written whole (the scrubber would take "image(s)" and "file's" for names).
 */
const DRAG_TYPES = String.raw`\[(?:"[A-Za-z0-9/._+-]+"(?:,"[A-Za-z0-9/._+-]+")*)?\]`;
const WINDOW_DROP_INFO: readonly RegExp[] = [
  /^\[window-drop\] \d+ importable, \d+ image\(s\) left out, \d+ refused$/,
  new RegExp(
    String.raw`^\[window-drop\] file drag not taken: (?:stands aside for <[a-z][a-z0-9]*(?: (?:role|data-testid|data-window-drop)="[A-Za-z0-9_-]+")*> on screen|stands aside: the app asked it to stand aside|the drag started inside the window|no "Files" in the drag, deciding at the drop|not a file drag); types ${DRAG_TYPES}$`,
  ),
];

/**
 * A line the window printed, as the line the app's main log keeps: every warning and error, the window-drop info lines
 * and the app's own `keptInfo` shapes; null for the others, which stay in the window's console. A warning or error comes
 * from the renderer and the libraries running there (a failed fetch prints its URL, a player error the file), so it goes
 * through the REL-LOG-06 scrubber before it is written, as the error log scrubs it (UX-SUP-05).
 */
export const windowConsoleLine = (level: string, message: string, keptInfo: readonly RegExp[] = []): string | null => {
  if (level === "info") return [...WINDOW_DROP_INFO, ...keptInfo].some((shape) => shape.test(message)) ? `[renderer:info] ${message}` : null;
  if (level !== "error" && level !== "warning") return null;
  return `[renderer:${level}] ${scrubText(message)}`;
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

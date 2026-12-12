/**
 * REL-LOG-06: what an opted-in error report of Badger desktop carries besides the error: main's last log lines (main's
 * own and the window's, one trail) and anonymous facts about the computer and the app. The window adds only the
 * screen it shows (`src/renderer/src/lib/reportScreen.ts`). Every value is a fixed word, a version or a coarse size,
 * never a title, a path, an address or an id; the scrubber checks each again when a report is made.
 */
import { setDesktopReportDetails, type DesktopFactsDeps } from "@space/error-report/desktop-facts";
import type { ErrorLog } from "@space/error-report/error-log";
import { logFieldsLineOf, logReportErrorOf, logReportLineOf, reportLogLine } from "@space/error-report/log-reports";
import { setReportDetail, type ReportTrail, type ReportTrailLevel } from "@space/error-report/report-details";

/**
 * The trail line of one pino call (`log.info("text")`, `log.warn({ fields }, "text")`, `log.error(err, "text")`):
 * its message, plus the code-like fields; never the other fields (a url, a file name, a title).
 */
export const trailLineOf = (args: readonly unknown[]): string | undefined => {
  const [first, second] = args;
  if (typeof first === "string") return first || undefined;
  const text = typeof second === "string" ? second : "";
  if (first instanceof Error) return logReportLineOf(text, { errorName: first.name });
  return logReportLineOf(text, first && typeof first === "object" ? first : {});
};

/**
 * The feedback log's line of one pino call (UX-SUP-05): its message plus every field, as the feedback log scrubs each
 * value as it records it (a path, a title or an id goes, `audioSource=prefs` stays). The trail and reports keep only
 * the code-like fields ({@link trailLineOf}).
 */
export const feedbackLineOf = (args: readonly unknown[]): string | undefined => {
  const [first, second] = args;
  if (typeof first === "string") return first || undefined;
  const text = typeof second === "string" ? second : "";
  const line = first instanceof Error
    ? logFieldsLineOf(text, { errorName: first.name, errorMessage: first.message })
    : logFieldsLineOf(text, first && typeof first === "object" ? first : {});
  return line || undefined;
};

const TRAILED: Readonly<Record<string, ReportTrailLevel>> = { info: "info", warn: "warn", error: "error", fatal: "error" };

/** The Error a pino call was logged with (`log.error(err, "text")`, `log.warn({ err }, "text")`), for its stack. */
export const errorOfLogCall = (args: readonly unknown[]): Error | undefined => {
  const [first] = args;
  if (first instanceof Error) return first;
  return first && typeof first === "object" ? logReportErrorOf(first) : undefined;
};

/**
 * `log` with each info, warn, error and fatal line also recorded in `trail` under `scope` (and in `errorLog`, the log
 * a feedback message carries, UX-SUP-05, when given), and each warn, error and fatal line reported on its own while
 * error reports are on (REL-LOG-06, Chris 2026-12-08; a no-op while off). A proxy rather than patched methods: pino
 * swaps its level methods when the level changes, the proxy still sees each call. `reported: false` keeps the trail
 * but never reports a line on its own (REL-LOG-31's failed-call line).
 */
export const teeLoggerToTrail = <L extends object>(
  log: L,
  scope: string,
  trail: ReportTrail,
  options: { reported?: boolean; errorLog?: ErrorLog } = {}
): L => {
  const reports = options.reported ?? true;
  const errorLog = options.errorLog;
  const wrapped = new Map<string, { original: unknown; call: (...args: unknown[]) => unknown }>();
  return new Proxy(log, {
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver);
      const level = typeof prop === "string" ? TRAILED[prop] : undefined;
      if (!level || typeof value !== "function") return value;
      const known = wrapped.get(prop as string);
      if (known?.original === value) return known.call;
      const call = (...args: unknown[]): unknown => {
        const line = trailLineOf(args);
        if (line) {
          trail.record(level, scope, line);
          if (reports && level !== "info") reportLogLine(level, scope, line, errorOfLogCall(args));
        }
        if (errorLog) {
          const feedbackLine = feedbackLineOf(args);
          if (feedbackLine) errorLog.record(level, scope, feedbackLine);
        }
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
      wrapped.set(prop as string, { original: value, call });
      return call;
    },
  });
};

/** What the app is busy with: imports/uploads/transcodes the window reports (the quit warning's), playback. */
export const currentJob = (state: { processing: boolean; playing: boolean }): string | undefined => {
  if (state.processing && state.playing) return "processing playback";
  if (state.processing) return "processing";
  if (state.playing) return "playback";
  return undefined;
};

/**
 * Sets main's facts: the desktop facts every desktop app reports (`@space/error-report/desktop-facts`), and the job
 * Badger is busy with. Nothing is read at start: each is read when a report is made.
 */
export const setMainReportDetails = (
  deps: DesktopFactsDeps & { processing: () => boolean; playing: () => boolean },
): void => {
  setDesktopReportDetails(deps);
  setReportDetail("job", () => currentJob({ processing: deps.processing(), playing: deps.playing() }));
};

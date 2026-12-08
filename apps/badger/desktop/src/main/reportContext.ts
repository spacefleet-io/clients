/**
 * REL-LOG-06: what an opted-in error report of Badger desktop carries besides the error: main's last log lines (main's
 * own and the window's, one trail) and anonymous facts about the computer and the app. The window adds only the
 * screen it shows (`src/renderer/src/lib/reportScreen.ts`). Every value is a fixed word, a version or a coarse size,
 * never a title, a path, an address or an id; the scrubber checks each again when a report is made.
 */
import { setDesktopReportDetails, type DesktopFactsDeps } from "@space/error-report/desktop-facts";
import { setReportDetail, type ReportTrail, type ReportTrailLevel } from "@space/error-report/report-details";

/** Fields of a log line that are codes, never free text, kept in the trail beside its message. */
const CODE_FIELDS = ["event", "errorName", "errorCode", "causeName", "causeCode", "code", "status"] as const;

/**
 * The trail line of one pino call (`log.info("text")`, `log.warn({ fields }, "text")`, `log.error(err, "text")`):
 * its message, plus the code-like fields; never the other fields (a url, a file name, a title).
 */
export const trailLineOf = (args: readonly unknown[]): string | undefined => {
  const [first, second] = args;
  if (typeof first === "string") return first || undefined;
  const parts: string[] = [];
  if (typeof second === "string" && second) parts.push(second);
  if (first instanceof Error) parts.push(`errorName=${first.name}`);
  else if (first && typeof first === "object") {
    const fields = first as Record<string, unknown>;
    for (const key of CODE_FIELDS) {
      const value = fields[key];
      if (typeof value === "string" || typeof value === "number") parts.push(`${key}=${value}`);
    }
  }
  return parts.length > 0 ? parts.join(" ") : undefined;
};

const TRAILED: Readonly<Record<string, ReportTrailLevel>> = { info: "info", warn: "warn", error: "error", fatal: "error" };

/**
 * `log` with each info, warn, error and fatal line also recorded in `trail` under `scope`. A proxy rather than
 * patched methods: pino swaps its level methods when the level changes, the proxy still sees each call.
 */
export const teeLoggerToTrail = <L extends object>(log: L, scope: string, trail: ReportTrail): L => {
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
        if (line) trail.record(level, scope, line);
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

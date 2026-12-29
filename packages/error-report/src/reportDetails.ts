/**
 * REL-LOG-06: what an opted-in report carries besides the error, so it can be diagnosed without asking the user
 * anything: the app's last log lines (the report's breadcrumbs, category `log`), the screen it was on and a few facts
 * about the device (the report's `spacefleet` context). Every app plugs its own trail and facts in here once; each
 * reporting adapter adds them to an event just before the scrubber, which checks every line and value again.
 *
 * Anonymous by construction: a log line goes through the same scrubber as an error message as it is recorded, and a
 * request id is cut out first, as it ties a report to an account in the server logs (REL-LOG-31). A fact is a short
 * fixed word or version, a screen a route shape with no ids. No Sentry import: the UI packages load this without any
 * Sentry code; besides the scrubber it only reads the app's "please update" latch (`@space/shared/appVersion`).
 */
import { getAppUpdateRequired } from "@space/shared/appVersion";
import { isRecord, REPORT_DETAIL_KEYS, REPORT_TRAIL_LINES, type ReportDetailKey, scrubErrorEvent, scrubText } from "./scrub";

export { REPORT_DETAIL_KEYS, REPORT_TRAIL_LINES, type ReportDetailKey };

export type ReportTrailLevel = "info" | "warn" | "error";

export interface ReportTrail {
  /** Records one line, scrubbed now. `scope` is a fixed word for the part of the app (`library`, `player`, `main`). */
  record(level: ReportTrailLevel, scope: string, text: string): void;
  /** The kept lines, oldest first, as report breadcrumbs. */
  breadcrumbs(): ReportBreadcrumb[];
}

export type ReportBreadcrumb = { timestamp: number; level: "info" | "warning" | "error"; category: "log"; message: string };

const SCOPE = /^[a-z][a-z0-9_.-]{0,31}$/;
// `requestId=abc`, `request_id: abc`, `x-request-id: abc`, `reqId=abc`: the name and its value go.
const REQUEST_ID = /\b(?:x-)?req(?:uest)?[-_ ]?ids?\b\s*[=:]\s*(?:\[[^\]]*\]|\S+)/gi;
const LEVELS: Record<ReportTrailLevel, ReportBreadcrumb["level"]> = { info: "info", warn: "warning", error: "error" };

/** Cuts request ids out of a log line, then scrubs it like an error message. */
export const scrubLogLine = (text: string): string => scrubText(text.replace(REQUEST_ID, "").replace(/\s{2,}/g, " ").trim());

// What a line repeats from its breadcrumb or its prefix: the logger's `level=` (the breadcrumb has its level) and
// `service=` (the `[service]` prefix names it), and the `[object Object]` a logged object leaves where no console
// formatter turned it into fields.
const NOISE = /(?:^|\s)(?:level=(?:trace|debug|info|warn|error|fatal)|service=\S+)(?=\s|$)|\[object \w+\]/g;
/** REL-LOG-06 (2026-12-18): how many of a kind's newest lines a repeat is folded into. */
const FOLD_WINDOW = 8;
/** REL-LOG-06 (2026-12-18): warnings and errors kept apart from the info lines. */
const TRAIL_WARNINGS = 40;

type TrailEntry = { seq: number; timestamp: number; level: ReportBreadcrumb["level"]; message: string; count: number };

/**
 * REL-LOG-06: the newest `maxLines` lines. A line equal to one of the last few of its kind is kept once with its count
 * (`(N times)`), at its latest time, so a line logged in a loop takes one place; up to 40 warnings and errors are kept apart
 * and the newest info lines fill the rest, so a burst of info cannot push out the warning that explains a report.
 */
export function createReportTrail(options: { maxLines?: number; now?: () => Date } = {}): ReportTrail {
  const maxLines = options.maxLines ?? REPORT_TRAIL_LINES;
  const maxWarnings = Math.min(TRAIL_WARNINGS, maxLines);
  const now = options.now ?? (() => new Date());
  const infos: TrailEntry[] = [];
  const warnings: TrailEntry[] = [];
  let seq = 0;
  return {
    record(level, scope, text) {
      const where = SCOPE.test(scope) ? scope : "app";
      const line = scrubLogLine(text.replace(NOISE, " "));
      if (line === "") return;
      const message = line.startsWith(`[${where}] `) ? line : `[${where}] ${line}`;
      const kept = level === "info" ? infos : warnings;
      const cap = level === "info" ? maxLines : maxWarnings;
      let count = 1;
      for (let i = kept.length - 1; i >= Math.max(0, kept.length - FOLD_WINDOW); i -= 1) {
        const entry = kept[i]!;
        if (entry.message === message && entry.level === LEVELS[level]) {
          count += entry.count;
          kept.splice(i, 1);
          break;
        }
      }
      kept.push({ seq: seq++, timestamp: now().getTime() / 1000, level: LEVELS[level], message, count });
      if (kept.length > cap) kept.splice(0, kept.length - cap);
    },
    breadcrumbs() {
      const shownInfos = infos.slice(Math.max(0, infos.length - (maxLines - warnings.length)));
      return [...warnings, ...shownInfos]
        .sort((a, b) => a.seq - b.seq)
        .map(({ timestamp, level, message, count }) => ({ timestamp, level, category: "log", message: count > 1 ? `${message} (${count} times)` : message }));
    },
  };
}

/** A fact: a fixed word or version, or a function read each time a report is made. */
export type ReportDetailValue = string | undefined | (() => string | undefined);

const details = new Map<ReportDetailKey, ReportDetailValue>();
let trail: ReportTrail | undefined;

/** Sets (or, with `undefined`, clears) one fact. A function is read each time a report is made. */
export const setReportDetail = (key: ReportDetailKey, value: ReportDetailValue): void => {
  if (value === undefined) details.delete(key);
  else details.set(key, value);
};

/** Sets several fixed facts at once (META-ANON-18's ticket facts); a key left out keeps its value. */
export const setReportDetails = (facts: Partial<Record<ReportDetailKey, string>>): void => {
  for (const [key, value] of Object.entries(facts) as [ReportDetailKey, string][]) setReportDetail(key, value);
};

/** Plugs in (or, with `undefined`, unplugs) the process's log trail. */
export const setReportTrail = (next: ReportTrail | undefined): void => {
  trail = next;
};

const GB = 1024 ** 3;
const BUCKETS: ReadonlyArray<[number, string]> = [
  [GB / 2, "under 512 MB"],
  [GB, "under 1 GB"],
  [2 * GB, "under 2 GB"],
  [4 * GB, "under 4 GB"],
  [8 * GB, "under 8 GB"],
  [16 * GB, "under 16 GB"],
  [32 * GB, "under 32 GB"],
];

/** A free-memory or free-disk size as a coarse range, so no exact figure travels. */
export const sizeBucket = (bytes: number): string | undefined => {
  if (!Number.isFinite(bytes) || bytes < 0) return undefined;
  return BUCKETS.find(([limit]) => bytes < limit)?.[1] ?? "over 32 GB";
};

const readDetails = (): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [key, value] of details) {
    try {
      const resolved = typeof value === "function" ? value() : value;
      if (resolved) out[key] = resolved;
    } catch {
      // A fact that cannot be read now is left out; the report still goes.
    }
  }
  return out;
};

type Json = Record<string, unknown>;

/**
 * Adds this process's log trail and facts to an SDK event, before `scrubErrorEvent`. A fact already on the event
 * wins: a desktop window's report reaches the main process with the window's screen set, and main only adds its own.
 * The trail replaces whatever breadcrumbs the event had.
 */
export function withReportDetails<T extends object>(event: T): T {
  const source = event as Json;
  const contexts = isRecord(source.contexts) ? source.contexts : {};
  const existing = isRecord(contexts.spacefleet) ? contexts.spacefleet : {};
  const merged = { ...readDetails(), ...existing };
  const out: Json = { ...source };
  if (Object.keys(merged).length > 0) out.contexts = { ...contexts, spacefleet: merged };
  const lines = trail?.breadcrumbs();
  if (lines && lines.length > 0) out.breadcrumbs = { values: lines };
  return out as T;
}

/**
 * An app report's `beforeSend`: this process's trail and facts, then the scrubber. Nothing once the API refused this
 * build with "please update" (REL-CD-29): every later failure is that refusal, which the build's update fixes, so a
 * build below the floor opens no Bugsink issue (REL-LOG-06, 2026-12-10).
 */
export const prepareReport = <T extends object>(event: T): T | null =>
  getAppUpdateRequired() ? null : scrubErrorEvent(withReportDetails(event));

/** `libraryKey` → `library-key`, `nowPlaying` → `now-playing`: a code word as a segment of the report's screen. */
export const screenSegment = (word: string): string => word.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();

/** A desktop window's screen before its library: sign-in, or setup at its step. */
export const appScreenShape = (screen: "sign-in" | "setup", setupStep: string): string =>
  screen === "setup" ? `setup/${screenSegment(setupStep)}` : "sign-in";

/**
 * REL-LOG-06: with error reports on, every warning and error line an app logs is reported too, not only crashes
 * (Chris 2026-12-08). Each client's logger hands its warn/error lines to `reportLogLine`; the reporting adapter that is
 * running (desktop main, desktop window, phone and TV, web player) plugs its sink in while reporting is on and unplugs
 * it when it stops, so with reporting off a line goes nowhere. No SDK imports: loggers load this without any SDK code.
 */
import { scrubLogLine } from "./reportDetails";

export type LogReportLevel = "warning" | "error";

export type LogReportSink = (level: LogReportLevel, scope: string, line: string, error?: unknown) => void;

let sink: LogReportSink | undefined;
let reporting = false;

/** Plugs in (or, with `undefined`, unplugs) the running adapter. */
export const setLogReportSink = (next: LogReportSink | undefined): void => {
  sink = next;
};

// The reporting code's own lines ("[error-report] reporting started", "could not apply the answer") are never
// reported: a broken reporter would otherwise report about itself.
const OWN_SCOPE = "error-report";
const isOwnLine = (scope: string, line: string): boolean => scope === OWN_SCOPE || line.trimStart().startsWith(`[${OWN_SCOPE}]`);

/**
 * Called by every client logger for each warn, error and fatal line. `error`, when the line was logged with one,
 * gives the report its stack. Does nothing while reporting is off, never throws into the logger, and ignores a line
 * logged while a report is being made (an SDK that logs would loop).
 */
export const reportLogLine = (level: "warn" | "error", scope: string, line: string, error?: unknown): void => {
  if (!sink || reporting || isOwnLine(scope, line)) return;
  reporting = true;
  try {
    sink(level === "warn" ? "warning" : "error", scope, line, error);
  } catch (err) {
    console.warn("[error-report] could not report a log line", err);
  } finally {
    reporting = false;
  }
};

/** Fields of a structured log line that are codes, never free text: the only fields a reported line keeps. */
export const LOG_CODE_FIELDS = ["event", "errorName", "errorCode", "causeName", "causeCode", "code", "status"] as const;

/**
 * The reported line of a structured log call: its message plus its code fields (`status=503 code=E_TRACK`), never
 * its other fields (a url, a file name, a title). `undefined` when nothing is left.
 */
export const logReportLineOf = (text: string, fields: object): string | undefined => {
  const parts: string[] = text ? [text] : [];
  for (const key of LOG_CODE_FIELDS) {
    const value: unknown = Reflect.get(fields, key);
    if (typeof value === "string" || typeof value === "number") parts.push(`${key}=${value}`);
  }
  return parts.length > 0 ? parts.join(" ") : undefined;
};

// Fields are taken from plain objects only: a class instance (a DOM node, a player engine) holds internals, often
// cyclic, so it reads as `[object Name]`; a Date as its ISO time.
const isPlainObject = (value: unknown): value is object => {
  if (typeof value !== "object" || value === null) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

const fieldValueOf = (value: unknown): string => {
  if (Array.isArray(value)) {
    try {
      return JSON.stringify(value);
    } catch {
      return "[unserializable]";
    }
  }
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "Invalid Date" : value.toISOString();
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  if (typeof value === "object" && value !== null) return `[object ${value.constructor?.name ?? "Object"}]`;
  return String(value);
};

/**
 * The feedback log's line of a structured log call (UX-SUP-02): its message plus every field as `key=value`, a nested
 * object's as `key.sub=value`. Fields, not JSON: the scrubber drops quoted text whole, so a JSON payload would arrive
 * as `{<redacted>}`, while a field keeps a value shaped like a code (`audioSource=original`, `audioDefault=2`) and
 * still loses a title, a path or an id. An array goes as JSON, so its strings go. A cycle reads `[circular]`.
 */
export const logFieldsLineOf = (text: string, fields: object): string => {
  const parts: string[] = text ? [text] : [];
  const open = new Set<object>([fields]);
  const add = (prefix: string, source: object): void => {
    for (const [key, value] of Object.entries(source)) {
      if (value === undefined || typeof value === "function") continue;
      if (!isPlainObject(value)) parts.push(`${prefix}${key}=${fieldValueOf(value)}`);
      else if (open.has(value)) parts.push(`${prefix}${key}=[circular]`);
      else {
        open.add(value);
        add(`${prefix}${key}.`, value);
        open.delete(value);
      }
    }
  };
  add("", fields);
  return parts.join(" ");
};

/** The Error a structured log line carries in `err` or `error`, for the report's stack. */
export const logReportErrorOf = (fields: object): Error | undefined => {
  const err: unknown = Reflect.get(fields, "err");
  if (err instanceof Error) return err;
  const error: unknown = Reflect.get(fields, "error");
  return error instanceof Error ? error : undefined;
};

/** How many distinct lines one run of reporting sends at most: each new Bugsink issue posts an alert (REL-LOG-12). */
export const MAX_LOG_REPORTS_PER_RUN = 25;

/** What a sink needs from an SDK: the two `capture` calls every Sentry SDK has. */
export type LogReportCapture = {
  captureMessage(message: string, context: LogReportContext): unknown;
  captureException(error: unknown, context: LogReportContext): unknown;
};

export type LogReportContext = { level: LogReportLevel; fingerprint: string[] };

const SCOPE = /^[A-Za-z][A-Za-z0-9_.:-]{0,47}$/;

/**
 * The fingerprint of a line: its scope and its scrubbed text with every number made `<n>`, so a line that only
 * differs by a count, a status or a duration is the same Bugsink issue.
 */
export const logReportFingerprint = (scope: string, scrubbed: string): string[] => [scope, scrubbed.replace(/\d+/g, "<n>")];

/**
 * The sink an adapter plugs in while reporting is on: the scrubbed line as the report's message (`[scope] line`), at
 * level warning or error, grouped by `logReportFingerprint`. A line logged with an Error is captured as that error,
 * so the report has its stack; the line itself is the last of the report's log trail. Each fingerprint is sent once
 * per run and at most `max` lines per run, so a looping warning cannot flood Bugsink and the alert room.
 */
export const createLogReportSink = (capture: LogReportCapture, options: { max?: number } = {}): LogReportSink => {
  const max = options.max ?? MAX_LOG_REPORTS_PER_RUN;
  const sent = new Set<string>();
  let capped = false;
  return (level, rawScope, line, error) => {
    const scope = SCOPE.test(rawScope) ? rawScope : "app";
    const scrubbed = scrubLogLine(line);
    if (!scrubbed) return;
    const fingerprint = logReportFingerprint(scope, scrubbed);
    const key = fingerprint.join("\n");
    if (sent.has(key)) return;
    if (sent.size >= max) {
      if (!capped) console.info(`[error-report] log line reports capped at ${max} this run`);
      capped = true;
      return;
    }
    sent.add(key);
    const context: LogReportContext = { level, fingerprint };
    if (error instanceof Error) capture.captureException(error, context);
    else capture.captureMessage(`[${scope}] ${scrubbed}`, context);
  };
};

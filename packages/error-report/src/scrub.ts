/**
 * REL-LOG-06 scrubber. A report may carry only the error, its stack trace, the
 * app version, the operating system, the app's last log lines (breadcrumbs of
 * category `log`), the screen as a route shape and a few device facts (the
 * `spacefleet` context: architecture, install kind, model, language, versions,
 * free memory and disk as ranges). It never carries a file name, a title, a
 * path, a URL, a user or account detail, a request id, or an address.
 *
 * The scrubber is an ALLOWLIST: it builds a new event from the few fields we
 * want and copies nothing else, so a field a future SDK version adds is dropped
 * until someone decides it is safe.
 */

/** Longest exception message we keep, in characters. */
export const MAX_MESSAGE_LENGTH = 300;
/**
 * Longest line the feedback log keeps (UX-SUP-05), in characters: a structured line holds its decision fields after
 * ids and preferences (`[track-prefs] play-start selection` runs past 500), and the 300 of a report cut them off.
 */
export const MAX_LOG_LINE_LENGTH = 2000;

const URL_PATTERN = /\b[a-z][a-z0-9+.-]*:\/\/[^\s'"`)\]]*/gi;
const QUOTED_PATTERN = /(["'`])(?:(?!\1)[^\n])*\1/g;
// A path runs to the end of the line, as it may hold spaces ("/media/Blade Runner (1982).mkv"), or to the next log
// field (` status=404`, the `key=value` of logFieldsLineOf), so one path field no longer takes the fields after it.
const TO_LINE_OR_FIELD_END = String.raw`(?:(?!\s[\p{Ll}_$][\p{L}\d_$.-]*=)[^\n])*`;
const WINDOWS_PATH_PATTERN = new RegExp(String.raw`(?:\b[A-Za-z]:[\\/]|\\\\[^\s\\/]+[\\/])${TO_LINE_OR_FIELD_END}`, "gu");
// An absolute or home-relative path after whitespace, a bracket, `=` `:` `,`, or at the start.
const POSIX_PATH_PATTERN = new RegExp(String.raw`(^|[\s(\[=:,])(?:~|\.{1,2})?\/[\w.@%+~\-]${TO_LINE_OR_FIELD_END}`, "gu");
// A relative path ("Movies/Dune Part Two.mkv"): a word, a slash, then as far as an absolute path goes.
const RELATIVE_PATH_PATTERN = new RegExp(String.raw`\b[\w.\-]+\/[\w.@%+~\-]${TO_LINE_OR_FIELD_END}`, "gu");
// A bare file name with a media or document extension ("Dune.Part.Two.2024.mkv").
const FILE_NAME_PATTERN = /[^\s/\\'"`<>]+\.(?:mkv|mp4|m4v|avi|mov|webm|wmv|flv|mpg|mpeg|mp3|m4a|flac|ogg|opus|wav|aac|aiff|alac|wma|lrc|txt|cue|m3u|m3u8|srt|ass|ssa|vtt|sub|idx|jpg|jpeg|png|webp|gif|nfo|iso|zip|rar|7z|pdf|epub|db|sqlite)\b/gi;
const EMAIL_PATTERN = /[^\s@<>()[\]"']+@[^\s@<>()[\]"']+\.[A-Za-z]{2,}/g;
const IPV4_PATTERN = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const IPV6_PATTERN = /\b(?:[0-9a-f]{1,4}:){3,7}[0-9a-f]{1,4}\b/gi;
const UUID_PATTERN = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const HEX_ID_PATTERN = /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{8,}\b/gi;
const LONG_NUMBER_PATTERN = /\b\d{4,}\b/g;

// What a word of an error message may look like and still be kept (REL-LOG-06). Anything else could be part of an
// unquoted title ("Cannot open Blade Runner 2049 (2017) 2160p"), so it goes.
const PLACEHOLDER_WORD = /^<[a-z]+>$/;
const SHORT_NUMBER_WORD = /^\d{1,3}$/;
// A count range ("10-99", "600+", META-ANON-18's ticket reserve size): short numbers only, so no more than they say.
const COUNT_RANGE_WORD = /^\d{1,3}(?:-\d{1,3}|\+)$/;
// A version ("v0.1.131", "45.2.3"): digits and dots only, so it cannot hold a title's words.
const VERSION_WORD = /^v?\d{1,3}(?:\.\d{1,4}){1,3}$/;
// Lowercase words and identifiers: "properties", "undefined", "process.env", "is_ready". No digits: a host name
// ("nas01.lan"), a release name ("the.office.s03e04.720p.web") or an id ("tz4a98xxat96iws9zmbrgj3a") has them.
const LOWERCASE_WORD = /^[\p{Ll}_$][\p{Ll}_$.-]*$/u;
// A processor type, alone or after a system name: "x64", "arm64", "linux-x64", "darwin-arm64".
const PLATFORM_WORD = /^(?:[a-z]+-)?(?:x64|x86|x86_64|ia32|arm64|aarch64|armv7l)$/;
// Error codes: ENOENT, SQLITE_BUSY, HTTP, JSON.
const CODE_WORD = /^[A-Z][A-Z_]+$/;
// Code identifiers with a capital inside: TypeError, readFile, LibraryVersionDowngradeError, foo.barBaz.
const IDENTIFIER_WORD = /^[A-Za-z_$][A-Za-z_$.]*[a-z][A-Z][A-Za-z_$.]*$/;
/**
 * Capitalised words kept when they open a clause (the message's first word, or the first after `:` `.` `!` `?`):
 * how error messages start. Anywhere else a capitalised word goes, as titles are capitalised.
 */
const CLAUSE_STARTS: Record<string, true> = Object.fromEntries(
  [
    "A", "An", "The", "This", "No", "Not", "Cannot", "Could", "Can", "Did", "Does", "Do", "Is", "Was", "Has", "Must", "Should",
    "Failed", "Failure", "Unable", "Unexpected", "Unknown", "Invalid", "Missing", "Expected", "Required", "Unsupported",
    "Error", "Exception", "Uncaught", "Unhandled", "Network", "Request", "Response", "Timeout", "Timed", "Permission",
    "Access", "Maximum", "Out", "Object", "Attempted", "Load", "Invariant", "Value", "Native", "Module", "Internal",
    "Aborted", "Too", "Connection", "Server", "Database", "Storage", "Operation", "Already", "Only", "Rejected", "Refused",
    "Bad", "Empty", "Reading", "Writing", "Stream", "Socket", "Render", "Rendered", "Encountered", "Status", "Quota",
    "Memory", "Version", "Sync", "Key",
  ].map((word) => [word, true])
);
const CLAUSE_END = /[:.!?]$/;

const keptWord = (core: string, clauseStart: boolean): boolean =>
  core === "" ||
  PLACEHOLDER_WORD.test(core) ||
  SHORT_NUMBER_WORD.test(core) ||
  COUNT_RANGE_WORD.test(core) ||
  VERSION_WORD.test(core) ||
  LOWERCASE_WORD.test(core) ||
  PLATFORM_WORD.test(core) ||
  CODE_WORD.test(core) ||
  IDENTIFIER_WORD.test(core) ||
  (clauseStart && Object.hasOwn(CLAUSE_STARTS, core));

// A log field (`status=503`, `code=UNAVAILABLE`, `errorName=Error`): a lowercase name, then a value judged like a word
// that opens a clause, so a bare error class name stays and a title ("title=Numb") still goes.
const FIELD_WORD = /^([\p{Ll}_$][\p{L}\d_$.-]*)=(.+)$/u;

/** Replaces every word whose shape is not allowed with `<redacted>`, a run of them with one. */
function redactUnknownWords(text: string): string {
  let clauseStart = true;
  const out = text.split(/(\s+)/).map((part) => {
    if (!part || /^\s+$/.test(part)) {
      if (part.includes("\n")) clauseStart = true;
      return part;
    }
    const [, lead = "", core = "", trail = ""] = /^([([{]*)(.*?)([)\]},;:.!?]*)$/s.exec(part) ?? [];
    const keep = keptWord(core, clauseStart);
    clauseStart = CLAUSE_END.test(trail);
    if (keep) return part;
    const field = FIELD_WORD.exec(core);
    if (!field) return `${lead}<redacted>${trail}`;
    return keptWord(field[2]!, true) ? part : `${lead}${field[1]}=<redacted>${trail}`;
  });
  return out.join("").replace(/<redacted>(?:\s+<redacted>)+/g, "<redacted>");
}

/**
 * Removes everything from a string that could name a file, a place, an address or an account, by pattern.
 * Quoted text goes as a whole: a title in an error ("Cannot play 'Blade Runner'") cannot be told apart from an
 * identifier by pattern, and the stack already says where the error happened.
 */
const replacePatterns = (text: string): string =>
  text
    .replace(URL_PATTERN, "<url>")
    .replace(QUOTED_PATTERN, "<redacted>")
    .replace(WINDOWS_PATH_PATTERN, "<path>")
    .replace(POSIX_PATH_PATTERN, (_all, lead: string) => `${lead}<path>`)
    .replace(RELATIVE_PATH_PATTERN, "<path>")
    .replace(FILE_NAME_PATTERN, "<file>")
    .replace(EMAIL_PATTERN, "<email>")
    .replace(UUID_PATTERN, "<id>")
    .replace(IPV6_PATTERN, "<ip>")
    .replace(IPV4_PATTERN, "<ip>")
    .replace(HEX_ID_PATTERN, "<id>")
    .replace(LONG_NUMBER_PATTERN, "<n>");

const capLength = (text: string, maxLength = MAX_MESSAGE_LENGTH): string =>
  text.length > maxLength ? `${text.slice(0, maxLength)}...` : text;

/** A code string (a function or class name, a release): the patterns only, as code is not English. */
const scrubCode = (text: string): string => capLength(replacePatterns(text));

/**
 * Removes everything from free text (an error message, a log line) that could name a file, a title, a place, an
 * address or an account. After the patterns, an unquoted title cannot be found by pattern, so only words shaped
 * like error text are kept: lowercase words, error codes, code identifiers, short numbers and the fixed words an
 * error message starts a clause with. Cut at `maxLength` characters (a report's {@link MAX_MESSAGE_LENGTH} unless
 * the caller keeps longer lines, as the feedback log does with {@link MAX_LOG_LINE_LENGTH}).
 */
export function scrubText(text: string, maxLength = MAX_MESSAGE_LENGTH): string {
  return capLength(redactUnknownWords(replacePatterns(text)), maxLength);
}

/**
 * Reduces a script location to `app:///<bundle file name>`. A bundle name
 * (`index-3f9a.js`) says where the code lives; the folders before it hold the
 * user's name and install location. Source-map matching works on the debug id,
 * and `debug_meta` goes through this same function, so both stay in step.
 */
export function normalizeScriptPath(location: string): string {
  const withoutQuery = location.split(/[?#]/, 1)[0] ?? "";
  const last = withoutQuery.split(/[\\/]/).filter(Boolean).pop() ?? "";
  const name = last.replace(/[^\w.@+-]/g, "_");
  return name ? `app:///${name}` : "app:///unknown";
}

type Json = Record<string, unknown>;
export const isRecord = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const asString = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
const asNumber = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);

function pick(source: unknown, keys: readonly string[], map: (key: string, value: unknown) => unknown = (_k, v) => v): Json | undefined {
  if (!isRecord(source)) return undefined;
  const out: Json = {};
  for (const key of keys) {
    const value = map(key, source[key]);
    if (value !== undefined && value !== null) out[key] = value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function scrubFrame(frame: unknown): Json | undefined {
  if (!isRecord(frame)) return undefined;
  const out: Json = {};
  const fn = asString(frame.function);
  if (fn) out.function = scrubCode(fn).slice(0, 120);
  const filename = asString(frame.filename) ?? asString(frame.abs_path);
  if (filename) {
    out.filename = normalizeScriptPath(filename);
    out.abs_path = out.filename;
  }
  const lineno = asNumber(frame.lineno);
  if (lineno !== undefined) out.lineno = lineno;
  const colno = asNumber(frame.colno);
  if (colno !== undefined) out.colno = colno;
  if (typeof frame.in_app === "boolean") out.in_app = frame.in_app;
  const debugId = asString(frame.debug_id);
  if (debugId) out.debug_id = debugId;
  // `vars`, `pre_context`, `context_line`, `post_context` and `module` are left out on purpose.
  return out;
}

function scrubException(exception: unknown): Json | undefined {
  if (!isRecord(exception)) return undefined;
  const out: Json = {};
  const type = asString(exception.type);
  if (type) out.type = scrubCode(type).slice(0, 80);
  const value = asString(exception.value);
  if (value) out.value = scrubText(value);
  const mechanism = pick(exception.mechanism, ["type", "handled"]);
  if (mechanism) out.mechanism = mechanism;
  if (isRecord(exception.stacktrace) && Array.isArray(exception.stacktrace.frames)) {
    out.stacktrace = { frames: exception.stacktrace.frames.map(scrubFrame).filter((f): f is Json => f !== undefined) };
  }
  return out;
}

function scrubDebugMeta(debugMeta: unknown): Json | undefined {
  if (!isRecord(debugMeta) || !Array.isArray(debugMeta.images)) return undefined;
  const images = debugMeta.images
    .map((image) => {
      if (!isRecord(image)) return undefined;
      const out: Json = {};
      const type = asString(image.type);
      const debugId = asString(image.debug_id);
      const codeFile = asString(image.code_file);
      if (!type || !debugId || !codeFile) return undefined;
      out.type = type;
      out.debug_id = debugId;
      out.code_file = normalizeScriptPath(codeFile);
      return out;
    })
    .filter((image): image is Json => image !== undefined);
  return images.length > 0 ? { images } : undefined;
}

/**
 * The device and app facts a report may carry under `contexts.spacefleet` (set through `setReportDetail`).
 * Defined here, not in reportDetails, as the scrubber is the one place that decides what may travel.
 */
export const REPORT_DETAIL_KEYS = [
  "screen",
  "job",
  "arch",
  "install",
  "distro",
  "os_version",
  "model",
  "language",
  "mpv",
  "ffmpeg",
  "memory_free",
  "disk_free",
  // META-ANON-18: the anonymous lookup tickets held at load, as a range, and the last refusal's kind.
  "tickets_held",
  "ticket_refusal",
] as const;
export type ReportDetailKey = (typeof REPORT_DETAIL_KEYS)[number];

// A fact is a short fixed word or version ("arm64", "Ubuntu 24.04", "Pixel 8 Pro", "under 4 GB"); a screen a route
// shape ("library/details"). Anything holding an apostrophe or a slash elsewhere goes. A fact the app's own state
// fills (screen, job, language, install, ranges) also goes when it holds an id or a long number; a fact the system
// reports ("SM-G9910", "7.1-20241010") keeps its digits, as no user data reaches it.
const DETAIL_VALUE = /^[A-Za-z0-9][A-Za-z0-9 ._+()-]{0,47}$/;
const SCREEN_VALUE = /^[a-z0-9_-]+(?:\/[a-z0-9_-]+){0,5}$/;
const ID_INSIDE = /[0-9a-f]{8}-[0-9a-f]{4}|\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{8,}\b|\d{4,}/i;
const SYSTEM_FACTS: ReadonlySet<ReportDetailKey> = new Set(["arch", "distro", "os_version", "model", "mpv", "ffmpeg"]);

function scrubDetails(details: unknown): Json | undefined {
  if (!isRecord(details)) return undefined;
  const out: Json = {};
  for (const key of REPORT_DETAIL_KEYS) {
    const value = asString(details[key]);
    if (!value || (!SYSTEM_FACTS.has(key) && ID_INSIDE.test(value))) continue;
    if ((key === "screen" ? SCREEN_VALUE : DETAIL_VALUE).test(value)) out[key] = value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function scrubContexts(contexts: unknown): Json | undefined {
  if (!isRecord(contexts)) return undefined;
  const out: Json = {};
  const os = pick(contexts.os, ["name", "version"]);
  if (os) out.os = os;
  const runtime = pick(contexts.runtime, ["name", "version"]);
  if (runtime) out.runtime = runtime;
  const app = pick(contexts.app, ["app_version", "app_build"]);
  if (app) out.app = app;
  const spacefleet = scrubDetails(contexts.spacefleet);
  if (spacefleet) out.spacefleet = spacefleet;
  return Object.keys(out).length > 0 ? out : undefined;
}

/** How many log lines a report carries, newest kept (REL-LOG-06, 100 since 2026-12-18). */
export const REPORT_TRAIL_LINES = 100;
const BREADCRUMB_LEVELS: Record<string, string> = { info: "info", warn: "warning", warning: "warning", error: "error" };

/**
 * Keeps the app's own log lines (category `log`, see reportDetails) and drops every breadcrumb the SDK made itself
 * (clicks, navigations, network calls, console), as those carry URLs and screen text. Each line is scrubbed again.
 */
function scrubBreadcrumbs(breadcrumbs: unknown): Json | undefined {
  const list = Array.isArray(breadcrumbs) ? breadcrumbs : isRecord(breadcrumbs) && Array.isArray(breadcrumbs.values) ? breadcrumbs.values : [];
  const values: Json[] = [];
  for (const crumb of list) {
    if (!isRecord(crumb) || crumb.category !== "log") continue;
    const message = asString(crumb.message);
    const timestamp = asNumber(crumb.timestamp);
    const level = BREADCRUMB_LEVELS[asString(crumb.level) ?? "info"];
    if (!message || timestamp === undefined || !level) continue;
    values.push({ timestamp, level, category: "log", message: scrubText(message) });
  }
  return values.length > 0 ? { values: values.slice(-REPORT_TRAIL_LINES) } : undefined;
}

/**
 * The only tags a report keeps: which app, which platform, which kind of crash guard, and for an error shown on
 * screen where it was shown, the step that failed and the native code. Values are short fixed words: anything with a
 * space, a slash or over 32 characters (a title, a path, a request id) is dropped.
 */
const REPORT_TAG_KEYS = ["app", "platform", "guard", "shown", "step", "code"] as const;
const REPORT_TAG_VALUE = /^[a-z][a-z0-9_-]{0,31}$/;

function scrubTags(tags: unknown): Json | undefined {
  if (!isRecord(tags)) return undefined;
  const out: Json = {};
  for (const key of REPORT_TAG_KEYS) {
    const value = asString(tags[key]);
    if (value && REPORT_TAG_VALUE.test(value)) out[key] = value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Turns an SDK error event into the report we are willing to send, or `null`
 * when there is nothing to send. Used as `beforeSend` in every SpaceFleet app.
 */
export function scrubErrorEvent<T extends object>(event: T): T | null {
  const source = event as Json;
  const out: Json = {};
  for (const key of ["event_id", "platform", "level", "release", "dist", "environment"] as const) {
    const value = asString(source[key]);
    if (value) out[key] = key === "release" || key === "dist" || key === "environment" ? scrubCode(value) : value;
  }
  const timestamp = asNumber(source.timestamp);
  if (timestamp !== undefined) out.timestamp = timestamp;
  const sdk = pick(source.sdk, ["name", "version"]);
  if (sdk) out.sdk = sdk;

  const exceptionValues = isRecord(source.exception) && Array.isArray(source.exception.values) ? source.exception.values : undefined;
  if (exceptionValues) {
    const values = exceptionValues.map(scrubException).filter((v): v is Json => v !== undefined);
    if (values.length > 0) out.exception = { values };
  }
  const message = asString(source.message) ?? (isRecord(source.logentry) ? asString(source.logentry.message) : undefined);
  if (message) out.message = scrubText(message);
  // A log line's report (logReports.ts) groups by its scope and scrubbed line; each part is scrubbed again here.
  if (Array.isArray(source.fingerprint)) {
    const fingerprint = source.fingerprint.slice(0, 4).filter((part): part is string => typeof part === "string").map((part) => scrubText(part));
    if (fingerprint.length > 0) out.fingerprint = fingerprint;
  }

  const debugMeta = scrubDebugMeta(source.debug_meta);
  if (debugMeta) out.debug_meta = debugMeta;
  const contexts = scrubContexts(source.contexts);
  if (contexts) out.contexts = contexts;
  const tags = scrubTags(source.tags);
  if (tags) out.tags = tags;
  const breadcrumbs = scrubBreadcrumbs(source.breadcrumbs);
  if (breadcrumbs) out.breadcrumbs = breadcrumbs;

  if (!out.exception && !out.message) return null;
  return out as T;
}

/**
 * REL-LOG-06: the opt-in error reports of the web players (Badger, Parrot; Chris 2026-12-08 "yes, and all other
 * clients"). A web player has no main process: the answer lives in this browser's storage, one per app, and is off
 * until the user turns it on in Settings. The object has the desktop window's shape (`RendererErrorReports`), so the
 * shared Settings hook (`useErrorReportsSetting`) drives it unchanged.
 *
 * No SDK imports: the page passes a `createReporting` that imports the browser adapter (`./browser`) dynamically, so a
 * page whose user never opted in does not fetch the SDK.
 */
import type { ErrorReporting } from "./controller";
import type { ErrorReportsDecision, ErrorReportsState } from "./desktop";
import type { RendererErrorReports } from "./desktopRenderer";
import { logReportLineOf, reportLogLine } from "./logReports";
import { resolveDsn, type ReportApp } from "./options";
import type { ReportTrail } from "./reportDetails";

/** Where a web player keeps this browser's answer (`localStorage`). */
export const errorReportsStorageKey = (app: ReportApp): string => `${app}.errorReports`;

type AnswerStorage = Pick<Storage, "getItem" | "setItem">;

export type WebErrorReportsDeps = {
  app: ReportApp;
  /** The build's reporting address (`VITE_BUGSINK_DSN_*`); none or an invalid one: the answer is kept, nothing sent. */
  dsn: string | undefined;
  /** The build a report is filed under (the website image's version, `dev` on a dev server). */
  release: string;
  storage: AnswerStorage;
  /** Builds the page's reporter. Called only once reporting is on. */
  createReporting: (release: string) => Promise<ErrorReporting>;
};

const readAnswer = (storage: AnswerStorage, key: string): ErrorReportsDecision => {
  try {
    const value = storage.getItem(key);
    return value === "on" || value === "off" ? value : "undecided";
  } catch (err) {
    // A private window can refuse storage: the answer then reads as unanswered, so nothing is sent.
    console.warn("[error-report] could not read this browser's answer", { err: String(err) });
    return "undecided";
  }
};

export const createWebErrorReports = (deps: WebErrorReportsDeps): RendererErrorReports => {
  const key = errorReportsStorageKey(deps.app);
  const available = resolveDsn(deps.dsn) !== null;
  // Answers held for this page when the browser refuses storage, so the switch still works until a reload.
  let unsaved: "on" | "off" | undefined;
  let reporting: ErrorReporting | undefined;
  // The first "on" awaits a dynamic import; answers are applied one at a time, in order (see desktopRenderer.ts).
  let queue: Promise<void> = Promise.resolve();

  const state = (): ErrorReportsState => ({ decision: unsaved ?? readAnswer(deps.storage, key), available, release: deps.release });

  const applyNow = async (current: ErrorReportsState) => {
    const enabled = current.decision === "on" && current.available;
    try {
      if (enabled) {
        reporting ??= await deps.createReporting(current.release);
        await reporting.setEnabled(true);
      } else {
        await reporting?.setEnabled(false);
      }
      console.info("[error-report] web reporting applied", { app: deps.app, decision: current.decision, available, reporting: enabled });
    } catch (err) {
      // Reporting is best effort: a page that cannot start it keeps working.
      console.error("[error-report] could not apply the answer in this page", { err: String(err) });
    }
  };

  const apply = (current: ErrorReportsState): Promise<ErrorReportsState> => {
    queue = queue.then(() => applyNow(current));
    return queue.then(() => current);
  };

  return {
    boot: () => apply(state()),
    hasBridge: () => true,
    get: async () => state(),
    set(decision) {
      try {
        deps.storage.setItem(key, decision);
        unsaved = undefined;
      } catch (err) {
        unsaved = decision;
        console.warn("[error-report] could not save this browser's answer", { err: String(err) });
      }
      return apply(state());
    },
  };
};

type ConsoleLike = { info: (...args: unknown[]) => void; warn: (...args: unknown[]) => void; error: (...args: unknown[]) => void };

const TAG = /^\[([A-Za-z][A-Za-z0-9_.:-]{0,47})\]\s*/;

const isFields = (value: unknown): value is object => typeof value === "object" && value !== null && !(value instanceof Error);

/**
 * `[scope] text` → scope and line; an Error logged alone gives its message; anything else is scope `app`. The line is
 * the text plus the code fields of the first fields object (`status=503`, `logReportLineOf`), never its other fields.
 */
const splitLine = (args: unknown[]): { scope: string; line: string; error: unknown } | undefined => {
  const [first, ...rest] = args;
  const error = args.find((arg) => arg instanceof Error);
  const text = typeof first === "string" ? first : first instanceof Error ? first.message : undefined;
  if (text === undefined) return undefined;
  const tag = TAG.exec(text);
  const words = tag ? text.slice(tag[0].length) : text;
  const fields = rest.find(isFields) ?? (error instanceof Error ? { errorName: error.name } : {});
  const line = logReportLineOf(words, fields);
  if (line === undefined) return undefined;
  return { scope: tag ? tag[1] : "app", line, error };
};

/**
 * The web players log with `console.*` and a leading `[scope]` tag. This tees each line into the report trail (the
 * last lines a report carries) and hands each warning and error line to `reportLogLine`, which sends it only while
 * reporting is on (REL-LOG-06). Only the first argument's text and the code fields after it are used: by the log rule
 * the text is fixed words, while the other fields may hold anything. Returns the function that puts the console back.
 */
export const teeConsoleToReports = (target: ConsoleLike, trail: ReportTrail): (() => void) => {
  const original = { info: target.info, warn: target.warn, error: target.error };
  const tee =
    (level: "info" | "warn" | "error") =>
    (...args: unknown[]) => {
      original[level].apply(target, args);
      const split = splitLine(args);
      if (!split) return;
      trail.record(level, split.scope, split.line);
      if (level !== "info") reportLogLine(level, split.scope, split.line, split.error);
    };
  target.info = tee("info");
  target.warn = tee("warn");
  target.error = tee("error");
  return () => Object.assign(target, original);
};

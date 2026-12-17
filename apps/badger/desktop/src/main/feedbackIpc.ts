import type { IpcMain } from "electron";
import { createDesktopFeedbackSender, type DesktopFeedbackBody } from "@space/error-report/desktop-feedback";
import type { ErrorLog } from "@space/error-report/error-log";
import type { LogFile } from "@space/error-report/log-file";
import type { ReportTrail } from "@space/error-report/report-details";
import { RECENT_FAILED_REQUEST_IDS_MAX, recentFailedRequestIds } from "@space/shared/apiFailure";
import { sendFeedback } from "./api";

export const FEEDBACK_SEND_CHANNEL = "sf-feedback-send";
/** UX-SUP-08: Settings > Help & feedback "Open log folder"; main answers `registerLogFolderIpc`'s result. */
export const LOG_FOLDER_OPEN_CHANNEL = "sf-log-folder-open";

/**
 * What Settings > Help & feedback asks main to send: the form's message, plus the request ids of the
 * window's own last failed API calls (Badger's window calls the API itself, so main's list alone would miss them).
 */
export type FeedbackIpcInput = { message: string; requestIds?: string[] };

/** UX-SUP-07: the window's ids then main's, each once (its latest place), at most the newest {@link RECENT_FAILED_REQUEST_IDS_MAX}. */
export const mergeRequestIds = (windowIds: readonly string[], mainIds: readonly string[]): string[] => {
  const out: string[] = [];
  for (const id of [...windowIds, ...mainIds]) {
    const known = out.indexOf(id);
    if (known !== -1) out.splice(known, 1);
    out.push(id);
  }
  return out.slice(-RECENT_FAILED_REQUEST_IDS_MAX);
};

/**
 * A line the window printed. Info, warning and error lines go into the log a feedback message carries (UX-SUP-05) and
 * into main's report trail (REL-LOG-06), which an opted-in error report carries. Both scrub the line as they record
 * it. They also go to the local log file as `window` lines, scrubbed the same way (UX-SUP-08). Debug lines are not kept.
 */
export const recordRendererConsole = (
  errorLog: ErrorLog,
  trail: ReportTrail,
  level: string,
  message: string,
  logFile?: Pick<LogFile, "write">,
): void => {
  const kept = level === "error" ? "error" : level === "warning" ? "warn" : level === "info" ? "info" : null;
  if (!kept) return;
  trail.record(kept, "renderer", message);
  errorLog.record(kept, "renderer", message);
  logFile?.write("window", kept, message);
};

/**
 * "Send feedback" for Badger desktop (UX-SUP-05): main holds the session the window signed in with and sends the
 * message to `POST /feedback` through the sender Parrot desktop uses too (`@space/error-report`, REL-FAM-03), with the
 * error log always (UX-SUP-02) and the request ids of the last failed calls (UX-SUP-07).
 */
export const registerFeedbackIpc = (
  ipc: Pick<IpcMain, "handle">,
  deps: {
    errorLog: ErrorLog;
    appVersion: string;
    /** "linux 6.8.0"; the API keeps 32 characters. */
    platform: string;
    /** `POST /feedback` with the session; main's API client (`./api` `sendFeedback`) by default. */
    send?: (token: string, body: DesktopFeedbackBody) => Promise<unknown>;
    log: (line: string) => void;
    /** Main's own failed calls; `recentFailedRequestIds` of `@space/shared/apiFailure` by default. */
    mainRequestIds?: () => string[];
  },
) => {
  let token: string | null = null;
  let windowRequestIds: string[] = [];
  const mainRequestIds = deps.mainRequestIds ?? recentFailedRequestIds;
  const send = createDesktopFeedbackSender({
    app: "badger-desktop",
    token: () => token,
    errorLog: deps.errorLog,
    appVersion: deps.appVersion,
    platform: deps.platform,
    requestIds: () => mergeRequestIds(windowRequestIds, mainRequestIds()),
    send: deps.send ?? sendFeedback,
    log: deps.log,
    fail: (line) => {
      deps.log(line);
      deps.errorLog.record("error", "main", line);
    },
  });
  ipc.handle(FEEDBACK_SEND_CHANNEL, (_event, input: unknown) => {
    const value = (input && typeof input === "object" ? input : {}) as Partial<FeedbackIpcInput>;
    windowRequestIds = Array.isArray(value.requestIds)
      ? value.requestIds.filter((id): id is string => typeof id === "string").slice(-RECENT_FAILED_REQUEST_IDS_MAX)
      : [];
    return send({ message: typeof value.message === "string" ? value.message : "" });
  });
  return {
    /** The session the window last pushed to main (`sf-auth-set-token`); null when signed out. */
    setToken: (next: string | null) => {
      token = next;
    },
  };
};

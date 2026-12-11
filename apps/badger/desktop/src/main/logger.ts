import { childLogger, createLogger } from "@space/logger";
import { createErrorLog } from "@space/error-report/error-log";
import { createReportTrail } from "@space/error-report/report-details";
import { teeLoggerToTrail } from "./reportContext";

export const logger = createLogger({
  service: "desktop-main",
  pretty: process.env.NODE_ENV !== "production",
});

/**
 * REL-LOG-06: main's last log lines (info and above, scrubbed as recorded), the window's too, for an opted-in error
 * report. Kept from the first line on; `index.ts` plugs it in with `setReportTrail`.
 */
export const mainReportTrail = createReportTrail();

/**
 * UX-SUP-02, UX-SUP-05: the log every feedback message carries, main's info, warning and error lines and the
 * window's, scrubbed as recorded. Kept from the first line on; `index.ts` hands it to `registerFeedbackIpc`.
 */
export const mainErrorLog = createErrorLog();

export const scopeLogger = (scope: string, options: { reported?: boolean } = {}) =>
  teeLoggerToTrail(childLogger(logger, { scope }), scope, mainReportTrail, { ...options, errorLog: mainErrorLog });

import { childLogger, createLogger } from "@space/logger";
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

export const scopeLogger = (scope: string, options: { reported?: boolean } = {}) =>
  teeLoggerToTrail(childLogger(logger, { scope }), scope, mainReportTrail, options);

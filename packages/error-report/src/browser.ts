import { setCaughtErrorSink } from "./caught";
import { createErrorReporting, type ErrorReporting } from "./controller";
import { createLogReportSink, setLogReportSink } from "./logReports";
import { createReporterOptions, keepIntegrations, resolveDsn, type ReportApp } from "./options";
import { prepareReport } from "./reportDetails";

/**
 * Browser-SDK default integrations the web players keep: the ones that catch errors. Breadcrumbs (clicks, page
 * addresses, console output), HTTP context (the page address) and browser sessions are left out.
 */
export const BROWSER_INTEGRATIONS: ReadonlySet<string> = new Set([
  "EventFilters",
  "FunctionToString",
  "BrowserApiErrors",
  "GlobalHandlers",
  "LinkedErrors",
  "Dedupe",
]);

/**
 * Reporting for a web player page (Badger, Parrot), off until `setEnabled(true)` (REL-LOG-06). The SDK is loaded
 * only then, so a page whose user never opted in does not even fetch its code. While on, it reports uncaught errors
 * and unhandled rejections, the crash guards' caught errors (`setCaughtErrorSink`) and every logged warning and error
 * line (`setLogReportSink`), each tagged with the app and platform `web`.
 */
export function createBrowserReporting(config: { dsn: string | undefined; release: string; app: ReportApp }): ErrorReporting {
  let close: (() => Promise<unknown>) | undefined;
  // `close()` first waits for unsent reports; `stop()` flips this synchronously so nothing captured meanwhile goes out.
  let active = false;
  return createErrorReporting({
    async start() {
      const dsn = resolveDsn(config.dsn);
      if (!dsn) {
        console.info("[error-report] no valid DSN in this build, reporting stays off");
        return;
      }
      // Loaded on opt-in only (REL-LOG-06): a static import would put the SDK in every page's bundle.
      const Sentry = await import("@sentry/browser");
      Sentry.init({
        ...createReporterOptions({ dsn, release: config.release, app: config.app, platform: "web" }),
        beforeSend: (event) => (active ? prepareReport(event) : null),
        integrations: keepIntegrations(BROWSER_INTEGRATIONS),
      });
      active = true;
      close = () => Sentry.close(2000);
      setCaughtErrorSink((error, tags) => {
        if (active) Sentry.captureException(error, { tags });
      });
      setLogReportSink(
        createLogReportSink({
          captureMessage: (message, context) => active && Sentry.captureMessage(message, context),
          captureException: (error, context) => active && Sentry.captureException(error, context),
        }),
      );
      console.info("[error-report] reporting started", { app: config.app, platform: "web" });
    },
    async stop() {
      active = false;
      setCaughtErrorSink(undefined);
      setLogReportSink(undefined);
      const closing = close;
      close = undefined;
      await closing?.();
      console.info("[error-report] reporting stopped", { app: config.app, platform: "web" });
    },
  });
}

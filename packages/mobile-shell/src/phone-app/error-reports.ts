// A phone app's opt-in error reports (REL-LOG-06): the answer is kept on this phone only (`<app>.errorReports`), never
// synced, and is off until the user turns it on. The app gives its DSN and its version.
import type { ReportApp } from "@space/error-report";
import { durableStorage } from "../durableStorage";
import { startErrorReporting, type ErrorReportsSetting } from "../errorReporting";
import { scopeLogger } from "../logger";

export const createPhoneErrorReports = (app: ReportApp) => {
  const key = `${app}.errorReports`;
  const log = scopeLogger("error-reports");
  let setting: ErrorReportsSetting = { errorReports: false, errorReportsDecided: false };
  const listeners = new Set<() => void>();
  const changeTo = (on: boolean): void => {
    setting = { errorReports: on, errorReportsDecided: true };
    for (const listener of listeners) listener();
  };

  /** The answer as last read or set; the default (never asked) means off. */
  const get = (): ErrorReportsSetting => setting;

  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };

  /** Reads the stored answer; anything unreadable or unrecognised stays "never asked" (off). */
  const load = async (): Promise<ErrorReportsSetting> => {
    const raw = await durableStorage.getItem(key);
    const stored: unknown = raw ? JSON.parse(raw) : null;
    if (stored && typeof stored === "object" && "errorReports" in stored && typeof stored.errorReports === "boolean") {
      changeTo(stored.errorReports);
    }
    return setting;
  };

  /** Stores the user's answer; reporting follows at once, without a restart. */
  const set = async (on: boolean): Promise<void> => {
    await durableStorage.setItem(key, JSON.stringify({ errorReports: on }));
    log.info("answer.stored", { on });
    changeTo(on);
  };

  /** Called from the app's `index.js` before React mounts. */
  const start = (build: { dsn: string; packageVersion: string }): void =>
    startErrorReporting({ app, ...build, setting: { load, get, subscribe } });

  return { get, subscribe, load, set, start };
};

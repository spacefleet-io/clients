/**
 * Opt-in error reports (REL-LOG-06) for the phone apps (Badger, Parrot: REL-FAM-03, one app basis). Off until the user
 * says yes (setup step or Settings): while the answer is off, or unknown because storage could not be read, the
 * reporting SDK is never initialised and nothing is sent. Turning it on starts reporting at once, turning it off stops
 * it, both without a restart. Each app keeps the answer in its own local settings (AsyncStorage); it is never part of
 * anything the account syncs.
 */
import { AppState, Platform } from "react-native";
import { createReactNativeReporting } from "@space/error-report/react-native";
import { setReportDetail, sizeBucket } from "@space/error-report/report-details";
import { nativeAppInfo } from "@space/mobile-media-proxy/app-info";
import { downloadsNativeAvailable, nativeGetStatus } from "@space/mobile-media-proxy/downloads";
import type { ErrorReporting, ReportApp } from "@space/error-report";
import { scopeLogger } from "./logger";
import { errorReportsOffered, setErrorReportsOffered } from "./errorReportsOffered";
import { phoneModel, phoneOsVersion } from "./feedback-device";
import { getCurrentLanguage } from "./i18n";
import { deviceUpdateSource, type UpdateSourceKind } from "./updateSource";

const log = scopeLogger("error-reports");

/** The stored answer. `errorReportsDecided` is false until the user was asked. */
export type ErrorReportsSetting = { errorReports: boolean; errorReportsDecided: boolean };

/** Whether the user's stored choice means "send". An unanswered question is "no". */
export const wantsErrorReports = (settings: ErrorReportsSetting): boolean => settings.errorReportsDecided && settings.errorReports;

export type ErrorReportsSettingSource = {
  load: () => Promise<unknown>;
  get: () => ErrorReportsSetting;
  subscribe: (listener: () => void) => () => void;
};

/**
 * Keeps `reporting` in step with the saved choice: applies it once the settings are read, then on every change.
 * A settings read that fails leaves the defaults (off). Returns a function that stops following the settings.
 */
export const followErrorReportSetting = (reporting: ErrorReporting, source: ErrorReportsSettingSource): (() => void) => {
  const apply = () => {
    const want = wantsErrorReports(source.get());
    reporting.setEnabled(want).catch((error: unknown) => {
      log.warn("apply.failed", { want, message: error instanceof Error ? error.message : String(error) });
    });
  };
  const unsubscribe = source.subscribe(apply);
  source
    .load()
    .catch((error: unknown) => {
      log.warn("load.failed", { message: error instanceof Error ? error.message : String(error) });
    })
    .then(apply);
  return unsubscribe;
};

let started = false;

/**
 * The device facts every opted-in report carries (REL-LOG-06): the OS version, the kind of phone or TV (Android only;
 * iOS gives none), the app language and where the install came from (`play`, `fdroid`, `apk`, `appstore`…). Never
 * anything about the user; the scrubber drops a value that is not a short fixed word or version. The install source is
 * read from the native module once, at the first report; the language at each report.
 */
export const setPhoneReportDetails = (app: ReportApp): void => {
  setReportDetail("os_version", phoneOsVersion());
  setReportDetail("model", phoneModel()?.slice(0, 48).trim());
  setReportDetail("language", getCurrentLanguage);
  // Dodo is released nowhere yet (DODO-LAUNCH-01): its reports name no install source.
  if (app === "dodo") return;
  let install: UpdateSourceKind | undefined;
  setReportDetail("install", () => {
    install ??= deviceUpdateSource(app, "en").kind;
    return install === "unknown" ? undefined : install;
  });
};

/**
 * The free space on the phone, as a coarse bucket (`under 16 GB`), for opted-in reports (REL-LOG-06). Read from the
 * downloads engine's status (the disk that holds offline copies) now and each time the app comes back to the front;
 * a report never waits for it: it carries the last known bucket, none until the first read lands or after one fails.
 * Returns a function that stops refreshing.
 */
export const followPhoneDiskFree = (): (() => void) => {
  let diskFree: string | undefined;
  const refresh = () => {
    if (!downloadsNativeAvailable()) return;
    nativeGetStatus().then(
      (status) => {
        diskFree = sizeBucket(status.freeBytes);
      },
      () => {
        diskFree = undefined;
      },
    );
  };
  setReportDetail("disk_free", () => diskFree);
  refresh();
  const subscription = AppState.addEventListener("change", (state) => {
    if (state === "active") refresh();
  });
  return () => subscription.remove();
};

/**
 * Called from the app's `index.js` before React mounts. The first apply is the user's saved answer; the SDK is only
 * touched when that answer is "send" and this build has a DSN (`dsn` comes from the app's generated build config,
 * empty string when the build has none, as `ReporterConfig` expects). A build with no DSN neither asks the question nor
 * shows the switch (`errorReportsOffered`, issue #2570). Every report names the app and whether it ran on a phone or a TV.
 * Its release is the store version the release workflow stamped into the native build (`nativeAppInfo`, REL-CD-29):
 * `package.json`'s version stays 0.0.1 and only stands in when the native module cannot say (issue #6362).
 */
export const startErrorReporting = (options: {
  app: ReportApp;
  dsn: string;
  packageVersion: string;
  setting: ErrorReportsSettingSource;
}): void => {
  if (started) return;
  started = true;
  setErrorReportsOffered(options.dsn);
  setPhoneReportDetails(options.app);
  followPhoneDiskFree();
  const release = nativeAppInfo().version ?? options.packageVersion;
  log.info("start", { offered: errorReportsOffered(), release });
  const platform = Platform.isTV === true ? "tv" : "phone";
  followErrorReportSetting(
    createReactNativeReporting({ dsn: options.dsn, release, app: options.app, platform }),
    options.setting,
  );
};

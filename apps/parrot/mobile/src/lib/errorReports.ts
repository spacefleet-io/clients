/**
 * Parrot's opt-in error reports (REL-LOG-06), the shared phone ones (`@space/mobile-shell/phone-app/error-reports`,
 * REL-FAM-03): Parrot supplies its DSN and its version; the answer stays on this phone (`parrot.errorReports`).
 */
import { createPhoneErrorReports } from "@space/mobile-shell/phone-app/error-reports";
import packageJson from "../../package.json";

const reports = createPhoneErrorReports("parrot");

export const getErrorReportsSetting = reports.get;
export const subscribeErrorReportsSetting = reports.subscribe;
export const loadErrorReportsSetting = reports.load;
export const setErrorReports = reports.set;

/** Metro treats a `require` inside `try` as an optional dependency, so a build without the generated file still bundles. */
const readBuildDsn = (): string => {
  try {
    const generated: { PARROT_MOBILE_DSN?: string } = require("../generated/errorReportConfig");
    return generated.PARROT_MOBILE_DSN ?? "";
  } catch {
    return "";
  }
};

/** Called from `index.js` before React mounts. */
export const startParrotErrorReporting = (dsn: string = readBuildDsn()): void =>
  reports.start({ dsn, packageVersion: packageJson.version });

/** ACCT-SCALE-01 on the phone and the TV: tells the server whether the library holds videos above 1080p, while the automatic plan is on. */
import { createAbove1080pReports, type Above1080pReports } from "@space/shared/above1080pReport";
import { getBillingStatus, reportAbove1080p } from "@space/shared/api";
import { scopeLogger } from "@space/mobile-shell/logger";
import type { LibraryDb } from "./libraryDb";

const log = scopeLogger("above-1080p-report");

export const startAbove1080pReports = (db: Pick<LibraryDb, "storesAbove1080p">, token: string): Above1080pReports => {
  const reports = createAbove1080pReports({
    token: () => token,
    readStored: () => db.storesAbove1080p(),
    readStatus: getBillingStatus,
    report: reportAbove1080p,
    onDone: (result) => log.info("reported", result),
    onSkipped: (reason) => log.info("report waits", { reason }),
    onError: (reason) => log.warn("report failed", { reason }),
  });
  reports.changed();
  return reports;
};

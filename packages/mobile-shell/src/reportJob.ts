/**
 * The work running in the background, for opted-in error reports (REL-LOG-06): a fixed word such as `download`, read
 * when a report is made, never a title or an id. Each app wires its own store with one call (Badger's download queue,
 * Parrot's kept songs).
 */
import { setReportDetail } from "@space/error-report/report-details";
import type { DownloadsState } from "@space/mobile-media-proxy/downloads";

export type ReportJob = "download";

/** Reports name `read()` as the `job` detail; undefined leaves it out. */
export const followReportJob = (read: () => ReportJob | undefined): void => setReportDetail("job", read);

/** The native engine works on a download now: one is transferring or waiting for its turn (not for the network). */
export const downloadsRunning = (state: Pick<DownloadsState, "items">): boolean =>
  state.items.some((item) => item.status === "downloading" || item.status === "queued");

import type { ParrotExportJob, ParrotImportStatus } from "../shared/ipc";

const IMPORT_BUSY: Record<ParrotImportStatus["phase"], boolean> = {
  idle: false,
  scanning: true,
  review: true,
  uploading: true,
  publishing: true,
  done: false,
  failed: false,
  cancelled: false,
};

/** REL-LOG-06: what runs in the background right now, for an opted-in report, as fixed words ("import uploading + export"); nothing when idle. */
export const backgroundJob = (state: { importPhase: ParrotImportStatus["phase"]; exports: readonly Pick<ParrotExportJob, "phase">[] }): string | undefined => {
  const jobs: string[] = [];
  if (IMPORT_BUSY[state.importPhase]) jobs.push(`import ${state.importPhase}`);
  if (state.exports.some((job) => job.phase === "running")) jobs.push("export");
  return jobs.length > 0 ? jobs.join(" + ") : undefined;
};

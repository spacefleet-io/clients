import type { TFunction } from "i18next";
import type { IngestJobRecordZ } from "@space/runtime-contracts/runtime/jobs";

/**
 * Every stage a running job reports, by its code. The runtime does not know the user's language: the label it sends
 * along is English, for the logs. "queued" and "waiting" are left out: the runtime flips a job to running before its
 * first step reports, and the badge then shows its status word (#2499).
 */
const STAGE_KEYS: Record<string, string> = {
  extracting: "lab.stage.extracting",
  uploading: "lab.stage.uploading",
  transcoding: "lab.stage.transcoding",
  committing: "lab.stage.committing",
  identifying: "lab.stage.identifying",
  probing: "lab.stage.probing",
  downloading: "lab.stage.downloading",
  finalizing: "lab.stage.finalizing",
  held_saturated: "lab.stage.onHold",
  slowed_high_traffic: "lab.stage.slowed",
};

/** What the job is doing, in the app's language; undefined for a stage with no text, so the badge shows its status. */
export const jobStageLabel = (rec: Pick<IngestJobRecordZ, "stageCode" | "variant">, t: TFunction): string | undefined => {
  const key = STAGE_KEYS[rec.stageCode];
  return key ? t(key, { variant: rec.variant ?? "" })?.trim() : undefined;
};

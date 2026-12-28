/**
 * How many bytes a Badger import adds, and how many this computer still has to upload
 * (spec INGS-QUOTA-01, INGS-QUOTA-02). The verdict itself (does it fit, which plan to offer)
 * is the shared `@space/shared/importQuota`. Pure: nothing here talks to the server.
 */
import type { IngestJobRecord } from "@/lib/runtimeIngestJobs";
import { estimateFromFile, estimateFromSourceFormat } from "../../../shared/labQueueShared";

const MIB = 1024 * 1024;

export type ImportQuotaSource = {
  /** File size in bytes, as the scan reported it. */
  sizeBytes: number | null;
  /** "1080p", "2160p" … ; null when unknown. */
  quality: string | null;
  durationSeconds: number | null;
};

export type ImportQuotaItemInput = {
  /** Originals this item uploads (several when one movie comes in several versions). */
  sources: ImportQuotaSource[];
  /**
   * The copies this computer makes of every original it uploads: the 360p backup copy when
   * this computer makes it (INGS-FALLBK-01) and the Settings ladder (STOR-QUOTA-04).
   */
  outputs: ReadonlyArray<{ quality: string; codec: string }>;
  mediaType: "movie" | "tv";
};

/**
 * Estimated size of one copy made from `source`. Same chain as AddQualityModal and
 * `estimateLabJobOutputTotal`: the pixel-ratio estimate when the source's quality and
 * duration are known, the file-size ratio otherwise.
 */
export const estimateCopyMb = (
  source: Pick<ImportQuotaSource, "quality" | "durationSeconds"> & { sizeMb: number | null },
  copy: { quality: string; codec: string },
  mediaType: "movie" | "tv",
): number =>
  estimateFromSourceFormat({
    sourceSizeMb: source.sizeMb,
    sourceQuality: source.quality,
    targetQuality: copy.quality,
    targetCodec: copy.codec,
    durationSeconds: source.durationSeconds,
    mediaType,
  }) ?? estimateFromFile(source.sizeMb ?? undefined, copy.quality, copy.codec, mediaType);

/**
 * Bytes one item (one movie or one episode) adds: each original plus the copies made from
 * it. Mirrors the submit: every original goes to the runtime with the whole ladder
 * (fileIngestionV2Translate), and the runtime makes every copy in it, even one at or above
 * the original's quality (a 240p original still gets its 360p copy). The pixel-ratio
 * estimate has no answer for those, so they take the file-size ratio.
 */
export const estimateImportItemBytes = ({ sources, outputs, mediaType }: ImportQuotaItemInput): number =>
  Math.round(
    sources.reduce((sum, source) => {
      const sizeMb = source.sizeBytes ? source.sizeBytes / MIB : null;
      const copies = outputs.reduce(
        (copySum, copy) => copySum + estimateCopyMb({ ...source, sizeMb }, copy, mediaType) * MIB,
        0,
      );
      return sum + Math.max(0, source.sizeBytes ?? 0) + copies;
    }, 0),
  );

const UNFINISHED_STATUSES: ReadonlySet<IngestJobRecord["status"]> = new Set(["queued", "running", "interrupted"]);

const readPayloadNumber = (payload: Record<string, unknown>, key: string): number | null => {
  const value = payload[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
};

/**
 * A source's `payload.sizeMb` is rounded to whole megabytes, so 0 is a known file under half
 * a megabyte, not an unknown size: it must not fall through to the per-quality default
 * (hundreds of MB) that `estimateFromFile` uses when the size is missing.
 */
const readPayloadSizeMb = (payload: Record<string, unknown>): number | null => {
  const sizeMb = readPayloadNumber(payload, "sizeMb");
  return sizeMb === null || sizeMb < 0 ? null : Math.max(sizeMb, 0.5);
};

/**
 * Bytes earlier imports on this computer still have to upload. The server only reserves
 * space for the piece being uploaded right now (5-minute leases), so queued work is
 * invisible to `GET /account/storage` and is counted here instead.
 *
 * Approximation: a source job counts its whole file (`payload.sizeMb`) while queued, and
 * the share its progress has not reached yet while running (byte progress when the job
 * reports it); a format job counts the estimated size of its copy, made from its parent
 * source. The piece under an active lease is then counted twice (here and in
 * `reservedBytes`), which errs on the side of stopping an import that might not fit.
 */
export const estimatePendingLocalBytes = (jobs: Iterable<IngestJobRecord>): number => {
  const byId = new Map<string, IngestJobRecord>();
  for (const job of jobs) byId.set(job.jobId, job);
  let total = 0;
  for (const job of byId.values()) {
    if (!UNFINISHED_STATUSES.has(job.status)) continue;
    const payload = (job.payload ?? {}) as Record<string, unknown>;
    if (job.kind === "source") {
      const sizeMb = readPayloadSizeMb(payload);
      if (sizeMb === null) continue;
      const progress = job.progress;
      const done =
        job.status === "running" && progress?.mode === "fraction" && progress.total && progress.completed !== null
          ? Math.min(1, Math.max(0, progress.completed / progress.total))
          : 0;
      total += sizeMb * MIB * (1 - done);
      continue;
    }
    if (job.kind === "format" && job.variant) {
      const parentId = typeof payload.parentSourceJobId === "string" ? payload.parentSourceJobId : job.parentJobIds?.[0];
      const parent = parentId ? byId.get(parentId) : undefined;
      const parentPayload = (parent?.payload ?? {}) as Record<string, unknown>;
      const sizeMb = readPayloadSizeMb(parentPayload);
      const sourceQuality = typeof parentPayload.sourceQuality === "string" ? parentPayload.sourceQuality : null;
      const mediaType = typeof (parentPayload.hints as { season?: unknown } | undefined)?.season === "number" ? "tv" : "movie";
      total +=
        estimateCopyMb({ sizeMb, quality: sourceQuality, durationSeconds: null }, { quality: job.variant, codec: "h264" }, mediaType) *
        MIB;
    }
  }
  return Math.round(total);
};

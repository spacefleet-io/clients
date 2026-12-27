/**
 * @bugfix @regression-proof #8160
 *
 * The Jobs panel, the title page and the library posters show what a running job is doing in the app's language. The
 * runtime names a job's stage in English only, so the app words it from the stage's code.
 */
import { createInstance, type TFunction } from "i18next";
import { describe, expect, it } from "vitest";
import type { IngestJobRecordZ } from "@space/runtime-contracts/runtime/jobs";
import { buildActiveLabJobPresentation } from "../src/renderer/src/components/labJobPresentation";
import de from "../src/renderer/src/i18n/de.json";
import en from "../src/renderer/src/i18n/en.json";
import es from "../src/renderer/src/i18n/es.json";
import fr from "../src/renderer/src/i18n/fr.json";
import nl from "../src/renderer/src/i18n/nl.json";
import { buildIngestJobGroups, ingestJobsToLabJobs } from "../src/renderer/src/lib/runtimeIngestJobs";

const SUITE = "job-stage-language";
const bundles = { de, en, es, fr, nl };

const translator = async (lng: keyof typeof bundles): Promise<TFunction> => {
  const i18n = createInstance();
  await i18n.init({ lng, resources: { [lng]: { translation: bundles[lng] } }, interpolation: { escapeValue: false } });
  return i18n.t;
};

const running = (over: Partial<IngestJobRecordZ>) =>
  ({
    jobId: "job-1",
    app: "badger",
    kind: "source",
    lane: "source",
    status: "running",
    stageCode: "uploading",
    stageLabel: "Uploading",
    payload: { filename: "movie.mkv" },
    outputs: {},
    createdAt: "2026-12-26T00:00:00Z",
    updatedAt: "2026-12-26T00:00:00Z",
    groupId: "media-1",
    mediaId: "media-1",
    variant: null,
    parentJobIds: [],
    progressPct: 40,
    ...over,
  }) as IngestJobRecordZ;

const conversion = running({ kind: "format", variant: "360p", stageCode: "transcoding", stageLabel: "Transcoding 360p" });

describe("a job's stage in the app's language", () => {
  it("words each stage from its code, not from the runtime's English label", async () => {
    const t = await translator("fr");
    const stages = [
      running({}),
      running({ stageCode: "extracting", stageLabel: "Extracting" }),
      running({ stageCode: "committing", stageLabel: "Committing" }),
      conversion,
    ];
    const labels = ingestJobsToLabJobs(stages, undefined, t).map((job) => job.stageLabel);
    console.info(`[${SUITE}:fr] ${JSON.stringify(labels)}`);
    expect(labels).toEqual(["Transfert", "Extraction", "Enregistrement", "Conversion 360p"]);
    expect(buildIngestJobGroups([conversion], undefined, t)[0]?.stageLabel).toBe("Conversion 360p");
  });

  it("has every stage the runtime reports in all five languages", async () => {
    const codes = [
      "extracting", "uploading", "transcoding", "committing", "identifying", "probing", "downloading", "finalizing",
      "held_saturated", "slowed_high_traffic",
    ];
    for (const lng of Object.keys(bundles) as (keyof typeof bundles)[]) {
      const t = await translator(lng);
      const labels = ingestJobsToLabJobs(codes.map((stageCode) => running({ stageCode, variant: "360p" })), undefined, t).map((job) => job.stageLabel);
      console.info(`[${SUITE}:${lng}] ${JSON.stringify(labels)}`);
      expect(labels.every((label) => label && !label.includes("lab.stage"))).toBe(true);
      expect(new Set(labels).size).toBe(codes.length);
    }
  });

  it("shows no English for a stage it does not know: the badge falls back to its status word", async () => {
    const [job] = ingestJobsToLabJobs([running({ stageCode: "polishing", stageLabel: "Polishing" })], undefined, await translator("fr"));
    expect(job).toMatchObject({ status: "uploading", stageLabel: undefined });
  });

  it("names the conversion once in the job's title", async () => {
    const t = await translator("fr");
    const [converting, uploading] = ingestJobsToLabJobs(
      [conversion, { ...conversion, jobId: "job-2", stageCode: "uploading", stageLabel: "Uploading" }],
      undefined,
      t,
    );
    expect(buildActiveLabJobPresentation(converting!, false, t).outputLabel).toBe("Conversion · 360p");
    expect(buildActiveLabJobPresentation(uploading!, false, t).outputLabel).toBe("Conversion · 360p · Transfert");
  });
});

/** @req INGS-FALLBK-03 @req INGS-QUAL-06[runtime] */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createEngineV2, type EngineV2 } from "@space/runtime-jobs-engine/engineV2";
import { registerBadgerStepHandlers } from "../src/modules/badger/steps";
import { createBadgerIngestSubmitHandler } from "../src/modules/badger/ingestSubmit";

type Probe = { streams: Record<string, unknown>[]; format: Record<string, unknown> };

const h264 = (width: number, height: number, kbps: number): Probe => ({
  streams: [
    { codec_type: "video", codec_name: "h264", profile: "High", pix_fmt: "yuv420p", width, height, bit_rate: String(kbps * 1000) },
    { codec_type: "audio", codec_name: "aac", bit_rate: "128000" },
  ],
  format: {},
});

describe("ingest submit: no 360p copy when it adds nothing (INGS-FALLBK-03)", () => {
  let engine: EngineV2;
  const probed: string[] = [];

  beforeEach(async () => {
    probed.length = 0;
    engine = createEngineV2({ dbPath: ":memory:", progressThrottleMs: 0 });
    await engine.start();
    registerBadgerStepHandlers(engine);
  });

  afterEach(async () => {
    await engine.stop();
  });

  const submit = async (
    probe: Probe | Error,
    source: {
      desiredFormats: ("1080p" | "720p" | "360p")[];
      reencodeSource?: boolean;
      cap1080p?: boolean;
      sourceQuality?: string;
    },
  ) => {
    const handler = createBadgerIngestSubmitHandler({
      engine,
      probeSource: async (filename) => {
        probed.push(filename);
        if (probe instanceof Error) throw probe;
        return probe;
      },
    });
    const result = await handler({
      userId: "u1",
      sources: [{ filename: "clip.mp4", sizeMb: 50, hints: { mediaId: "m1" }, ...source }],
    });
    const jobs = (await engine.list()).jobs.filter((j) => j.groupId === "m1");
    console.info("[fallback-skip.test] submitted", {
      probed: [...probed],
      formatJobIds: result.submitted[0]?.formatJobIds,
      jobs: jobs.map((j) => `${j.kind}:${j.variant ?? "-"}`),
    });
    return {
      result,
      formats: jobs.filter((j) => j.kind === "format").map((j) => j.variant),
      sourcePayload: jobs.find((j) => j.kind === "source")?.payload,
    };
  };

  it("drops the 360p job for a light H.264 480p original, keeping the source job", async () => {
    const { result, formats } = await submit(h264(854, 480, 600), { desiredFormats: ["360p"] });
    expect(formats).toEqual([]);
    expect(result.submitted[0].formatJobIds).toEqual([]);
    expect(result.submitted[0].sourceJobId).toEqual(expect.any(String));
  });

  it("keeps the other requested qualities when it drops the 360p", async () => {
    const { formats } = await submit(h264(1280, 720, 700), { desiredFormats: ["720p", "360p"] });
    expect(formats).toEqual(["720p"]);
  });

  it("keeps the 360p job for a heavy H.264 720p original", async () => {
    const { formats } = await submit(h264(1280, 720, 2500), { desiredFormats: ["360p"] });
    expect(formats).toEqual(["360p"]);
  });

  it("keeps the 360p job for a 1080p original", async () => {
    const { formats } = await submit(h264(1920, 1080, 600), { desiredFormats: ["360p"] });
    expect(formats).toEqual(["360p"]);
  });

  it("keeps the 360p job when the file cannot be probed", async () => {
    const { formats } = await submit(new Error("ffprobe exited with code 1"), { desiredFormats: ["360p"] });
    expect(formats).toEqual(["360p"]);
  });

  it("keeps the 360p job when the original is re-encoded to fix its timestamps (INGS-SOURCE-04)", async () => {
    const { formats } = await submit(h264(854, 480, 600), { desiredFormats: ["360p"], reencodeSource: true });
    expect(formats).toEqual(["360p"]);
    expect(probed).toEqual([]);
  });

  it("stores one 1080p version and the 360p copy when the plan takes nothing above 1080p (INGS-QUAL-06)", async () => {
    const { formats, sourcePayload } = await submit(h264(3840, 2160, 600), {
      desiredFormats: ["1080p", "360p"],
      sourceQuality: "2160p",
      cap1080p: true,
    });
    expect(formats).toEqual(["360p"]);
    expect(probed).toEqual([]);
    expect(sourcePayload).toMatchObject({ cap1080p: true, sourceQuality: "1080p" });
  });

  it("does not probe at all when no 360p copy is asked for", async () => {
    const { formats } = await submit(h264(854, 480, 600), { desiredFormats: ["720p"] });
    expect(formats).toEqual(["720p"]);
    expect(probed).toEqual([]);
  });
});

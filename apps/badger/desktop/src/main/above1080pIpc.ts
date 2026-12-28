/**
 * INGS-QUAL-06: size and time of the 1080p version of a video, measured on this computer. It encodes short pieces of the
 * file, so it runs here with the app's ffmpeg, never in the window's own process.
 */
// First: it configures the ffmpeg the encoder detection uses.
import "./mediaIngest";
import { ipcMain } from "electron";
import { getEffectiveCpuCount } from "@space/ffmpeg/hostCpu";
import { estimate1080pVersion } from "@space/ingest-core/above1080pEstimate";
import { maxLaneCapsForHost } from "@space/shared/laneCaps";
import { scopeLogger } from "./logger";

const logger = scopeLogger("above-1080p");

const binaryPath = (value: string | undefined): string | undefined => {
  const path = value?.trim();
  return path && path !== "undefined" && path !== "null" ? path : undefined;
};

export const registerAbove1080pIpc = (): void => {
  ipcMain.handle("sf-above-1080p-estimate", async (_event, path: unknown, version: unknown, laneCap: unknown) => {
    if (typeof path !== "string" || path === "") throw new Error(`invalid video path: ${String(path)}`);
    if (version !== "instead" && version !== "beside") throw new Error(`invalid 1080p version: ${String(version)}`);
    if (typeof laneCap !== "number" || !(laneCap >= 1)) throw new Error(`invalid lane cap: ${String(laneCap)}`);
    // Stored instead of the original it is made by the source job; beside it, by a format job.
    const hostCaps = maxLaneCapsForHost(getEffectiveCpuCount().count);
    const concurrency = Math.min(Math.floor(laneCap), version === "beside" ? hostCaps.format : hostCaps.source);
    const startedAt = Date.now();
    try {
      const estimate = await estimate1080pVersion(path, {
        concurrency,
        pictureOnly: version === "beside",
        ffmpegPath: binaryPath(process.env.SF_FFMPEG_PATH),
        ffprobePath: binaryPath(process.env.SF_FFPROBE_PATH),
      });
      logger.info({ path, version, concurrency, elapsedMs: Date.now() - startedAt, ...estimate }, "above-1080p.estimated");
      return estimate;
    } catch (err) {
      logger.warn({ path, version, concurrency, elapsedMs: Date.now() - startedAt, err: String(err) }, "above-1080p.estimate-failed");
      throw err;
    }
  });
};

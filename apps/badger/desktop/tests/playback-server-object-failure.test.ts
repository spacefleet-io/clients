// PLAY-END-01 (Chris, 2026-12-09: "warnings should be logged and sent too"): a playback piece the server could not
// give mpv is the cause of an early end, so it is a warning in the main log (and, with error reports on, a Bugsink
// report through the logger's sink), with the status mpv got and a coded reason only: never the object key.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { logReportLineOf } from "@space/error-report/log-reports";
import { StorageTunnelError, STORAGE_PLAYBACK_STOPPED_CODE } from "@space/shared/storageTunnel";

const hoisted = vi.hoisted(() => ({
  download: vi.fn(),
  warnings: [] as Array<{ fields: unknown; message: string }>,
}));

vi.mock("../src/main/api", () => ({
  downloadStorageObjectViaTunnelToSink: (...args: unknown[]) => hoisted.download(...args),
}));
vi.mock("../src/main/logger", () => ({
  scopeLogger: () => ({
    info: vi.fn(),
    debug: vi.fn(),
    error: vi.fn(),
    warn: (fields: unknown, message: string) => hoisted.warnings.push({ fields, message }),
  }),
}));

import { PlaybackServer } from "../src/main/playbackServer";
import { setActivePlaybackProfileId } from "../src/main/activePlaybackProfile";
import { encryptMediaObject, setMediaMasterKey } from "../src/main/mediaCrypto";

const TAG = "[playback-server-object-failure]";
const KEY = "users/u-secret/objects/episode-title-seg-1";
const RETRY_ENV = "SF_PLAYBACK_OBJECT_FETCH_RETRY_ATTEMPTS";

describe("playback server: a piece mpv could not get is a warning (PLAY-END-01)", () => {
  let server: PlaybackServer;
  let savedRetry: string | undefined;

  beforeEach(async () => {
    setActivePlaybackProfileId("00000000-0000-4000-8000-000000000001");
    hoisted.download.mockReset();
    hoisted.warnings.length = 0;
    savedRetry = process.env[RETRY_ENV];
    process.env[RETRY_ENV] = "1";
    server = new PlaybackServer({});
    await server.start();
    server.setToken("test-token");
  });

  afterEach(async () => {
    await server.stop();
    if (savedRetry === undefined) delete process.env[RETRY_ENV];
    else process.env[RETRY_ENV] = savedRetry;
  });

  const getObject = async (key: string) => {
    const res = await fetch(`${server.getBaseUrl()}/playback/object/${encodeURIComponent(key)}`);
    await res.arrayBuffer();
    return res.status;
  };

  it("a network failure and an upstream error each log one warning with the status mpv got and a coded reason", async () => {
    hoisted.download.mockRejectedValueOnce(new TypeError("fetch failed"));
    const networkStatus = await getObject(KEY);
    hoisted.download.mockRejectedValueOnce(new StorageTunnelError(404, { error: "object_not_found" }));
    const upstreamStatus = await getObject(KEY);
    console.info(`${TAG} statuses=${networkStatus},${upstreamStatus} warnings=${JSON.stringify(hoisted.warnings)}`);
    expect([networkStatus, upstreamStatus]).toEqual([500, 500]);
    expect(hoisted.warnings).toEqual([
      { fields: { route: "object", status: 500, code: "network" }, message: "playback object failed" },
      { fields: { route: "object", status: 500, code: "upstream_status", upstreamStatus: 404 }, message: "playback object failed" },
    ]);
    expect(JSON.stringify(hoisted.warnings)).not.toContain("secret");
  });

  it("a direct stream cut mid-transfer logs one warning", async () => {
    const stream = server.createStream({
      initKey: "init-key",
      initSize: 4,
      chunks: [{ key: KEY, sizeBytes: 4 }],
      contentType: "video/mp4",
    });
    hoisted.download.mockImplementation(async (_token: string, key: string, sink: (chunk: Uint8Array) => Promise<void>) => {
      if (key === "init-key") return sink(new Uint8Array([1, 2, 3, 4]));
      throw new TypeError("fetch failed");
    });
    const body = await fetch(stream.url).then((res) => res.arrayBuffer()).then(() => "complete", () => "cut");
    console.info(`${TAG} stream body=${body} warnings=${JSON.stringify(hoisted.warnings)}`);
    expect(body).toBe("cut");
    expect(hoisted.warnings).toEqual([
      { fields: { route: "stream", status: 200, cut: true, code: "network" }, message: "playback object failed" },
    ]);
  });

  /** @bugfix @regression-proof BADGER-DESKTOP-65: the report said `status=206` and nothing about why. */
  it("a piece that fails its verification says so in the report", async () => {
    setMediaMasterKey(randomBytes(32));
    const sealed = encryptMediaObject(randomBytes(3 * 1024 * 1024));
    sealed[sealed.length - 1] ^= 1;
    hoisted.download.mockImplementation(async (_token: string, _key: string, sink: (chunk: Uint8Array) => Promise<void>) => {
      await sink(new Uint8Array(sealed.subarray(0, 1024 * 1024)));
      await sink(new Uint8Array(sealed.subarray(1024 * 1024)));
    });
    const body = await fetch(`${server.getBaseUrl()}/playback/object/${encodeURIComponent(KEY)}`, { headers: { range: "bytes=100-1099" } })
      .then((res) => res.arrayBuffer())
      .then(() => "complete", () => "cut");
    console.info(`${TAG} verification body=${body} warnings=${JSON.stringify(hoisted.warnings)}`);
    expect(body).toBe("cut");
    expect(hoisted.warnings.map(({ fields, message }) => logReportLineOf(message, fields as object))).toEqual([
      "playback object failed code=decrypt_failed status=206",
    ]);
  });

  it("a refusal the app shows the viewer (stopped, unpaid, free refused) is not a warning", async () => {
    hoisted.download.mockRejectedValueOnce(new StorageTunnelError(503, { error: STORAGE_PLAYBACK_STOPPED_CODE }));
    const status = await getObject(KEY);
    console.info(`${TAG} refusal status=${status} warnings=${hoisted.warnings.length}`);
    expect(status).toBe(503);
    expect(hoisted.warnings).toEqual([]);
  });
});

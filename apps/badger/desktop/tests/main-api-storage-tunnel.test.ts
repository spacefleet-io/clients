import { describe, expect, it, vi } from "vitest";

const createUserStorageTunnelClientMock = vi.fn((_options: unknown) => ({
  createSession: vi.fn(),
  sendFrame: vi.fn(),
  startSession: vi.fn(),
  endSession: vi.fn(),
  uploadObject: vi.fn(),
  downloadObject: vi.fn(),
  downloadObjectToSink: vi.fn(),
}));

vi.mock("@space/shared/storageTunnel", () => ({
  createUserStorageTunnelClient: createUserStorageTunnelClientMock,
}));

vi.mock("../src/main/apiHost", () => ({
  getApiBaseUrl: () => "http://localhost:3000",
}));

const logger = vi.hoisted(() => ({ warn: vi.fn(), info: vi.fn(), debug: vi.fn() }));
vi.mock("../src/main/logger", () => ({ scopeLogger: () => logger }));

// On failure, dump the recorded mock invocations so the actual config passed
// to createUserStorageTunnelClient is visible without a local repro.
const dumpTunnelSnapshot = (label: string) => {
  try {
    console.error(`=== [main-api-storage-tunnel:${label}] snapshot ===`);
    console.error(`createUserStorageTunnelClient call count=${createUserStorageTunnelClientMock.mock.calls.length}`);
    console.error(
      `recorded calls:\n${JSON.stringify(createUserStorageTunnelClientMock.mock.calls, null, 2)}`
    );
  } catch (err) {
    console.error(`(snapshot failed: ${err instanceof Error ? err.message : String(err)})`);
  }
};

describe("desktop main tunnel client config", () => {
  it("enables ws-stream download preference", async () => {
    console.info(`[main-api-storage-tunnel:setup] importing src/main/api to trigger client construction`);
    await import("../src/main/api");
    console.info(
      `[main-api-storage-tunnel:assert] createUserStorageTunnelClient called ${createUserStorageTunnelClientMock.mock.calls.length}x; first arg=${JSON.stringify(createUserStorageTunnelClientMock.mock.calls[0]?.[0])}`
    );
    const firstArg = createUserStorageTunnelClientMock.mock.calls[0]?.[0] as
      | { preferWsDownloadStream?: unknown }
      | undefined;
    if (!firstArg || firstArg.preferWsDownloadStream !== true)
      dumpTunnelSnapshot("ws-stream-download-pref");
    expect(createUserStorageTunnelClientMock).toHaveBeenCalledWith(
      expect.objectContaining({
        preferWsDownloadStream: true,
      })
    );

    // @req STOR-GATEWAY-23: a stall the stream survived stays out of the error reports (warnings are reported); a fallback does not.
    const { onDownloadPerf } = createUserStorageTunnelClientMock.mock.calls[0]?.[0] as {
      onDownloadPerf: (event: string, payload: Record<string, unknown>) => void;
    };
    onDownloadPerf("download.complete", { mode: "ws-stream", fallbackCount: 0, wsReadTimeouts: 1 });
    console.info(`[main-api-storage-tunnel:stall] ${JSON.stringify({ info: logger.info.mock.calls, warn: logger.warn.mock.calls })}`);
    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledTimes(1);
    onDownloadPerf("download.complete", { mode: "request-response", fallbackCount: 1, fallbackReason: "ws_data_stalled", wsReadTimeouts: 2 });
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ code: "request-response", errorCode: "ws_data_stalled" }),
      expect.any(String)
    );
  });
});


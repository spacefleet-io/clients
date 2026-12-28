import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createUserStorageTunnelClient } from "../src/storageTunnel";

/**
 * STOR-GATEWAY-23: one 5 s silence on a WebSocket download stream (a stalled link, BADGER-DESKTOP-54) does not end it. Before, the client
 * asked for the rest over the same socket, where the abandoned read swallowed the first answer.
 * @bugfix @regression-proof
 */

const SUITE = "storage-tunnel-stream-stall";
const API = "http://api.test:3000";
const GATEWAY = "http://silo-a:3010";
const PID = "0f8c2a3e-1b2c-4d5e-8f90-123456789abc";
const KEY = `media/${PID}/seg`;
const PROFILE_ID = "6f1c2d3e-4b5a-4c6d-8e7f-90a1b2c3d4e5";
const CHUNKS = ["first ", "second"];

type Frame = Record<string, unknown>;
type Reply = (frame: Frame, afterMs?: number) => void;

const dataFrame = (downloadId: unknown, seq: number, text: string): Frame => {
  const payload = new TextEncoder().encode(text);
  return {
    kind: "download.data",
    downloadId,
    seq,
    checksum: `sha256:${createHash("sha256").update(payload).digest("hex")}`,
    ciphertext: Array.from(payload),
  };
};

const realImmediate = setImmediate;
const realDigest = crypto.subtle.digest.bind(crypto.subtle);
const pendingDigests = new Set<Promise<ArrayBuffer>>();

/**
 * Runs one download; `onStream` plays the gateway for the stream's own frames on the socket, `onHttpFrame` may replace its
 * answer to a frame sent over HTTP. The one-request download route serves the object from `rangeStart`.
 */
const run = async (
  onStream: (frame: Frame, reply: Reply, nthCredit: number) => void,
  onHttpFrame: (frame: Frame) => Frame | null = () => null
) => {
  const ws: Frame[] = [];
  const http: Frame[] = [];
  const whole: Frame[] = [];
  const perf: Frame[] = [];
  let credits = 0;
  class Ws {
    onopen: ((event: unknown) => void) | null = null;
    onerror: ((event: unknown) => void) | null = null;
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onclose: ((event: unknown) => void) | null = null;
    constructor(_url: string) {
      queueMicrotask(() => this.onopen?.({}));
    }
    send(data: unknown) {
      if (typeof data !== "string") throw new Error("binary frame not expected in this test");
      const frame = (JSON.parse(data) as { frame: Frame }).frame;
      ws.push(frame);
      const reply: Reply = (answer, afterMs = 0) =>
        void setTimeout(() => this.onmessage?.({ data: JSON.stringify({ frame: answer }) }), afterMs);
      const kind = String(frame.kind);
      if (kind === "session.start") reply({ kind: "session.ack" });
      if (kind === "download.stream.credit") credits += 1;
      if (kind.startsWith("download.stream.")) onStream(frame, reply, credits);
    }
    close() {
      this.onclose?.({});
    }
  }
  const fetchImpl = async (url: string, init?: RequestInit) => {
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Frame) : {};
    if (url === `${API}/storage/placement/media/resolve`) {
      return Response.json({
        placements: (body.placementIds as string[]).map((placementId) => ({
          placementId,
          poolId: "silo-a",
          shard: { id: "silo-a", gatewayUrl: GATEWAY, weight: 1, status: "active", addresses: [] },
        })),
      });
    }
    if (url.includes("/storage/traffic")) return Response.json({ traffic: { state: "normal", saturated: false } });
    if (url.endsWith("/storage/tunnel/session")) {
      return Response.json({ sessionId: "sess-1", protocolVersion: 1, createdAt: 1, expiresAt: 2 });
    }
    if (url.endsWith("/storage/tunnel/frame")) {
      const frame = body.frame as Frame;
      http.push(frame);
      const answer = onHttpFrame(frame);
      if (answer) return Response.json({ frame: answer });
      if (frame.kind === "download.open") {
        const rest = CHUNKS.join("").slice(Number(frame.rangeStart));
        return Response.json({ frame: dataFrame(frame.downloadId, 0, rest) });
      }
      return Response.json({ frame: { kind: "download.complete", downloadId: frame.downloadId } });
    }
    if (url.endsWith("/storage/tunnel/download")) {
      whole.push(body);
      const payload = new TextEncoder().encode(CHUNKS.join("")).subarray(Number(body.rangeStart));
      return new Response(payload, {
        headers: {
          "content-type": "application/octet-stream",
          "x-storage-tunnel-download": "1",
          "x-storage-tunnel-sha256": createHash("sha256").update(payload).digest("hex"),
        },
      });
    }
    return Response.json({ error: "unexpected", url }, { status: 500 });
  };
  const client = createUserStorageTunnelClient({
    getApiBaseUrl: () => API,
    getProfileId: () => PROFILE_ID,
    fetchImpl: fetchImpl as unknown as typeof fetch,
    WebSocketImpl: Ws as never,
    preferWebSocket: true,
    preferWsDownloadStream: true,
    onDownloadPerf: (_event, payload) => perf.push(payload),
  });
  let settled = false;
  const download = client.downloadObject("token-1", KEY, { downloadId: "d1" }).finally(() => {
    settled = true;
  });
  download.catch(() => undefined);
  // Checksums run on real threads: the fake clock stands still until they are done, or on a loaded host the client starts
  // its read timer late and a frame meant to come after the 5 s limit comes before it.
  for (let elapsed = 0; !settled && elapsed < 60_000; elapsed += 100) {
    await vi.advanceTimersByTimeAsync(100);
    do {
      await Promise.allSettled(pendingDigests);
      await new Promise<void>((resolve) => realImmediate(resolve));
    } while (pendingDigests.size > 0);
  }
  console.info(`[${SUITE}]`, JSON.stringify({ settled, ws, http, whole, perf }));
  expect(settled).toBe(true);
  return { text: new TextDecoder().decode(await download), ws, http, whole, perf: perf[0]! };
};

const kinds = (frames: Frame[], kind: string) => frames.filter((frame) => frame.kind === kind);

// @req STOR-GATEWAY-23
describe("storage tunnel stream over a silent socket", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.spyOn(crypto.subtle, "digest").mockImplementation((algorithm, data) => {
      const digest = realDigest(algorithm, data);
      pendingDigests.add(digest);
      void digest.finally(() => pendingDigests.delete(digest));
      return digest;
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("goes on with the same stream when the late frames arrive", async () => {
    const got = await run((frame, reply, nth) => {
      if (frame.kind === "download.stream.start") reply(dataFrame("d1", 0, CHUNKS[0]!));
      if (nth === 1) {
        reply(dataFrame("d1", 1, CHUNKS[1]!), 7000);
        reply({ kind: "download.progress", downloadId: "d1", bytesRemaining: 0 }, 7001);
      }
      if (nth === 3) reply({ kind: "download.complete", downloadId: "d1" });
    });
    expect(got.text).toBe(CHUNKS.join(""));
    expect(kinds(got.ws, "download.stream.credit").map((frame) => frame.receivedSeq)).toEqual([0, 0, 1]);
    expect([...kinds(got.ws, "download.open"), ...kinds(got.http, "download.open")]).toEqual([]);
    expect(got.perf).toMatchObject({ mode: "ws-stream", fallbackCount: 0, wsReadTimeouts: 1 });
  });

  it("finishes over HTTP when nothing comes back, and ignores the stream's frames that arrive after that", async () => {
    const got = await run((frame, reply, nth) => {
      if (frame.kind === "download.stream.start") reply(dataFrame("d1", 0, CHUNKS[0]!));
      if (nth === 1) reply(dataFrame("d1", 1, CHUNKS[1]!), 13_000);
    });
    expect(got.text).toBe(CHUNKS.join(""));
    expect(kinds(got.ws, "download.open")).toEqual([]);
    expect(kinds(got.http, "download.open").map((frame) => frame.rangeStart)).toEqual([CHUNKS[0]!.length]);
    expect(got.perf).toMatchObject({ mode: "request-response", fallbackReason: "ws_read_timeout", wsReadTimeouts: 2 });
  });

  it("names the gateway when it answers but sends no bytes", async () => {
    const got = await run((frame, reply, nth) => {
      if (frame.kind === "download.stream.start") reply(dataFrame("d1", 0, CHUNKS[0]!));
      if (nth === 2) reply({ kind: "download.progress", downloadId: "d1", bytesRemaining: 6 });
    });
    expect(got.text).toBe(CHUNKS.join(""));
    expect(got.perf).toMatchObject({ mode: "request-response", fallbackReason: "ws_data_stalled" });
  });

  it("asks nothing before the first bytes: there is no frame to credit yet", async () => {
    const got = await run(() => undefined);
    expect(got.text).toBe(CHUNKS.join(""));
    expect(kinds(got.ws, "download.stream.credit")).toEqual([]);
    expect(got.perf).toMatchObject({ mode: "request-response", fallbackReason: "ws_read_timeout", wsReadTimeouts: 2 });
  });

  // BADGER-DESKTOP-65: the last way asked for the whole object again, handed it over after the bytes already delivered, then
  // failed the download anyway: the player's piece could no longer be verified, whatever a later attempt received.
  const refused = (frame: Frame): Frame => ({ kind: "download.error", downloadId: frame.downloadId, code: "invalid_frame", message: "refused" });

  it.each([
    ["with bytes already received", [CHUNKS[0]!], CHUNKS[0]!.length],
    ["with every byte already received", CHUNKS, CHUNKS.join("").length],
    ["with no byte received", [], 0],
  ] as const)("finishes in one request from where it was when the HTTP frames fail too, %s", async (_label, sent, rangeStart) => {
    const got = await run(
      (frame, reply) => {
        if (frame.kind === "download.stream.start") sent.forEach((text, seq) => reply(dataFrame("d1", seq, text)));
      },
      (frame) => (frame.kind === "download.open" ? refused(frame) : null)
    );
    expect(got.text).toBe(CHUNKS.join(""));
    expect(got.whole.map((body) => body.rangeStart)).toEqual([rangeStart]);
    expect(got.perf).toMatchObject({ mode: "http-stream", bytes: CHUNKS.join("").length, fallbackResumeBytes: rangeStart });
  });

  it("counts the bytes the HTTP frames delivered before they failed", async () => {
    const got = await run(
      () => undefined,
      (frame) => {
        if (frame.kind === "download.open") return dataFrame(frame.downloadId, 0, CHUNKS[0]!);
        // The answer to the first ack is the bytes' successor; a wrong sequence number ends the frames.
        return frame.kind === "download.ack" ? dataFrame(frame.downloadId, 5, CHUNKS[1]!) : null;
      }
    );
    expect(got.text).toBe(CHUNKS.join(""));
    expect(got.whole.map((body) => body.rangeStart)).toEqual([CHUNKS[0]!.length]);
  });
});

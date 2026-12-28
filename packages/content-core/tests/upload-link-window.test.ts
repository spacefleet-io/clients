/**
 * @bugfix @regression-proof upload-backlog-starves-film-start (#8469)
 * @test-id CONTENT-CORE-UPLOAD-LINK-WINDOW-001
 * @level unit
 * @req INGS-LANE-06[runtime]
 *
 * The real tunnel client uploads ~4 MiB pieces over a simulated slow uplink: bytes given to the socket leave at a fixed
 * rate, in order, and nothing can take them back. That backlog is what a film start waits behind.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createUserStorageTunnelClient } from "@space/shared/storageTunnel";
import { MIN_WINDOW_BYTES, createUploadLinkWindow, type UploadLinkWindow } from "../src/storageTransport/uploadLinkWindow";

const PIECE = 4 * 1024 * 1024;
const PIECES = 8;

/** An uplink of `bytesPerSecond` shared by every socket; the gateway acknowledges a frame when its last byte arrived. */
const slowLink = (bytesPerSecond: number, rttMs: number) => {
  let freeAt = 0;
  const link = {
    sentBytes: 0,
    /** How long a byte given to the link now would wait. */
    backlogMs: () => Math.max(0, freeAt - performance.now()),
    WebSocketImpl: class {
      onopen: ((e: unknown) => void) | null = null;
      onmessage: ((e: { data: string }) => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      onclose: ((e: unknown) => void) | null = null;
      constructor() {
        setTimeout(() => this.onopen?.({}), rttMs);
      }
      close() {
        this.onclose?.({});
      }
      send(data: string | Uint8Array) {
        const reply = (frame: Record<string, unknown>, delay: number) =>
          setTimeout(() => this.onmessage?.({ data: JSON.stringify({ frame }) }), delay);
        const control = typeof data === "string" ? (JSON.parse(data) as { frame: Record<string, unknown> }).frame : null;
        if (control && control.kind !== "upload.data") {
          const kind = String(control.kind).startsWith("session.") ? "session.ack" : control.kind === "upload.close" ? "upload.complete" : "upload.progress";
          reply({ kind, uploadId: control.uploadId, objectKeys: ["k"] }, rttMs);
          return;
        }
        const bytes = data as Uint8Array;
        // Binary frame: 4 bytes of magic, 4 of header length, JSON header, body.
        const headerBytes = new DataView(bytes.buffer, bytes.byteOffset).getUint32(4);
        const { frame: header } = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + headerBytes))) as {
          frame: { uploadId: string; seq: number };
        };
        link.sentBytes += bytes.byteLength;
        freeAt = Math.max(freeAt, performance.now()) + (bytes.byteLength / bytesPerSecond) * 1000;
        reply({ kind: "upload.ack", uploadId: header.uploadId, seq: header.seq }, freeAt - performance.now() + rttMs);
      }
    },
  };
  return link;
};

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

let sessions = 0;
const fetchImpl = async (input: string | URL | Request) =>
  String(input).endsWith("/placement")
    ? json({
        policy: {
          policy: "rendezvous-v1",
          epoch: 1,
          seed: "s",
          replicaCount: 1,
          shards: [{ id: "gw-1", gatewayUrl: "https://gw.test", status: "active" }],
        },
      })
    : json({ sessionId: `s${++sessions}`, protocolVersion: 1, createdAt: 1, expiresAt: 2, features: { upload: true, download: true } });

const startUploads = (link: ReturnType<typeof slowLink>, uploadPacing?: UploadLinkWindow) => {
  const client = createUserStorageTunnelClient({
    getApiBaseUrl: () => "https://api.test",
    fetchImpl: fetchImpl as never,
    WebSocketImpl: link.WebSocketImpl as never,
    preferWebSocket: true,
    ...(uploadPacing ? { uploadPacing } : {}),
  });
  const piece = new Uint8Array(PIECE);
  return Promise.all(
    Array.from({ length: PIECES }, (_, i) => client.uploadObject("token", `library/chunks/${i}`, piece, { uploadId: `u${i}`, checksumFn: () => "sha256:x" })),
  );
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("uploads leave the uplink free for a film", () => {
  it("keeps about a second on a 4 Mbit/s uplink, not the minute whole pieces put there", async () => {
    const link = slowLink(500_000, 30);
    const window = createUploadLinkWindow();
    const uploads = startUploads(link, window);
    let worst = 0;
    for (let i = 0; i < 200; i++) {
      await vi.advanceTimersByTimeAsync(100);
      worst = Math.max(worst, link.backlogMs());
    }
    console.info(`[upload-link-window] worst backlog ${Math.round(worst)} ms, ${link.sentBytes} bytes in 20 s`);
    expect(worst).toBeLessThan(1_500);
    // And the uplink never ran dry: 20 s at 500 kB/s.
    expect(link.sentBytes).toBeGreaterThan(9_500_000);
    await vi.advanceTimersByTimeAsync(80_000);
    await uploads;
  });

  it("a fast, distant uplink gets a wide window, so uploads keep its speed", async () => {
    const link = slowLink(25_000_000, 100);
    const window = createUploadLinkWindow();
    const startedAt = performance.now();
    let took = 0;
    void startUploads(link, window).then(() => (took = performance.now() - startedAt));
    await vi.advanceTimersByTimeAsync(10_000);
    console.info(`[upload-link-window] fast link: ${Math.round(took)} ms, ${JSON.stringify(window.getState())}`);
    expect(window.getState().windowBytes).toBeGreaterThan(MIN_WINDOW_BYTES * 4);
    // 32 MiB take 1.35 s at line speed; a window stuck at its start size would need 6.7 s.
    expect(took).toBeGreaterThan(0);
    expect(took).toBeLessThan(3_000);
  });

  it("a frame that failed gives its place back", async () => {
    const window = createUploadLinkWindow();
    for (let i = 0; i < 20; i++) (await window.beginFrame(MIN_WINDOW_BYTES))(false);
    expect(window.getState()).toEqual({ windowBytes: MIN_WINDOW_BYTES, inFlightBytes: 0, waiting: 0 });
  });
});

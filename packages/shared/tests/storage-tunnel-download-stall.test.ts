import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createUserStorageTunnelClient } from "../src/storageTunnel";

/**
 * STOR-GATEWAY-24 (issue #8589): a request/response download whose next bytes never come asked again without a pause or a
 * limit, thousands of times a minute, and a cancelled job could not stop it.
 * @bugfix @regression-proof
 */

const SUITE = "storage-tunnel-download-stall";
const API = "http://api.test:3000";
const GATEWAY = "http://silo-a:3010";
const PID = "0f8c2a3e-1b2c-4d5e-8f90-123456789abc";
const KEY = `media/${PID}/seg`;
const PROFILE_ID = "6f1c2d3e-4b5a-4c6d-8e7f-90a1b2c3d4e5";
const CHUNKS = ["first ", "second"];

type Frame = Record<string, unknown>;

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

/** `onAck` answers the nth ack (1-based); `whole` answers the one-request route. */
const install = (
  onAck: (frame: Frame, nth: number) => Frame | Promise<Frame>,
  whole: (rangeStart: number) => Response | Promise<Response> = () => new Response("gone", { status: 500 })
) => {
  const frames: Frame[] = [];
  const wholeStarts: number[] = [];
  let sessions = 0;
  let acks = 0;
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
      sessions += 1;
      return Response.json({ sessionId: `sess-${sessions}`, protocolVersion: 1, createdAt: 1, expiresAt: 2 });
    }
    if (url.endsWith("/storage/tunnel/frame")) {
      const frame = body.frame as Frame;
      frames.push({ ...frame, atMs: performance.now() });
      if (frame.kind === "session.start" || frame.kind === "session.end") return Response.json({ frame: { kind: "session.ack" } });
      if (frame.kind === "download.open") return Response.json({ frame: dataFrame(frame.downloadId, 0, CHUNKS[0]!) });
      if (frame.kind === "download.ack") return Response.json({ frame: await onAck(frame, (acks += 1)) });
      return Response.json({ frame: { kind: "download.complete", downloadId: frame.downloadId } });
    }
    if (url.endsWith("/storage/tunnel/download")) {
      wholeStarts.push(Number(body.rangeStart));
      return whole(Number(body.rangeStart));
    }
    return Response.json({ error: "unexpected", url }, { status: 500 });
  };
  const client = createUserStorageTunnelClient({
    getApiBaseUrl: () => API,
    getProfileId: () => PROFILE_ID,
    fetchImpl: fetchImpl as unknown as typeof fetch,
    preferWebSocket: false,
  });
  return { client, frames, wholeStarts, sessionCount: () => sessions, kinds: (kind: string) => frames.filter((frame) => frame.kind === kind) };
};

const realImmediate = setImmediate;
/** Moves the fake clock until `task` settles or `limitMs` passes; returns the outcome and the fake time it took. */
const settle = async <T>(task: Promise<T>, limitMs: number) => {
  let outcome: { value?: T; error?: Error } | null = null;
  task.then(
    (value) => (outcome = { value }),
    (error: Error) => (outcome = { error })
  );
  const startedAt = performance.now();
  while (!outcome && performance.now() - startedAt < limitMs) {
    await vi.advanceTimersByTimeAsync(50);
    // Checksums run on real threads.
    await new Promise<void>((resolve) => realImmediate(resolve));
  }
  const elapsedMs = performance.now() - startedAt;
  const done = outcome as { value?: T; error?: Error } | null;
  console.info(`[${SUITE}] settled=${done !== null} elapsedMs=${elapsedMs} error=${done?.error?.message ?? "none"}`);
  return { ...(done ?? {}), settled: done !== null, elapsedMs };
};

const progress = (frame: Frame): Frame => ({ kind: "download.progress", downloadId: frame.downloadId, bytesSent: 6, bytesRemaining: 6 });
const never = () => new Promise<never>(() => undefined);

// @req STOR-GATEWAY-24
describe("storage tunnel request/response download that stops receiving bytes", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("waits between two asks and goes on when the late bytes come", async () => {
    const gw = install((frame, nth) =>
      nth <= 4 ? progress(frame) : nth === 5 ? dataFrame(frame.downloadId, 1, CHUNKS[1]!) : { kind: "download.complete", downloadId: frame.downloadId }
    );
    const got = await settle(gw.client.downloadObject("t", KEY), 60_000);
    expect(got.error).toBeUndefined();
    expect(new TextDecoder().decode(got.value)).toBe(CHUNKS.join(""));
    const at = gw.kinds("download.ack").map((frame) => Number(frame.atMs));
    console.info(`[${SUITE}] ack times`, JSON.stringify(at));
    for (let i = 1; i <= 4; i += 1) expect(at[i]! - at[i - 1]!).toBeGreaterThanOrEqual(200);
    expect(gw.wholeStarts).toEqual([]);
  });

  it("gives up after the limit instead of asking for ever", async () => {
    const gw = install(progress);
    const got = await settle(gw.client.downloadObject("t", KEY), 120_000);
    expect(got.settled).toBe(true);
    expect(got.error?.message).toBe("TUNNEL_DOWNLOAD_STALLED");
    expect(gw.kinds("download.ack").length).toBeLessThan(60);
    expect(gw.wholeStarts).toEqual([CHUNKS[0]!.length]);
    expect(gw.kinds("session.end")).toHaveLength(1);
  });

  it("does not wait for ever on the one last request either", async () => {
    const gw = install(progress, never);
    const got = await settle(gw.client.downloadObject("t", KEY), 300_000);
    expect(got.error?.message).toBe("TUNNEL_DOWNLOAD_STALLED");
  });

  it.each([
    ["while it waits to ask again", progress],
    ["while an answer never comes", never],
  ] as const)("ends at once when cancelled %s, on no other route", async (_label, onAck) => {
    const gw = install(onAck);
    const controller = new AbortController();
    const download = gw.client.downloadObject("t", KEY, { signal: controller.signal });
    download.catch(() => undefined);
    expect((await settle(download, 2_000)).settled).toBe(false);
    const asked = gw.kinds("download.ack").length;
    controller.abort();
    const got = await settle(download, 1_000);
    expect(got.error?.name).toBe("AbortError");
    expect(got.elapsedMs).toBeLessThanOrEqual(100);
    await settle(never(), 10_000);
    expect(gw.kinds("download.ack")).toHaveLength(asked);
    expect(gw.wholeStarts).toEqual([]);
    if (onAck === progress) expect(gw.kinds("session.end")).toHaveLength(1);
  });

  it("opens nothing when it is cancelled before it starts", async () => {
    const gw = install(progress);
    const got = await settle(gw.client.downloadObject("t", KEY, { signal: AbortSignal.abort() }), 1_000);
    expect(got.error?.name).toBe("AbortError");
    expect(gw.sessionCount()).toBe(0);
  });

  it("a cancelled object of a reused session is not tried again on a fresh one", async () => {
    const gw = install(progress);
    const controller = new AbortController();
    const session = gw.client.createDownloadSession("t", { objectKey: KEY });
    const download = session.download(KEY, { signal: controller.signal });
    download.catch(() => undefined);
    await settle(download, 1_000);
    controller.abort();
    const got = await settle(download, 1_000);
    expect(got.error?.name).toBe("AbortError");
    expect(gw.sessionCount()).toBe(1);
  });
});

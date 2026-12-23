import { randomBytes } from "node:crypto";
import http from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const downloadToSinkMock = vi.hoisted(() => vi.fn());

vi.mock("../src/main/forceGc", () => ({ runFullGc: () => ({ ms: 1 }) }));
vi.mock("../src/main/api", () => ({
  downloadStorageObjectViaTunnelToSink: (...args: unknown[]) => downloadToSinkMock(...args),
}));

import { setActivePlaybackProfileId } from "../src/main/activePlaybackProfile";
import { encryptMediaObject, setMediaMasterKey } from "../src/main/mediaCrypto";
import { PlaybackServer } from "../src/main/playbackServer";

const FRAME = 512 * 1024;
const SEGMENT_BYTES = 3 * 1024 * 1024 + 123;
const KEYS = ["seg-0", "seg-1", "seg-2"];
const ENV = { SF_PLAYBACK_OBJECT_FETCH_RETRY_ATTEMPTS: "2", SF_PLAYBACK_OBJECT_FETCH_RETRY_DELAY_MS: "1" };

type Sink = (chunk: Uint8Array) => void | Promise<void>;
type Reply = {
  status: number;
  headers: http.IncomingHttpHeaders;
  received: () => Buffer;
  /** Resolves true on a complete body, false when the connection was cut. */
  done: Promise<boolean>;
  destroy: () => void;
};

const sendFrames = async (sealed: Buffer, sink: Sink, from: number, to: number) => {
  for (let offset = from; offset < to; offset += FRAME) {
    await sink(new Uint8Array(sealed.subarray(offset, Math.min(to, offset + FRAME))));
  }
};

/** The object's download stops after `firstBytes` until `release` runs. */
const parkDownload = (sealed: Buffer, firstBytes: number) => {
  const gate = Promise.withResolvers<void>();
  const started: string[] = [];
  downloadToSinkMock.mockImplementation(async (_token: string, key: string, sink: Sink) => {
    started.push(key);
    await sendFrames(sealed, sink, 0, Math.min(sealed.length, firstBytes));
    await gate.promise;
    await sendFrames(sealed, sink, firstBytes, sealed.length);
  });
  return { started, release: gate.resolve, fail: gate.reject };
};

describe("playbackServer serves a segment while it downloads", () => {
  let server: PlaybackServer;
  const saved: Record<string, string | undefined> = {};

  beforeEach(async () => {
    Object.entries(ENV).forEach(([name, value]) => {
      saved[name] = process.env[name];
      process.env[name] = value;
    });
    setActivePlaybackProfileId("00000000-0000-4000-8000-000000000001");
    setMediaMasterKey(randomBytes(32));
    downloadToSinkMock.mockReset();
    server = new PlaybackServer({});
    await server.start();
    server.setToken("test-token");
    server.createHlsSession({
      id: "progressive",
      videos: [{
        id: "v0",
        quality: "1080p",
        bitrateKbps: 4000,
        width: 1920,
        height: 1080,
        track: {
          initKey: "init-0",
          codecString: null,
          segments: KEYS.map((key, index) => ({ key, durationSeconds: 12, startSeconds: index * 12 })),
        },
      }],
      audio: [],
    });
  });

  afterEach(async () => {
    await server.stop();
    setMediaMasterKey(null);
    Object.keys(ENV).forEach((name) => {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    });
  });

  const open = (key: string, options: { method?: string; range?: string } = {}) =>
    new Promise<Reply>((resolve, reject) => {
      const req = http.request(`${server.getBaseUrl()}/playback/object/${key}`, {
        method: options.method ?? "GET",
        agent: false,
        headers: options.range ? { Range: options.range } : {},
      }, (res) => {
        const parts: Buffer[] = [];
        res.on("data", (part: Buffer) => parts.push(part));
        res.on("error", () => undefined);
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          received: () => Buffer.concat(parts),
          done: new Promise((settle) => res.on("close", () => settle(res.complete))),
          destroy: () => req.destroy(),
        });
      });
      req.on("error", reject);
      req.end();
    });

  /**
   * @test-id DESKTOP-PLAYBACK-PROGRESSIVE-001
   * @level integration
   * @why Chris 2026-12-23: mpv waited for a whole 7-11 MB piece before its first byte.
   */
  it("sends decrypted bytes before the download ends, then the identical whole piece @req PLAY-ABR-05", async () => {
    const plain = randomBytes(SEGMENT_BYTES);
    const download = parkDownload(encryptMediaObject(plain), FRAME);
    const reply = await open("seg-0");
    expect(reply.status).toBe(200);
    expect(reply.headers["content-length"]).toBe(String(plain.length));
    await vi.waitFor(() => expect(reply.received().length).toBeGreaterThan(FRAME - 1024));
    expect(plain.subarray(0, reply.received().length).equals(reply.received())).toBe(true);
    // The next pieces wait: they must not compete with the one mpv is waiting for.
    expect(download.started).toEqual(["seg-0"]);

    download.release();
    expect(await reply.done).toBe(true);
    expect(reply.received().equals(plain)).toBe(true);
    await vi.waitFor(() => expect(download.started).toContain("seg-1"));

    const cached = await open("seg-0");
    expect(await cached.done).toBe(true);
    expect(cached.received().equals(plain)).toBe(true);
    expect(download.started.filter((key) => key === "seg-0")).toHaveLength(1);
  });

  it("streams to a request that joins a prewarm already downloading", async () => {
    const plain = randomBytes(SEGMENT_BYTES);
    const download = parkDownload(encryptMediaObject(plain), FRAME * 2);
    const prewarm = (server as unknown as { getObjectPayload(key: string): Promise<Buffer> }).getObjectPayload("seg-0");
    const reply = await open("seg-0");
    await vi.waitFor(() => expect(reply.received().length).toBeGreaterThan(FRAME));
    download.release();
    expect(await reply.done).toBe(true);
    expect(reply.received().equals(plain)).toBe(true);
    expect((await prewarm).equals(plain)).toBe(true);
    expect(download.started.filter((key) => key === "seg-0")).toHaveLength(1);
  });

  it("never completes a tampered piece and never keeps it", async () => {
    const sealed = encryptMediaObject(randomBytes(SEGMENT_BYTES));
    sealed[sealed.length - 20] ^= 1;
    downloadToSinkMock.mockImplementation((_token: string, _key: string, sink: Sink) => sendFrames(sealed, sink, 0, sealed.length));
    const reply = await open("seg-0");
    expect(await reply.done).toBe(false);
    expect(reply.received().length).toBeLessThan(SEGMENT_BYTES);
    expect(server.getObjectPayloadCacheStats().entries).toBe(0);
  });

  it("holds back the end of a range until the piece is verified", async () => {
    const sealed = encryptMediaObject(randomBytes(SEGMENT_BYTES));
    sealed[sealed.length - 1] ^= 1;
    const download = parkDownload(sealed, FRAME * 2);
    const reply = await open("seg-0", { range: "bytes=100-1099" });
    expect(reply.status).toBe(206);
    await vi.waitFor(() => expect(reply.received()).toHaveLength(999));
    download.release();
    expect(await reply.done).toBe(false);
    expect(reply.received()).toHaveLength(999);
  });

  it("serves a range identical to the source", async () => {
    const plain = randomBytes(SEGMENT_BYTES);
    const download = parkDownload(encryptMediaObject(plain), FRAME);
    const from = FRAME - 5000;
    const to = FRAME * 3 + 77;
    const reply = await open("seg-0", { range: `bytes=${from}-${to}` });
    expect(reply.headers["content-range"]).toBe(`bytes ${from}-${to}/${plain.length}`);
    download.release();
    expect(await reply.done).toBe(true);
    expect(reply.received().equals(plain.subarray(from, to + 1))).toBe(true);
  });

  it("resumes a cut download on retry without repeating or losing a byte", async () => {
    const plain = randomBytes(SEGMENT_BYTES);
    const sealed = encryptMediaObject(plain);
    let attempts = 0;
    downloadToSinkMock.mockImplementation(async (_token: string, key: string, sink: Sink) => {
      if (key !== "seg-0") throw new Error("not needed");
      attempts += 1;
      if (attempts === 1) {
        await sendFrames(sealed, sink, 0, FRAME * 2 + 1000);
        throw new Error("socket closed");
      }
      await sendFrames(sealed, sink, 0, sealed.length);
    });
    const reply = await open("seg-0");
    expect(await reply.done).toBe(true);
    expect(reply.received().equals(plain)).toBe(true);
    expect(attempts).toBe(2);
  });

  it("cuts the response when every attempt fails after bytes were sent", async () => {
    const sealed = encryptMediaObject(randomBytes(SEGMENT_BYTES));
    downloadToSinkMock.mockImplementation(async (_token: string, _key: string, sink: Sink) => {
      await sendFrames(sealed, sink, 0, FRAME * 2);
      throw new Error("socket closed");
    });
    const reply = await open("seg-0");
    expect(await reply.done).toBe(false);
    expect(server.getObjectPayloadCacheStats().entries).toBe(0);
  });

  it("answers 500 when the download fails before any byte could be sent", async () => {
    const sealed = encryptMediaObject(randomBytes(SEGMENT_BYTES));
    downloadToSinkMock.mockImplementation(async (_token: string, _key: string, sink: Sink) => {
      await sink(new Uint8Array(sealed.subarray(0, 1000)));
      throw new Error("socket closed");
    });
    const reply = await open("seg-0");
    expect(await reply.done).toBe(true);
    expect(reply.status).toBe(500);
  });

  it("keeps the piece when the player hangs up mid-download", async () => {
    const plain = randomBytes(SEGMENT_BYTES);
    const download = parkDownload(encryptMediaObject(plain), FRAME);
    const reply = await open("seg-0");
    reply.destroy();
    await reply.done;
    download.release();
    await vi.waitFor(() => expect(server.getObjectPayloadCacheStats().entries).toBeGreaterThan(0));
    const again = await open("seg-0");
    expect(await again.done).toBe(true);
    expect(again.received().equals(plain)).toBe(true);
  });

  it("answers HEAD with the size and no body", async () => {
    const plain = randomBytes(SEGMENT_BYTES);
    parkDownload(encryptMediaObject(plain), FRAME).release();
    const reply = await open("seg-0", { method: "HEAD" });
    expect(await reply.done).toBe(true);
    expect(reply.headers["content-length"]).toBe(String(plain.length));
    expect(reply.received()).toHaveLength(0);
  });

  it.each([
    ["small sealed", 40_000, true],
    ["large unsealed", SEGMENT_BYTES, false],
  ] as const)("serves a %s object whole", async (_label, size, seal) => {
    const plain = randomBytes(size);
    parkDownload(seal ? encryptMediaObject(plain) : plain, FRAME).release();
    const reply = await open("seg-0");
    expect(await reply.done).toBe(true);
    expect(reply.received().equals(plain)).toBe(true);
  });
});

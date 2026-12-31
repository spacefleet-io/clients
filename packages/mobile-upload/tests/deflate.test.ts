import { Buffer } from "node:buffer";
import { constants, deflateRawSync, inflateRawSync } from "node:zlib";
import { fflateCodec } from "@space/mobile-shell/libraryOps";
import { beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ parts: [] as { plain: number; last: boolean }[], opened: [] as number[] }));
const phone = vi.hoisted(() => ({ OS: "android" }));
/** Android's streams being opened, by handle. */
const opening = vi.hoisted(() => new Map<string, Buffer>());
/** The phone's native half as both systems build it: zlib level 6, a sync flush after every part but the last. */
vi.mock("react-native", () => ({
  NativeEventEmitter: class {},
  Platform: phone,
  NativeModules: {
    SpaceUpload: {
      deflateRaw: async (base64: string, last: boolean) => {
        const plain = Buffer.from(base64, "base64");
        calls.parts.push({ plain: plain.length, last });
        return deflateRawSync(plain, { level: 6, finishFlush: last ? constants.Z_FINISH : constants.Z_SYNC_FLUSH }).toString("base64");
      },
      inflateRaw: async (base64: string) => inflateRawSync(Buffer.from(base64, "base64")).toString("base64"),
      inflateStart: async (base64: string) => {
        opening.set("stream", inflateRawSync(Buffer.from(base64, "base64")));
        return "stream";
      },
      inflateNext: async (handle: string) => {
        const rest = opening.get(handle)!;
        if (rest.length === 0) return null;
        const part = rest.subarray(0, 2 * 1024 * 1024);
        opening.set(handle, rest.subarray(part.length));
        calls.opened.push(part.length);
        return part.toString("base64");
      },
    },
  },
}));

import { nativeDeflateCodec } from "../src/deflate";

/** Bytes that compress about as a library does: repeated text with changing numbers. */
const library = (size: number) => {
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i += 1) bytes[i] = i % 7 === 0 ? (i * 2654435761) >>> 24 : 65 + (i % 40);
  return bytes;
};
const MB = 1024 * 1024;

beforeEach(() => {
  calls.parts = [];
  calls.opened = [];
  phone.OS = "android";
});

describe("the phone's library compression", () => {
  it.each([0, 1, MB - 1, MB, MB + 1, 3 * MB + 12345])(
    "@bugfix @regression-proof @req LIB-FMT-07 a library of %i bytes goes to native code a piece at a time and is one stream every app opens",
    async (size) => {
      const plain = library(size);
      const deflated = await nativeDeflateCodec.deflateRaw(plain);
      expect(Math.max(...calls.parts.map((part) => part.plain))).toBeLessThanOrEqual(MB);
      expect(calls.parts.filter((part) => part.last)).toHaveLength(1);
      expect(calls.parts.at(-1)?.last).toBe(true);
      // The computer apps read it with zlib, older phone apps and the website with fflate.
      expect(inflateRawSync(deflated).equals(plain)).toBe(true);
      expect(Buffer.from(fflateCodec.inflateRaw(deflated)).equals(plain)).toBe(true);
      expect(Buffer.from(await nativeDeflateCodec.inflateRaw(deflated)).equals(plain)).toBe(true);
      expect(Math.max(0, ...calls.opened)).toBeLessThanOrEqual(2 * MB);
      expect(calls.opened.reduce((sum, part) => sum + part, 0)).toBe(size);
      phone.OS = "ios";
      expect(Buffer.from(await nativeDeflateCodec.inflateRaw(deflated)).equals(plain)).toBe(true);
    },
  );

  it("@req LIB-FMT-07 opens a library that an older phone app or the website compressed, and refuses a damaged one", async () => {
    const plain = library(MB + 5);
    const deflated = fflateCodec.deflateRaw(plain);
    // A view into a larger buffer, as a frame without its header is.
    const framed = new Uint8Array(deflated.length + 3);
    framed.set(deflated, 3);
    expect(Buffer.from(await nativeDeflateCodec.inflateRaw(framed.subarray(3))).equals(plain)).toBe(true);
    await expect(nativeDeflateCodec.inflateRaw(deflated.subarray(0, 1000))).rejects.toThrow();
  });
});

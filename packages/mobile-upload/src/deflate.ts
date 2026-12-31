import { bytesOf, native } from "./native";

/** How much crosses to native code at a time: the JavaScript thread turns this much to text and can then answer a touch. */
const PART_BYTES = 1024 * 1024;

/**
 * Raw DEFLATE at level 6 (LIB-FMT-07) by the system's zlib, off the JavaScript thread. Every part but the last ends on a
 * whole byte without closing the stream, so the parts put end to end are one DEFLATE stream that every reader opens.
 */
export const nativeDeflateCodec = {
  deflateRaw: async (bytes: Uint8Array): Promise<Uint8Array> => {
    const parts: Uint8Array[] = [];
    let size = 0;
    for (let offset = 0; offset === 0 || offset < bytes.length; offset += PART_BYTES) {
      const plain = bytes.subarray(offset, offset + PART_BYTES);
      const base64 = Buffer.from(plain.buffer, plain.byteOffset, plain.byteLength).toString("base64");
      const part = bytesOf(await native().deflateRaw(base64, offset + PART_BYTES >= bytes.length));
      parts.push(part);
      size += part.length;
    }
    const whole = new Uint8Array(size);
    let at = 0;
    for (const part of parts) {
      whole.set(part, at);
      at += part.length;
    }
    return whole;
  },
  inflateRaw: async (bytes: Uint8Array): Promise<Uint8Array> =>
    bytesOf(await native().inflateRaw(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64"))),
};

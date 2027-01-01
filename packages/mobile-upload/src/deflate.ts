import { Platform } from "react-native";
import { bytesOf, native } from "./native";

/** How much crosses to native code at a time: the JavaScript thread turns this much to text and can then answer a touch. */
const PART_BYTES = 1024 * 1024;

const joined = (parts: Uint8Array[], size: number): Uint8Array => {
  const whole = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    whole.set(part, at);
    at += part.length;
  }
  return whole;
};

/**
 * Raw DEFLATE at level 6 (LIB-FMT-07) by the system's zlib, off the JavaScript thread. Every part but the last ends on a
 * whole byte without closing the stream, so the parts put end to end are one DEFLATE stream that every reader opens.
 */
export const nativeDeflateCodec = {
  ready: (): void => void native(),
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
    return joined(parts, size);
  },
  inflateRaw: async (bytes: Uint8Array): Promise<Uint8Array> => {
    const phone = native();
    const base64 = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
    if (Platform.OS !== "android") return bytesOf(await phone.inflateRaw(base64));
    // Android gives an app 192 MB for its own memory, and a 20 MB library in one text took 142 MB of it.
    const stream = await phone.inflateStart(base64);
    const parts: Uint8Array[] = [];
    let size = 0;
    for (let text = await phone.inflateNext(stream); text !== null; text = await phone.inflateNext(stream)) {
      const part = bytesOf(text);
      parts.push(part);
      size += part.length;
    }
    return joined(parts, size);
  },
};

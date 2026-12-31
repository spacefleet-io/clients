// A file taken to or from the app a part at a time. `react-native-fs` turns what crosses into text and copies it a few
// times on the way: a 20 MB library in one piece took about 140 MB of the 192 MB Android gives an app, and Android then
// closed the screens of an app in the background, with the player that was reading a book aloud.
import { Buffer } from "buffer";

const PART_BYTES = 2 * 1024 * 1024;

/** The part of `react-native-fs` that moves a file in parts. */
export type PhoneFileParts = {
  stat: (path: string) => Promise<{ size: number }>;
  read: (path: string, length: number, position: number, encoding: "base64") => Promise<string>;
  appendFile: (path: string, contents: string, encoding: "base64") => Promise<void>;
  unlink: (path: string) => Promise<void>;
};

export const readFileInParts = async (files: PhoneFileParts, path: string): Promise<Uint8Array> => {
  const { size } = await files.stat(path);
  const bytes = new Uint8Array(size);
  let at = 0;
  while (at < size) {
    const part = Buffer.from(await files.read(path, Math.min(PART_BYTES, size - at), at, "base64"), "base64");
    if (part.length === 0) throw new Error("FILE_CUT_SHORT");
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
};

/** Replaces the file at `path`. */
export const writeFileInParts = async (files: PhoneFileParts, path: string, bytes: Uint8Array): Promise<void> => {
  await files.unlink(path).catch(() => undefined);
  for (let at = 0; at < bytes.length; at += PART_BYTES) {
    const part = bytes.subarray(at, at + PART_BYTES);
    await files.appendFile(path, Buffer.from(part.buffer, part.byteOffset, part.byteLength).toString("base64"), "base64");
  }
};

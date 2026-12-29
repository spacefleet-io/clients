// A song read a part at a time (PAR-UP-17). A phone cannot hold a picked file whole: an album in FLAC or WAV is larger
// than its memory. The names, the header and the tags sit in a few parts of the file, so only those are read; the sound
// is named by its place in the file and goes from there straight to encryption.
import { parseBlob } from "music-metadata";
import { splitParrotOriginal, type ParrotSplitOriginal } from "@space/parrot-core";
import { ascii, id3v2Length, view } from "@space/parrot-core/containerBytes";
import { parrotAudioFormatFor } from "./audioFormats";
import { parrotTrackInfoOf, type ParrotTrackInfo } from "./trackInfo";

/** A file read by its parts: `read` gives the `length` bytes at `offset`. */
export type ParrotFileSource = { size: number; read: (offset: number, length: number) => Promise<Uint8Array> };

/** Small reads (tag headers, atom headers) are served from one block of this size, so they cost one real read. */
const BLOCK_BYTES = 256 * 1024;
/** The most asked of the file at once. */
const READ_BYTES = 1024 * 1024;

/** `source` with its last block kept, and an error instead of missing bytes. */
const blockReader = (source: ParrotFileSource) => {
  let start = 0;
  let block: Uint8Array = new Uint8Array(0);
  const exactly = async (offset: number, length: number) => {
    const bytes = await source.read(offset, length);
    if (bytes.length !== length) throw new Error(`PARROT_FILE_READ_SHORT: ${bytes.length} of ${length} bytes at ${offset}`);
    return bytes;
  };
  /** Bytes `[from, to)`, inside the file; a view of the kept block when they fit in one. */
  return async (from: number, to: number): Promise<Uint8Array> => {
    if (from >= start && to <= start + block.length) return block.subarray(from - start, to - start);
    if (to - from <= BLOCK_BYTES) {
      block = await exactly(from, Math.min(BLOCK_BYTES, source.size - from));
      start = from;
      return block.subarray(0, to - from);
    }
    const out = new Uint8Array(to - from);
    for (let at = from; at < to; at += READ_BYTES) out.set(await exactly(at, Math.min(READ_BYTES, to - at)), at - from);
    return out;
  };
};

/** The names and facts of the song in `source`: `readParrotTrackInfo` for a file read by its parts. */
export const readParrotTrackInfoFrom = async (input: {
  /** How the app names the file: its address on a phone. */
  file: string;
  fileName: string;
  source: ParrotFileSource;
  folder: string | null;
  folderAbove: string | null;
  lrc: string | null;
}): Promise<ParrotTrackInfo> => {
  const format = parrotAudioFormatFor(input.fileName);
  if (!format) throw new Error(`not an audio file Parrot imports: ${JSON.stringify(input.fileName)}`);
  const { size } = input.source;
  const read = blockReader(input.source);
  // What the tag reader uses of a Blob. React Native's own Blob cannot hold bytes, nor read a part of a file.
  const blob = {
    size,
    type: format.mime,
    slice: (from: number, to: number) => ({
      arrayBuffer: async () => (await read(from, Math.min(to, size))).slice().buffer,
    }),
  };
  const metadata = await parseBlob(blob as unknown as Blob, { duration: true });
  const { file, fileName, folder, folderAbove, lrc } = input;
  return parrotTrackInfoOf({ file, fileName, format, metadata, folder, folderAbove, lrc });
};

type Split = Extract<ParrotSplitOriginal, { kind: "split" }>;

/** The sound of a split file: its place in the file, or its bytes when they changed (Ogg pages numbered again). */
export type ParrotPayloadPart = { kind: "range"; offset: number; length: number } | { kind: "bytes"; bytes: Uint8Array };

export type ParrotSplitParts = (Omit<Split, "payload"> & { payload: ParrotPayloadPart }) | Exclude<ParrotSplitOriginal, Split>;

/**
 * `splitParrotOriginal` for a file read by its parts, with the same result. The splitter gets a buffer of the file's
 * size in which only the parts it looks at are filled: everything but the sound. An Ogg file is filled whole, because
 * its pages may be numbered again.
 */
export const splitParrotOriginalFrom = async (source: ParrotFileSource, container: string): Promise<ParrotSplitParts> => {
  const { size } = source;
  const read = blockReader(source);
  const bytes = new Uint8Array(size);
  /** Fills `length` bytes at `at`, as far as the file goes. */
  const fill = async (at: number, length: number) => {
    const from = Math.max(0, at);
    const to = Math.min(size, at + length);
    if (to > from) bytes.set(await read(from, to), from);
  };
  /** Fills the ID3v2 tags at the start; where they end. */
  const leadingTags = async () => {
    let at = 0;
    for (;;) {
      await fill(at, 10);
      const length = id3v2Length(bytes, at);
      if (length === 0 || at + length > size) return at;
      await fill(at, length);
      at += length;
    }
  };
  const fillFlac = async () => {
    let at = await leadingTags();
    await fill(at, 4);
    if (ascii(bytes, at, 4) !== "fLaC") return;
    at += 4;
    for (let last = false; !last && at + 4 <= size; ) {
      await fill(at, 4);
      last = (bytes[at] & 0x80) !== 0;
      const length = 4 + ((bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]);
      await fill(at, length);
      at += length;
    }
  };
  const fillMp4 = async () => {
    const data = view(bytes);
    for (let at = 0; at + 8 <= size; ) {
      await fill(at, 16);
      const stated = data.getUint32(at);
      const length = stated === 1 && at + 16 <= size ? Number(data.getBigUint64(at + 8)) : stated === 0 ? size - at : stated;
      // An atom the splitter refuses: it stops there too.
      if (length < 8 || at + length > size) return;
      if (ascii(bytes, at + 4, 4) !== "mdat") await fill(at, length);
      at += length;
    }
  };
  const fillWav = async () => {
    await fill(0, 12);
    for (let at = 12; at + 8 <= size; ) {
      await fill(at, 8);
      const length = view(bytes).getUint32(at + 4, true);
      if (ascii(bytes, at, 4) !== "data") await fill(at, 8 + length + (length & 1));
      at += 8 + length + (length & 1);
    }
  };
  switch (container) {
    case "mp3":
    case "adts":
      await leadingTags();
      // The two tags that may close the file, ID3v1 and the footer of APEv2.
      await fill(size - 160, 160);
      break;
    case "flac":
      await fillFlac();
      break;
    case "mp4":
      await fillMp4();
      break;
    case "wav":
      await fillWav();
      break;
    case "ogg":
      await fill(0, size);
      break;
  }
  const split = splitParrotOriginal(bytes, container);
  if (split.kind !== "split") return split;
  const { payload } = split;
  return {
    ...split,
    payload: payload.buffer === bytes.buffer ? { kind: "range", offset: payload.byteOffset, length: payload.length } : { kind: "bytes", bytes: payload },
  };
};

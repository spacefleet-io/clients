/**
 * A sound file read a part at a time: a phone cannot hold an album or an audiobook whole. The names, the header and
 * the tags sit in a few parts of the file, so only those are read. No Node import: the phone apps read it too.
 */
import { parseBlob, type IAudioMetadata, type IOptions } from "music-metadata";

export { selectCover, TrackType, type IAudioMetadata } from "music-metadata";

/** A file read by its parts: `read` gives the `length` bytes at `offset`. */
export type FileSource = { size: number; read: (offset: number, length: number) => Promise<Uint8Array> };

/**
 * Small reads (tag headers, atom headers) are served from one block, so they cost one real read. A jump into the file
 * reads the least; each read that goes on from the last block doubles it, up to the most. On a phone every byte read
 * costs time, and a book can be a hundred files.
 */
const LEAST_BLOCK_BYTES = 16 * 1024;
const MOST_BLOCK_BYTES = 256 * 1024;
/** The most asked of the file at once. */
const READ_BYTES = 1024 * 1024;

/** Reads bytes `[from, to)` of `source`, inside the file; an error instead of missing bytes. */
export const blockReader = (source: FileSource) => {
  // The last two blocks, newest first: a tag reader looks at the end of the file, then goes on from its start.
  let blocks: Array<{ start: number; bytes: Uint8Array }> = [];
  const exactly = async (offset: number, length: number) => {
    const bytes = await source.read(offset, length);
    if (bytes.length !== length) throw new Error(`FILE_READ_SHORT: ${bytes.length} of ${length} bytes at ${offset}`);
    return bytes;
  };
  /** A view of a kept block when the bytes fit in one. */
  return async (from: number, to: number): Promise<Uint8Array> => {
    const held = blocks.find(({ start, bytes }) => from >= start && to <= start + bytes.length);
    if (held) return held.bytes.subarray(from - held.start, to - held.start);
    if (to - from <= MOST_BLOCK_BYTES) {
      const before = blocks.find(({ start, bytes }) => from >= start && from <= start + bytes.length);
      const ahead = before ? Math.min(2 * before.bytes.length, MOST_BLOCK_BYTES) : 0;
      const bytes = await exactly(from, Math.min(Math.max(ahead, LEAST_BLOCK_BYTES, to - from), source.size - from));
      blocks = [{ start: from, bytes }, ...blocks.slice(0, 1)];
      return bytes.subarray(0, to - from);
    }
    const out = new Uint8Array(to - from);
    for (let at = from; at < to; at += READ_BYTES) out.set(await exactly(at, Math.min(READ_BYTES, to - at)), at - from);
    return out;
  };
};

/** `source` with its small reads served from blocks: for a file whose start is read more than once. */
export const inBlocks = (source: FileSource): FileSource => {
  const read = blockReader(source);
  return { size: source.size, read: (offset, length) => read(offset, offset + length) };
};

/** The tags and the header of the sound file in `source`. */
export const readAudioTags = (source: FileSource, mime: string, options: IOptions): Promise<IAudioMetadata> => {
  const { size } = source;
  const read = blockReader(source);
  // What the tag reader uses of a Blob. React Native's own Blob cannot hold bytes, nor read a part of a file.
  const blob = {
    size,
    type: mime,
    slice: (from: number, to: number) => ({
      arrayBuffer: async () => (await read(from, Math.min(to, size))).slice().buffer,
    }),
  };
  return parseBlob(blob as unknown as Blob, options);
};

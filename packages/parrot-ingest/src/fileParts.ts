// A song read a part at a time (PAR-UP-17). A phone cannot hold a picked file whole: an album in FLAC or WAV is larger
// than its memory. The names, the header and the tags sit in a few parts of the file, so only those are read; the sound
// is named by its place in the file and goes from there straight to encryption.
import { blockReader, readAudioTags, type FileSource } from "@space/library-import/audioFile";
import { splitParrotOriginal, type ParrotSplitOriginal } from "@space/parrot-core";
import { ascii, id3v2Length, view } from "@space/parrot-core/containerBytes";
import { parrotAudioFormatFor } from "./audioFormats";
import { parrotTrackInfoOf, type ParrotTrackInfo } from "./trackInfo";

/** The names and facts of the song in `source`: `readParrotTrackInfo` for a file read by its parts. */
export const readParrotTrackInfoFrom = async (input: {
  /** How the app names the file: its address on a phone. */
  file: string;
  fileName: string;
  source: FileSource;
  folder: string | null;
  folderAbove: string | null;
  lrc: string | null;
}): Promise<ParrotTrackInfo> => {
  const format = parrotAudioFormatFor(input.fileName);
  if (!format) throw new Error(`not an audio file Parrot imports: ${JSON.stringify(input.fileName)}`);
  const metadata = await readAudioTags(input.source, format.mime, { duration: true });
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
export const splitParrotOriginalFrom = async (source: FileSource, container: string): Promise<ParrotSplitParts> => {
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

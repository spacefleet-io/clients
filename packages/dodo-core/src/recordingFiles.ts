/**
 * The sound files of a recording inside the one stored file that holds them end to end (DODO-FMT-08): what a player
 * that knows nothing of the book needs to play each of them.
 */
import type { AudioFormat, Audiobook } from "./audio";
import type { BookFile } from "./filePieces";

export const MIME: Record<AudioFormat, string> = { m4b: "audio/mp4", mp3: "audio/mpeg" };

export const mimeOfPart = (name: string): string => (/\.mp3$/i.test(name) ? MIME.mp3 : MIME.m4b);

export type RecordingFile = {
  mimeType: string;
  sizeBytes: number;
  /** Where it starts in the whole recording. */
  startMs: number;
  /** Its sealed pieces, end to end from its own first byte. */
  chunks: { objectKey: string; plainOffset: number; plainSize: number }[];
};

/** Each part starts a piece of its own, so none holds bytes of two. */
export const recordingFiles = ({ sizeBytes, chunks }: Pick<BookFile, "sizeBytes" | "chunks">, parts: Readonly<Audiobook["parts"]>): RecordingFile[] => {
  let start = 0;
  let startMs = 0;
  let next = 0;
  return parts.map((part) => {
    const end = start + part.sizeBytes;
    const file: RecordingFile = {
      mimeType: mimeOfPart(part.name),
      sizeBytes: part.sizeBytes,
      startMs,
      chunks: [],
    };
    for (; next < chunks.length && chunks[next]!.plainOffset < end; next += 1) {
      const { objectKey, plainOffset } = chunks[next]!;
      file.chunks.push({ objectKey, plainOffset: plainOffset - start, plainSize: (chunks[next + 1]?.plainOffset ?? sizeBytes) - plainOffset });
    }
    start = end;
    startMs += part.durationMs;
    return file;
  });
};

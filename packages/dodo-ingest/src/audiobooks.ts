/** Which picked files make one audiobook on a computer, and what is read from the disk for it (DODO-FMT-08). */
import crypto from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";
import path from "node:path";
import { groupAudioFiles, placeAudioFile, splitPartFailure } from "@space/dodo-core/audio";
import type { FileSource } from "@space/library-import/audioFile";

/** An audiobook as it was picked. The import knows it by its first file. */
export type PickedAudiobook = {
  /** In the order they play. */
  files: string[];
  /** Its folder's name; null for files picked by themselves. */
  folder: string | null;
  /** The cover kept beside its files, for files that hold none. */
  picture: string | null;
  /** What to pick again to add it again: its folders, or its files. */
  sources: string[];
};

/** A file read by its parts, open only while a part is read. */
export const fileSource = async (file: string): Promise<FileSource> => {
  const { size } = await fs.stat(file);
  return {
    size,
    async read(offset, length) {
      const handle = await fs.open(file);
      try {
        const { buffer, bytesRead } = await handle.read(new Uint8Array(length), 0, length, offset);
        return buffer.subarray(0, bytesRead);
      } finally {
        await handle.close();
      }
    },
  };
};

export const hashFile = async (file: string, signal?: AbortSignal): Promise<string> => {
  const hash = crypto.createHash("sha256");
  for await (const bytes of createReadStream(file, { signal, highWaterMark: 1024 * 1024 })) hash.update(bytes);
  return hash.digest("hex");
};

/** `Book/CD 1/01.mp3`, on Windows too. */
const slashed = (file: string) => file.split(path.sep).join("/");

/**
 * The audiobooks `files` make. `named` are the files the user picked by themselves, not by their folder; `pictures`
 * the folder pictures found beside. An M4B, whatever its name, is a book of its own and is not listed. A file that
 * cannot be read stays with its folder's book, so the import refuses the whole and names it.
 */
export const groupPickedAudio = async (
  files: readonly string[],
  { named, pictures, signal }: { named: ReadonlySet<string>; pictures: readonly string[]; signal?: AbortSignal }
): Promise<PickedAudiobook[]> => {
  const parts = [];
  for (const file of files) {
    signal?.throwIfAborted();
    const place = await placeAudioFile(fileSource(file), slashed(file));
    if (place) parts.push({ ...place, file });
  }
  return groupAudioFiles(parts, pictures.map((file) => ({ file, path: slashed(file) }))).map((book) => {
    const picked = book.files.map(({ file }) => file);
    const byName = picked.every((file) => named.has(file));
    const picture = byName ? null : (book.picture?.file ?? null);
    const alone = picked.length === 1 && !picture;
    return {
      files: picked,
      folder: byName ? null : book.folder,
      picture,
      sources: alone ? picked : [...new Set(picked.map((file) => (named.has(file) ? file : path.dirname(file))))],
    };
  });
};

/** What the user is told of an import's failure: the file at fault or the audiobook's folder, and what to add again. */
export const audiobookFailure = (
  { file, error }: { file: string; error: string },
  audiobooks: readonly PickedAudiobook[]
): { file: string; error: string; sources?: string[] } => {
  const book = audiobooks.find(({ files }) => files[0] === file);
  if (!book) return { file, error };
  const { files, sources } = book;
  const part = splitPartFailure(error);
  if (part.file) return { file: part.file, error: part.error, sources };
  return { file: files.length > 1 && sources.length === 1 ? sources[0]! : file, error, sources };
};

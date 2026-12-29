import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseFile } from "music-metadata";
import { parrotAudioFormatFor } from "./audioFormats";
import { parrotTrackInfoOf, type ParrotTrackInfo } from "./trackInfo";

/** The text of the `.lrc` file with the same name next to `file` (PAR-LYR-01), or null. */
export const readSidecarLrc = (file: string): Promise<string | null> =>
  readFile(path.join(path.dirname(file), `${path.basename(file, path.extname(file))}.lrc`), "utf8").catch(() => null);

/**
 * The name of `folder` when it lies strictly inside `root` (the folder the user picked); null for the root itself
 * and anything above it. The picked folder is where the music is kept (often the system's Music folder), and the
 * folders above it are the user's own (their home folder), so neither names an album or an artist. With no root,
 * every folder counts.
 */
const folderNameInside = (folder: string, root: string | undefined): string | null => {
  if (root === undefined) return path.basename(folder);
  const relative = path.relative(path.resolve(root), path.resolve(folder));
  const inside = relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
  return inside ? path.basename(folder) : null;
};

/**
 * Reads one audio file's embedded tags and stream facts (parrotTrackInfoOf). Folder names count only for folders
 * inside `root`, the picked folder the file was found under. Throws for a file that is not a Parrot audio format
 * (PAR-UP-01).
 */
export const readParrotTrackInfo = async (file: string, root?: string): Promise<ParrotTrackInfo> => {
  const format = parrotAudioFormatFor(file);
  if (!format) throw new Error(`not an audio file Parrot imports: ${file}`);
  const [metadata, lrc] = await Promise.all([parseFile(file, { duration: true }), readSidecarLrc(file)]);
  const folder = path.dirname(file);
  return parrotTrackInfoOf({
    file,
    fileName: path.basename(file),
    format,
    metadata,
    folder: folderNameInside(folder, root),
    folderAbove: folderNameInside(path.dirname(folder), root),
    lrc,
  });
};

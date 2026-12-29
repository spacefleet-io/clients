import { promises as fs } from "node:fs";
import path from "node:path";
import { isParrotLyricsFileName, PARROT_LYRICS_FILE_MAX_BYTES } from "@space/parrot-core";
import { isParrotAudioFile } from "./audioFormats";
import { findFiles } from "@space/library-import/findFiles";
import { applyParrotImportEdit, type ParrotImportEdit } from "./importEdit";
import { readParrotTrackInfo } from "./readTrack";
import { scanParrotSongs, type ParrotImportScan } from "./scanSongs";
import type { ParrotTrackInfo } from "./trackInfo";
import type { CoverImage } from "@space/shared/coverPicture";

/**
 * The picked folder each file was found under (the deepest one when they nest), or undefined: folder names above it
 * never name an album or artist (readParrotTrackInfo).
 */
export const parrotRootFinder = (roots: string[]) => {
  const sorted = roots.map((root) => path.resolve(root)).sort((a, b) => b.length - a.length);
  return (file: string) => {
    const resolved = path.resolve(file);
    return sorted.find((root) => resolved === root || resolved.startsWith(root.endsWith(path.sep) ? root : root + path.sep));
  };
};

export type ParrotScanOptions = {
  readInfo?: (file: string, root?: string) => Promise<ParrotTrackInfo>;
  log?: (message: string) => void;
  /** Files read so far, of `total`. */
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
};

/**
 * PAR-UP-05: lists the audio files under `folders` and reads each one's tags with the importer's own reader, so the
 * dialog shows exactly the artist, album and title the import would store. Lyrics files found in the same walk are
 * read too (PAR-UP-01). Uploads nothing.
 */
export const scanParrotImport = async (folders: string[], options: ParrotScanOptions = {}): Promise<ParrotImportScan> => {
  const log = options.log ?? (() => {});
  const readInfo = options.readInfo ?? readParrotTrackInfo;
  const rootOf = parrotRootFinder(folders);
  const walked = await findFiles(
    folders,
    (file) => isParrotAudioFile(file) || isParrotLyricsFileName(file),
    (entry, reason) => log(`[parrot-scan] skipped ${entry}: ${reason}`)
  );
  return scanParrotSongs({
    folders,
    songs: walked.filter(isParrotAudioFile),
    lyricsFiles: walked.filter((entry) => !isParrotAudioFile(entry)),
    readSong: async (file) => {
      const [info, stat] = await Promise.all([readInfo(file, rootOf(file)), fs.stat(file)]);
      return { info, size: stat.size };
    },
    readLyrics: async (file) => ((await fs.stat(file)).size > PARROT_LYRICS_FILE_MAX_BYTES ? null : fs.readFile(file, "utf8")),
    log,
    onProgress: options.onProgress,
    signal: options.signal,
  });
};

/**
 * A `readInfo` for importParrotFiles that applies the confirmed edits (keyed by resolved path) on top of the tags;
 * `covers` holds the covers the edits chose, by their `coverPicture`, else their `coverId` (the matched albums' covers
 * fetched from the lookup).
 */
export const parrotEditedReader =
  (
    edits: ReadonlyMap<string, ParrotImportEdit>,
    readInfo: (file: string, root?: string) => Promise<ParrotTrackInfo> = readParrotTrackInfo,
    covers: ReadonlyMap<string, CoverImage> = new Map()
  ) =>
  async (file: string, root?: string): Promise<ParrotTrackInfo> => {
    const info = await readInfo(file, root);
    const edit = edits.get(path.resolve(file));
    const coverKey = edit?.coverPicture ?? edit?.coverId;
    return edit ? applyParrotImportEdit(info, edit, coverKey ? covers.get(coverKey) : null) : info;
  };

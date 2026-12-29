import { promises as fs } from "node:fs";
import path from "node:path";
import { isParrotLyricsFileName, PARROT_LYRICS_FILE_MAX_BYTES } from "@space/parrot-core";
import { isParrotAudioFile } from "./audioFormats";
import { findParrotFiles } from "./formats";
import { applyParrotImportEdit, type ParrotImportEdit, type ParrotScanEntry } from "./importEdit";
import { readParrotTrackInfo } from "./readTrack";
import type { ParrotCoverImage, ParrotTrackInfo } from "./trackInfo";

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

/** What a scan found in the picked folders. Nothing is uploaded by a scan (PAR-UP-05). */
export type ParrotImportScan = {
  folders: string[];
  entries: ParrotScanEntry[];
  albums: number;
  artists: number;
  totalBytes: number;
  /** Audio files whose tags could not be read: the import would fail on them too, so they are left out. */
  unreadable: Array<{ file: string; error: string }>;
  /**
   * The lyrics files (`.lrc`, `.txt`) found beside the music (PAR-UP-01): their text, else why it was not read. The
   * review places each on a song (PAR-LYR-09); a scan of lyrics files alone has no `entries`.
   */
  lyrics: Array<{ file: string; text?: string; error?: "tooBig" | "unreadable" }>;
};

export type ParrotScanOptions = {
  readInfo?: (file: string, root?: string) => Promise<ParrotTrackInfo>;
  log?: (message: string) => void;
  /** Files read so far, of `total`. */
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
};

const SCAN_LANES = 4;

/**
 * PAR-UP-05: lists the audio files under `folders` and reads each one's tags with the importer's own reader, so the
 * dialog shows exactly the artist, album and title the import would store. Lyrics files found in the same walk are
 * read too (PAR-UP-01). Uploads nothing.
 */
export const scanParrotImport = async (folders: string[], options: ParrotScanOptions = {}): Promise<ParrotImportScan> => {
  const log = options.log ?? (() => {});
  const readInfo = options.readInfo ?? readParrotTrackInfo;
  const rootOf = parrotRootFinder(folders);
  const walked = await findParrotFiles(
    folders,
    (file) => isParrotAudioFile(file) || isParrotLyricsFileName(file),
    (entry, reason) => log(`[parrot-scan] skipped ${entry}: ${reason}`)
  );
  const files = walked.filter(isParrotAudioFile);
  // One at a time: lyrics files are small, and a folder of thousands of `.txt` must not open them all at once.
  const lyrics: ParrotImportScan["lyrics"] = [];
  for (const file of walked.filter((entry) => !isParrotAudioFile(entry))) {
    if (options.signal?.aborted) throw new Error("scan stopped");
    try {
      if ((await fs.stat(file)).size > PARROT_LYRICS_FILE_MAX_BYTES) lyrics.push({ file, error: "tooBig" });
      else lyrics.push({ file, text: await fs.readFile(file, "utf8") });
    } catch (error) {
      log(`[parrot-scan] could not read ${file}: ${error instanceof Error ? error.message : String(error)}`);
      lyrics.push({ file, error: "unreadable" });
    }
  }
  log(`[parrot-scan] ${files.length} audio file(s) and ${lyrics.length} lyrics file(s) in ${folders.length} folder(s)`);
  const found: Array<ParrotScanEntry | null> = new Array(files.length).fill(null);
  const unreadable: ParrotImportScan["unreadable"] = [];
  let next = 0;
  let done = 0;
  options.onProgress?.(0, files.length);
  const lane = async () => {
    while (next < files.length) {
      if (options.signal?.aborted) throw new Error("scan stopped");
      const index = next++;
      const file = files[index]!;
      try {
        const [info, stat] = await Promise.all([readInfo(file, rootOf(file)), fs.stat(file)]);
        found[index] = {
          file,
          size: stat.size,
          artist: info.artist,
          albumArtist: info.albumArtist,
          compilation: info.compilation === true,
          album: info.album,
          title: info.title,
          disc: info.disc,
          number: info.number,
          // PAR-UP-08: an album taken as is shows its file's year to edit.
          year: info.year,
          durationMs: info.durationMs,
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        log(`[parrot-scan] could not read ${file}: ${message}`);
        unreadable.push({ file, error: message });
      }
      options.onProgress?.(++done, files.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(SCAN_LANES, files.length) }, lane));
  const entries = found.filter((entry): entry is ParrotScanEntry => entry !== null);
  return {
    folders,
    entries,
    albums: new Set(entries.map((entry) => `${entry.artist}\u0000${entry.album}`)).size,
    artists: new Set(entries.map((entry) => entry.artist)).size,
    totalBytes: entries.reduce((sum, entry) => sum + entry.size, 0),
    unreadable,
    lyrics,
  };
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
    covers: ReadonlyMap<string, ParrotCoverImage> = new Map()
  ) =>
  async (file: string, root?: string): Promise<ParrotTrackInfo> => {
    const info = await readInfo(file, root);
    const edit = edits.get(path.resolve(file));
    const coverKey = edit?.coverPicture ?? edit?.coverId;
    return edit ? applyParrotImportEdit(info, edit, coverKey ? covers.get(coverKey) : null) : info;
  };

// PAR-UP-05: what an import would add, read before anything is uploaded. Free of Node: the computer lists its folders
// (`scan.ts`), the phone has what the user picked (PAR-UP-17); both read the songs here.
import type { ParrotScanEntry } from "./importEdit";
import type { ParrotTrackInfo } from "./trackInfo";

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

export type ParrotSongScan = {
  folders: string[];
  songs: string[];
  lyricsFiles: string[];
  readSong: (file: string) => Promise<{ info: ParrotTrackInfo; size: number }>;
  /** The text of a lyrics file, or null when it is over PARROT_LYRICS_FILE_MAX_BYTES. */
  readLyrics: (file: string) => Promise<string | null>;
  log: (message: string) => void;
  /** Songs read so far, of `total`. */
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
};

/** The name of a scanned file, wherever its folders are: a computer's path or a phone's. */
export const parrotFileName = (file: string): string => file.split(/[\\/]/).pop() ?? file;

const SCAN_LANES = 4;

/** Reads each song's tags with the importer's own reader, so the review shows exactly the names the import would store. */
export const scanParrotSongs = async ({ folders, songs, lyricsFiles, readSong, readLyrics, log, onProgress, signal }: ParrotSongScan): Promise<ParrotImportScan> => {
  const unread = (file: string, error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    log(`[parrot-scan] could not read ${file}: ${message}`);
    return message;
  };
  const goOn = () => {
    if (signal?.aborted) throw new Error("scan stopped");
  };
  // One at a time: lyrics files are small, and a folder of thousands of `.txt` must not open them all at once.
  const lyrics: ParrotImportScan["lyrics"] = [];
  for (const file of lyricsFiles) {
    goOn();
    try {
      const text = await readLyrics(file);
      lyrics.push(text === null ? { file, error: "tooBig" } : { file, text });
    } catch (error) {
      unread(file, error);
      lyrics.push({ file, error: "unreadable" });
    }
  }
  log(`[parrot-scan] ${songs.length} audio file(s) and ${lyrics.length} lyrics file(s) in ${folders.length} folder(s)`);
  const found: Array<ParrotScanEntry | null> = new Array(songs.length).fill(null);
  const unreadable: ParrotImportScan["unreadable"] = [];
  let next = 0;
  let done = 0;
  onProgress?.(0, songs.length);
  const lane = async () => {
    while (next < songs.length) {
      goOn();
      const index = next++;
      const file = songs[index]!;
      try {
        const { info, size } = await readSong(file);
        found[index] = {
          file,
          size,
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
        unreadable.push({ file, error: unread(file, error) });
      }
      onProgress?.(++done, songs.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(SCAN_LANES, songs.length) }, lane));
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

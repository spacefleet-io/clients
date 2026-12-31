/**
 * What a recording says about itself, and which files make one audiobook (DODO-FMT-01, DODO-ADD-02). A file is read by
 * its parts, and known by its content. No Node import: the phone reads it too.
 */
import { inBlocks, readAudioTags, selectCover, TrackType, type FileSource, type IAudioMetadata } from "@space/library-import/audioFile";
import { contentSetHash } from "@space/shared/contentId";
import { cleanName, isbnOf, LANGUAGE_CODES, LockedBookError, MAX_DESCRIPTION_CHARS, plainText, sortName, spacedName, titleOfFile, type BookInfo, type BookLock } from "./bookInfo";
import { withinCaps } from "./cover";
import { MIME } from "./recordingFiles";

export type AudioFormat = "m4b" | "mp3";

/** `title` is empty where the file gives none. */
export type AudioChapter = { title: string; startMs: number };

/** One sound file: a whole audiobook, or a part of one. */
export type AudioPart = {
  format: AudioFormat;
  /** The file's name, without its folder. */
  name: string;
  sizeBytes: number;
  durationMs: number;
  album: string | null;
  /** The file's own title. */
  title: string | null;
  disc: number | null;
  track: number | null;
  /** The file's own list; empty without one. */
  chapters: AudioChapter[];
  info: BookInfo;
  narrators: string[];
};

export type DescribedAudio = AudioPart & {
  /** The picture as the file holds it; rejects for one no app should decode. */
  readCover: () => Promise<Uint8Array | null>;
};

export type Audiobook = {
  format: AudioFormat;
  info: BookInfo;
  narrators: string[];
  durationMs: number;
  /** Its files in the order they play. */
  parts: Array<{ name: string; sizeBytes: number; durationMs: number }>;
  chapters: AudioChapter[];
};

/** Enough for the mark of every kind, and for the list of brands of an MP4 file. */
const HEAD_BYTES = 256;
/** The mark of Audible's first format, at offset 4 of an `.aa` file. */
const AA_MARK = 0x57907536;

export class NotAnAudiobookError extends Error {
  constructor(why: string) {
    super(`not an audiobook file: ${why}`);
    this.name = "NotAnAudiobookError";
  }
}

/** What the tag reader calls the errors that come from the file's content; the others come from reading it. */
const DAMAGE = new Set(["UnexpectedFileContentError", "FieldDecodingError", "InternalParserError", "EndOfStreamError"]);

const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const asciiAt = (bytes: Uint8Array, at: number, length: number) => String.fromCharCode(...bytes.subarray(at, at + length));

/** The kind of the sound file starting with `head`, null for anything else; throws `LockedBookError` for Audible's own. */
const audioFormatOf = (head: Uint8Array): AudioFormat | null => {
  if (head.length < 12) return null;
  if (viewOf(head).getUint32(4) === AA_MARK) throw new LockedBookError("audible");
  if (asciiAt(head, 4, 4) === "ftyp") {
    // The main brand, its version, then every other brand the file claims.
    const end = Math.min(viewOf(head).getUint32(0), head.length);
    for (let at = 8; at + 4 <= end; at += 4) {
      if (at !== 12 && /^aaxc?\s?$/.test(asciiAt(head, at, 4))) throw new LockedBookError("audible");
    }
    return "m4b";
  }
  // A tag before the sound, or the start of a frame of MPEG layer 3.
  return asciiAt(head, 0, 3) === "ID3" || (head[0] === 0xff && (head[1] & 0xe6) === 0xe2) ? "mp3" : null;
};

const kindOf = async (source: FileSource) => audioFormatOf(await source.read(0, Math.min(HEAD_BYTES, source.size)));

/** The locks an MP4 sound track names in place of its codec. */
const TRACK_LOCKS: Record<string, BookLock> = { aavd: "audible", drms: "apple", enca: "unknown" };
/** Pictures that change with the chapters, held as a video track. */
const PICTURE_CODECS = new Set(["jpeg", "mjpa", "mjpb", "png"]);

const refuseUnplayable = ({ format }: IAudioMetadata, kind: AudioFormat) => {
  if (kind === "mp3") {
    if (!/layer 3/i.test(format.codec ?? "")) throw new NotAnAudiobookError(`its sound is ${format.codec ?? "missing"}`);
    return;
  }
  const tracks = format.trackInfo.map(({ type, codecId }) => ({ type, codec: codecId?.trim() ?? "" }));
  const lock = tracks.map(({ codec }) => TRACK_LOCKS[codec]).find(Boolean);
  if (lock) throw new LockedBookError(lock);
  if (!tracks.some(({ type }) => type === TrackType.audio)) throw new NotAnAudiobookError("it has no sound");
  if (tracks.some(({ type, codec }) => type === TrackType.video && !PICTURE_CODECS.has(codec))) throw new NotAnAudiobookError("it is a video");
};

/** The tags no standard names, by the last part of their name in small letters: `TXXX:SERIES` is `series`. */
const otherTags = ({ native }: IAudioMetadata): Map<string, string> => {
  const tags = new Map<string, string>();
  for (const { id, value } of Object.values(native).flat()) {
    const name = id.slice(id.lastIndexOf(":") + 1).toLowerCase();
    if (typeof value === "string" && value.trim() && !tags.has(name)) tags.set(name, value);
  }
  return tags;
};

/** The names in "Jules Verne; Louis Mercier" or "Jules Verne, Louis Mercier"; "Verne, Jules" is one name. */
const namesIn = (texts: readonly string[]): string[] => {
  const names = texts
    .flatMap((text) => text.split(/[;/&]/))
    .flatMap((text) => {
      const parts = text.split(", ").map(spacedName);
      return parts.every((part) => part.includes(" ")) ? parts : [spacedName(text)];
    });
  return [...new Set(names)].filter(Boolean);
};

const UNABRIDGED = /[\s,:;-]*[([](?:unabridged|ungekürzt|texte intégral|onverkort|versión íntegra)[)\]]\s*$/i;
const DISC_WORDS = "cd|dis[ck]|disque|schijf|disco";
const DISC_ENDING = new RegExp(`[\\s,:;([-]+(?:${DISC_WORDS})\\s*\\d+[)\\]]?\\s*$`, "i");
/** A folder that holds one disc or part of the book named by the folder above it. */
const DISC_FOLDER = new RegExp(`^(?:${DISC_WORDS}|part|partie|deel|teil|parte)[\\s_-]*\\d+$`, "i");

/** A name that ends with who reads it: "Traction - Performed by Kevin Pierce". */
const READER_ENDING = /\s*(?:[-–,:;]\s*|\()(?:narrated|performed|read) by\s+([^()]+?)\)?\s*$/i;
/** The line of a comment that names the narrator, as the shops' own details are often copied there. */
const NARRATED_BY = /^[ \t]*(?:narrated|performed|read) by[ \t]*:[ \t]*(\S.*)$/im;

const bookTitle = (text: string | undefined): string | null => {
  const title = spacedName(text ?? "");
  return title.replace(UNABRIDGED, "").replace(READER_ENDING, "").replace(UNABRIDGED, "") || title || null;
};
const albumTitle = (text: string | undefined): string | null => {
  const album = bookTitle(text);
  return album && (bookTitle(album.replace(DISC_ENDING, "")) ?? album);
};

/** Sound files name their language in three letters, or in a word. */
const languageOf = (text: string | undefined): string | null => {
  const code = text?.trim() ?? "";
  return LANGUAGE_CODES[code.toLowerCase()] ?? (/^[a-z]{2}(-[a-z0-9]{2,8})*$/i.test(code) ? code : null);
};

const positionOf = (text: string | undefined): number | null => {
  const number = /\d+(?:[.,]\d+)?/.exec(text ?? "")?.[0];
  return number ? Number(number.replace(",", ".")) : null;
};

const detailsOf = (metadata: IAudioMetadata, name: string): Pick<AudioPart, "album" | "title" | "info" | "narrators"> => {
  const { common } = metadata;
  const other = otherTags(metadata);
  const album = albumTitle(common.album);
  const title = bookTitle(common.title);

  const artists = namesIn(common.artists?.length ? common.artists : [common.artist ?? ""]);
  const listed = common.albumArtist ? namesIn([common.albumArtist]) : artists;
  const narrator =
    other.get("narrator") ??
    other.get("©nrt") ??
    common.comments?.map(({ text }) => NARRATED_BY.exec(text ?? "")?.[1]).find(Boolean) ??
    READER_ENDING.exec((common.album ?? "").replace(UNABRIDGED, ""))?.[1];
  const told = namesIn(narrator ? [narrator] : (common.composers ?? []));
  const besides = (names: string[]) => names.filter((name) => !told.includes(name));
  // "Author, Narrator" is common as the artist, and some files list the narrators alone as the album's artist. Someone
  // listed alone everywhere wrote the book, and reads it only when the file says so.
  const authors = [besides(listed), narrator ? besides(artists) : [], listed].find((names) => names.length > 0) ?? [];
  const narrators = narrator ? told : told.filter((each) => !authors.includes(each));

  const series = cleanName(other.get("series") ?? common.movement ?? "");
  const position = positionOf(other.get("series-part") ?? other.get("part")) ?? common.movementNumber ?? null;
  const description = common.longDescription ?? common.description?.[0] ?? other.get("synopsis") ?? other.get("description") ?? "";
  return {
    album,
    title,
    narrators,
    info: {
      title: album ?? title ?? titleOfFile(name),
      sortTitle: (album ? common.albumSort : common.titleSort) ?? null,
      authors,
      sortAuthor: authors[0] ? sortName(authors[0]) : "",
      series: series ? { title: series, position } : null,
      language: languageOf(common.language),
      publisher: cleanName(common.labels?.[0] ?? common.publishers?.[0] ?? "") || null,
      publishedYear: common.year || null,
      isbn: isbnOf(other.get("isbn") ?? ""),
      description: plainText(description.slice(0, MAX_DESCRIPTION_CHARS)) || null,
    },
  };
};

const chaptersOf = ({ format }: IAudioMetadata, durationMs: number): AudioChapter[] => {
  const byStart = new Map<number, AudioChapter>();
  for (const { title, start, timeScale } of format.chapters ?? []) {
    const startMs = Math.round((start / (timeScale || 1)) * 1000);
    if (startMs >= 0 && startMs < durationMs && !byStart.has(startMs)) byStart.set(startMs, { title: spacedName(title), startMs });
  }
  return [...byStart.values()].sort((a, b) => a.startMs - b.startMs);
};

/** The picture a sound file holds, null without one; rejects for one no app should decode. */
export const readAudioCover = async (source: FileSource, format: AudioFormat): Promise<Uint8Array | null> => {
  const { common } = await readAudioTags(source, MIME[format], { duration: false });
  return withinCaps(selectCover(common.picture)?.data ?? null);
};

/**
 * The sound file in `source`, or null when it is no M4B and no MP3. Throws `LockedBookError` for a locked one, and
 * refuses a film and a file the player could not play.
 */
export const describeAudio = async (file: FileSource, name: string): Promise<DescribedAudio | null> => {
  const source = inBlocks(file);
  const kind = await kindOf(source);
  if (!kind) return null;
  const read = (options: { duration?: boolean }) =>
    readAudioTags(source, MIME[kind], { includeChapters: true, skipCovers: true, ...options }).catch((error: unknown) => {
      throw error instanceof Error && DAMAGE.has(error.name) ? new NotAnAudiobookError(`it is damaged (${error.message})`) : error;
    });
  let metadata = await read({ duration: false });
  refuseUnplayable(metadata, kind);
  // An MP3 whose bitrate changes and that does not state its length: only the whole file tells it.
  if (kind === "mp3" && !metadata.format.duration) metadata = await read({ duration: true });
  const durationMs = Math.round((metadata.format.duration ?? 0) * 1000);
  if (!(durationMs > 0 && Number.isFinite(durationMs))) throw new NotAnAudiobookError("it has no length");
  const { discNumber, trackNumber } = metadata.common;
  return {
    format: kind,
    name,
    sizeBytes: source.size,
    durationMs,
    disc: discNumber ?? null,
    track: trackNumber ?? null,
    chapters: chaptersOf(metadata, durationMs),
    ...detailsOf(metadata, name),
    // Read apart: a set of files would hold one large picture each.
    readCover: () => readAudioCover(file, kind),
  };
};

/** A sound file and its place in what was picked, folders separated by `/`; the picked folder's own name comes first. */
export type AudioFileInFolder = Pick<AudioPart, "album" | "disc" | "track"> & { path: string };

const byPath = (a: AudioFileInFolder, b: AudioFileInFolder) => a.path.localeCompare(b.path, "en", { sensitivity: "base", numeric: true });

/** The order of the parts of one book: their disc and track numbers when each has its own, else their names. */
const inOrder = <T extends AudioFileInFolder>(files: readonly T[]): T[] => {
  const numbers = new Set(files.map(({ disc, track }) => (track === null ? null : `${disc ?? 0}/${track}`)));
  return numbers.size === files.length && !numbers.has(null)
    ? [...files].sort((a, b) => (a.disc ?? 0) - (b.disc ?? 0) || a.track! - b.track!)
    : [...files].sort(byPath);
};

/** The folder of a file, going up through the folders that hold one disc each. */
export const bookFolder = (path: string): string => {
  const folders = path.split("/").slice(0, -1);
  while (folders.length > 1 && DISC_FOLDER.test(folders.at(-1)!)) folders.pop();
  return folders.join("/");
};

// Hermes has no `Map.groupBy`.
const groupBy = <K, T>(items: readonly T[], keyOf: (item: T) => K): Map<K, T[]> => {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const group = groups.get(keyOf(item));
    if (group) group.push(item);
    else groups.set(keyOf(item), [item]);
  }
  return groups;
};

const PICTURE_NAMES = ["cover", "folder", "front"];
const PICTURE = new RegExp(`(?:^|/)(${PICTURE_NAMES.join("|")})\\.(?:jpe?g|png)$`, "i");
const pictureRank = (path: string) => PICTURE_NAMES.indexOf(PICTURE.exec(path)![1].toLowerCase());
/** A picture named as the cover of the folder that holds it. */
export const isFolderPicture = (path: string): boolean => PICTURE.test(path);

/**
 * What tells the place of a sound file picked with others, or null for an M4B, which is a book of its own whatever its
 * name. A file that cannot be read keeps its place in its folder: the import then refuses the whole book and names it.
 * Its length is not asked: an MP3 that does not state it would be read whole.
 */
export const placeAudioFile = async (opening: Promise<FileSource>, path: string): Promise<AudioFileInFolder | null> => {
  const unplaced = { path, album: null, disc: null, track: null };
  try {
    const source = inBlocks(await opening);
    const kind = await kindOf(source);
    if (kind === "m4b") return null;
    if (!kind) return unplaced;
    const { common } = await readAudioTags(source, MIME[kind], { duration: false, skipCovers: true });
    return { path, album: albumTitle(common.album), disc: common.discNumber ?? null, track: common.trackNumber ?? null };
  } catch {
    return unplaced;
  }
};

/**
 * The audiobooks a set of MP3 files makes, each with its files in the order they play: one per folder and album. Files
 * without an album join the folder's only one. `folder` is the name of the folder, null for files picked by themselves.
 * `picture` is the cover among `pictures` (see `isFolderPicture`) of a folder that holds one book.
 */
export const groupAudioFiles = <T extends AudioFileInFolder, P extends { path: string }>(
  files: readonly T[],
  pictures: readonly P[]
): Array<{ folder: string | null; files: T[]; picture: P | null }> => {
  const folders = groupBy([...files].sort(byPath), ({ path }) => bookFolder(path));
  const ranked = [...pictures].sort((a, b) => pictureRank(a.path) - pictureRank(b.path) || a.path.length - b.path.length);
  return [...folders].flatMap(([folder, inFolder]) => {
    const albums = groupBy(inFolder, ({ album }) => album?.toLowerCase() ?? null);
    const books = albums.size === 2 && albums.has(null) ? [inFolder] : [...albums.values()];
    const picture = books.length === 1 ? ranked.find(({ path }) => bookFolder(path) === folder) : undefined;
    return books.map((book) => ({ folder: folder.split("/").at(-1) || null, files: inOrder(book), picture: picture ?? null }));
  });
};

/** Ends the error of an audiobook with the file that caused it: the import knows the whole by its first file only. */
const PART = "\nfile: ";
export const partFailure = (file: string, error: unknown): Error =>
  new Error(`${error instanceof Error ? error.message : String(error)}${PART}${file}`);
/** The reason in an error, and the file at fault when `partFailure` named one. */
export const splitPartFailure = (error: string): { error: string; file: string | null } => {
  const at = error.lastIndexOf(PART);
  return at < 0 ? { error, file: null } : { error: error.slice(0, at), file: error.slice(at + PART.length) };
};

/** One audiobook from its files, in the order they play; `folder` names it when no file does. */
export const joinAudioParts = (parts: readonly AudioPart[], folder: string | null): Audiobook => {
  const lead = parts.find(({ album }) => album) ?? parts[0];
  const alone = parts.length === 1;
  const titles = new Set(parts.map(({ title }) => title));
  const titled = titles.size > 1 && !titles.has(null);
  let startMs = 0;
  const chapters = parts.flatMap((part) => {
    const own = part.chapters.length || alone ? part.chapters : [{ title: titled ? part.title! : titleOfFile(part.name), startMs: 0 }];
    const placed = own.map((chapter) => ({ ...chapter, startMs: startMs + chapter.startMs }));
    startMs += part.durationMs;
    return placed;
  });
  return {
    format: lead.format,
    info: alone || lead.album ? lead.info : { ...lead.info, title: bookTitle(folder ?? undefined) ?? titleOfFile(lead.name) },
    narrators: lead.narrators,
    durationMs: startMs,
    parts: parts.map(({ name, sizeBytes, durationMs }) => ({ name, sizeBytes, durationMs })),
    chapters,
  };
};

/** What an audiobook is known by: its file's own hash, or one made of the hashes of all its files. */
export const audiobookHash = (fileHashes: readonly string[]): string =>
  fileHashes.length === 1 ? fileHashes[0] : contentSetHash("dodo-audiobook", fileHashes);

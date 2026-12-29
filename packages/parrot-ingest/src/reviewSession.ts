// What an app does for the import review it shows (PAR-UP-05, PAR-UP-08): the lookups, the pictures and the checks of
// one scan's review. Apart from `./review`, the React part, so the desktop's main process loads no React; free of Node,
// so the phone runs the same code (PAR-UP-17).
import type { MetadataClient } from "@space/metadata-client";
import {
  isParrotCopyId,
  matchParrotImport,
  parrotOwnLyricsText,
  parseParrotLyricsFile,
  type ParrotImportLibraryAlbum,
  type ParrotLyricsFile,
} from "@space/parrot-core";
import { isCoverCrop, type CoverImage } from "@space/shared/coverPicture";
import { parseParrotTracklist } from "@space/parrot-library-db-definition";
import type { ParrotImportEdit } from "./importEdit";
import type {
  ParrotImportAlbumMatch,
  ParrotImportAlbumSearch,
  ParrotImportArtistPhoto,
  ParrotImportLyricsChoice,
  ParrotImportMatchedAlbum,
  ParrotImportPicture,
  ParrotImportSelection,
} from "./importReview";
import { importCoverOf, PARROT_MUSIC_ID, searchParrotImportAlbums } from "./importSearch";
import { parrotFileName, type ParrotImportScan } from "./scanSongs";
import { parrotCoverProblem } from "./trackInfo";

export * from "./importQuotaFigures";
export * from "./importSearch";

export type ParrotReviewSessionDeps = {
  scan: ParrotImportScan;
  client: () => Promise<Pick<MetadataClient, "musicRecordings" | "musicAlbums" | "musicCover" | "musicArtistImage">>;
  /** The library's albums every lookup weighs (PAR-META-03); read once. */
  libraryAlbums: () => Promise<ParrotImportLibraryAlbum[]>;
  /** The picture built into a scanned file. */
  fileCover: (file: string) => Promise<CoverImage | null>;
  /** Keeps a picture for the import, under an id made from its bytes, with the small copy the review shows; null when it is no picture. */
  keepPicture: (picture: CoverImage) => Promise<Omit<ParrotImportPicture, "files"> | null>;
  /** May name songs, albums and files. */
  log: (line: string) => void;
  /** Goes to the feedback log and the error reports (REL-LOG-06): never a name. */
  fail: (line: string) => void;
};

/** What the user confirmed: each song to import with its names, and the lyrics files placed on songs the library has. */
export type ParrotConfirmedImport = {
  edits: Map<string, ParrotImportEdit>;
  libraryLyrics: Array<{ trackId: string; lyrics: ParrotLyricsFile }>;
};

export type ParrotReviewSession = ReturnType<typeof createParrotReviewSession>;

const NO_ARTIST_PHOTO: ParrotImportArtistPhoto = { photo: null, credit: null };

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));
const musicId = (value: unknown) => (typeof value === "string" && PARROT_MUSIC_ID.test(value) ? value : undefined);
const positive = (value: unknown) => (typeof value === "number" && Number.isInteger(value) && value > 0 ? value : undefined);

export const createParrotReviewSession = ({ scan, client, libraryAlbums, fileCover, keepPicture, log, fail }: ParrotReviewSessionDeps) => {
  const scanned = new Map(scan.entries.map((entry) => [entry.file, entry]));
  /** The albums still looking up, by the review's album id: "Import as is" stops one (PAR-UP-08). */
  const lookups = new Map<string, AbortController>();
  /** The pictures the review can make an album's cover, by id: those built into the files and those the user picked. */
  const pictures = new Map<string, Omit<ParrotImportPicture, "files">>();
  /** The picture built into each file, read once. */
  const filePictures = new Map<string, Promise<string | null>>();
  const covers = new Map<string, Promise<string | null>>();
  const artistPhotos = new Map<string, Promise<ParrotImportArtistPhoto>>();
  let library: Promise<ParrotImportLibraryAlbum[]> | null = null;
  let closed = false;

  /**
   * PAR-UP-08 (Chris v3 approval, 2026-11-21): one album looks itself up, on its own, as soon as the review shows it
   * from its files' tags: each of its files is matched (title, artist and length, the album tag as a hint, through the
   * session's anonymous lookup) and placed on the album it really is, with its full tracklist. Covers are not waited
   * for (#2509): the review asks each one afterwards (`importCover`). "Import as is" stops the lookup
   * (`stopImportAlbumMatch`): its answer is `stopped` and the album is imported from its tags. When the lookup can't be
   * reached (none configured: 501) every file is `lookup-failed`: the review keeps those as is, so it never stops the
   * import.
   */
  const matchImportAlbum = async ({ id, files }: { id: string; files: string[] }): Promise<ParrotImportAlbumMatch> => {
    const asked = new Set(files);
    const entries = scan.entries.filter((entry) => asked.has(entry.file));
    if (closed || !id || entries.length === 0) return { kind: "stopped" };
    lookups.get(id)?.abort();
    const lookup = new AbortController();
    lookups.set(id, lookup);
    // A stopped lookup answers no more questions: the matcher takes each as a failed one and finishes at once.
    const { promise: stopped, reject: stop } = Promise.withResolvers<never>();
    stopped.catch(() => undefined);
    lookup.signal.addEventListener("abort", () => stop(new Error("stopped by Import as is")), { once: true });
    const unlessStopped = <T>(ask: () => Promise<T>): Promise<T> => (lookup.signal.aborted ? stopped : Promise.race([ask(), stopped]));
    try {
      const metadata = await client().catch((error: unknown) => {
        fail(`[import] music lookup unavailable: ${reason(error)}`);
        return null;
      });
      if (!metadata) return { kind: "found", albums: [], unidentified: entries.map((entry) => ({ file: entry.file, reason: "lookup-failed" as const })) };
      library ??= libraryAlbums();
      const matched = await matchParrotImport(entries, {
        recordings: (question) => unlessStopped(() => metadata.musicRecordings(question)),
        albums: (question) => unlessStopped(() => metadata.musicAlbums(question)),
        log,
        // PAR-META-03: the library's albums pull a song into their empty slots and keep their edition.
        library: await library,
        // PAR-UP-11: "Import as is" ends a lookup's wait before asking again.
        signal: lookup.signal,
      });
      if (lookup.signal.aborted) {
        log(`[import] match ${id}: stopped, ${entries.length} song(s) imported as is`);
        return { kind: "stopped" };
      }
      const albums: ParrotImportMatchedAlbum[] = matched.albums.map((found) => ({ album: found.album, cover: null, tracklistKnown: found.tracklistKnown, files: found.files }));
      const unsure = albums.filter((found) => found.files.some((file) => !file.sure)).length;
      log(`[import] match ${id}: ${albums.length} album(s) (${unsure} to check), ${matched.unidentified.length} as is of ${entries.length} song(s)`);
      return { kind: "found", albums, unidentified: matched.unidentified };
    } finally {
      if (lookups.get(id) === lookup) lookups.delete(id);
    }
  };

  /** PAR-UP-08 "Import as is": stops one album's lookup; what it already found is dropped. */
  const stopImportAlbumMatch = (id: string) => {
    const lookup = lookups.get(id);
    if (!lookup) return;
    log(`[import] match ${id}: Import as is`);
    lookup.abort();
  };

  /** PAR-UP-08: a picture the review may choose, an image file the user picked included; null when it can't be used. */
  const addPicture = async (picture: CoverImage): Promise<ParrotImportPicture | null> => {
    if (parrotCoverProblem(picture)) return null;
    const kept = await keepPicture(picture);
    if (!kept) return null;
    pictures.set(kept.id, kept);
    return { ...kept, files: 0 };
  };

  const filePicture = (file: string): Promise<string | null> => {
    let read = filePictures.get(file);
    if (!read) {
      read = (async () => {
        const cover = await fileCover(file);
        return cover ? ((await addPicture(cover))?.id ?? null) : null;
      })().catch((error: unknown) => {
        log(`[import] picture of ${file} not read: ${reason(error)}`);
        fail("[import] a song's built-in picture could not be read");
        return null;
      });
      filePictures.set(file, read);
    }
    return read;
  };

  /** PAR-UP-08: the different pictures built into an album's files, for its cover menu, each once with how many of the files carry it. */
  const importAlbumPictures = async (files: string[]): Promise<ParrotImportPicture[]> => {
    const counts = new Map<string, number>();
    for (const file of files) {
      if (closed) return [];
      if (!scanned.has(file)) continue;
      const id = await filePicture(file);
      if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    log(`[import] pictures of ${files.length} file(s): ${counts.size} different`);
    return [...counts].map(([id, count]) => ({ ...pictures.get(id)!, files: count }));
  };

  /** The cover of an album of our music library (PAR-UP-05), asked once. */
  const importCover = (albumId: string): Promise<string | null> => (closed ? Promise.resolve(null) : importCoverOf(client, covers, albumId, log));

  /**
   * PAR-UP-06 (Chris 2026-11-12): a matched artist's photo, through the same lookup as the library's artist photos
   * (PAR-META-15), as a data: URL with its credit, asked once. None found, or a lookup that fails, answers no photo:
   * the review shows the drawn picture, and the import never waits on it.
   */
  const importArtistPhoto = (artistId: string): Promise<ParrotImportArtistPhoto> => {
    if (closed || !musicId(artistId)) return Promise.resolve(NO_ARTIST_PHOTO);
    let asked = artistPhotos.get(artistId);
    if (!asked) {
      asked = (async () => {
        try {
          const { image } = await (await client()).musicArtistImage(artistId);
          log(`[import] artist photo ${artistId}: ${image ? `found${image.credit ? " (credited)" : ""}` : "none in any source"}`);
          return image ? { photo: `data:${image.mime};base64,${image.base64}`, credit: image.credit } : NO_ARTIST_PHOTO;
        } catch (error) {
          fail(`[import] artist photo ${artistId} lookup failed: ${reason(error)}`);
          return NO_ARTIST_PHOTO;
        }
      })();
      artistPhotos.set(artistId, asked);
    }
    return asked;
  };

  /**
   * PAR-UP-08 "Wrong album? Search": the albums of our music library matching what the user typed, with their full
   * tracklists; each cover is asked afterwards (`importCover`). A failing lookup answers `failed`; nothing changes in
   * the review.
   */
  const searchImportAlbums = async (question: { artist: string; album: string }): Promise<ParrotImportAlbumSearch> => {
    const artist = question.artist.trim();
    const album = question.album.trim();
    if (!artist && !album) return { kind: "found", results: [] };
    try {
      return { kind: "found", results: await searchParrotImportAlbums(await client(), { artist, album }, log) };
    } catch (error) {
      fail(`[import] album search failed: ${reason(error)}`);
      return { kind: "failed" };
    }
  };

  /** What the user confirmed, checked: only files the scan found and pictures this review gave go in. */
  const confirm = (selection: ParrotImportSelection, lyricsChoices: ParrotImportLyricsChoice[]): ParrotConfirmedImport => {
    // PAR-LYR-09: only lyrics files the scan read, each kept once, on the song the review left it on.
    const texts = new Map(scan.lyrics.flatMap((item) => (item.text === undefined ? [] : [[item.file, item.text] as const])));
    const songLyrics = new Map<string, ParrotLyricsFile>();
    const libraryLyrics: ParrotConfirmedImport["libraryLyrics"] = [];
    const placed = new Set<string>();
    for (const { lyricsFile, song } of lyricsChoices) {
      const text = texts.get(lyricsFile);
      if (text === undefined || placed.has(lyricsFile) || !song) continue;
      const lyrics = parseParrotLyricsFile(text, parrotFileName(lyricsFile));
      if (lyrics.problems.length > 0) {
        log(`[import] lyrics ${lyricsFile} not kept: ${lyrics.problems.map((problem) => problem.kind).join(", ")}`);
        continue;
      }
      placed.add(lyricsFile);
      if ("trackId" in song) libraryLyrics.push({ trackId: song.trackId, lyrics });
      else if (scanned.has(song.file)) songLyrics.set(song.file, lyrics);
    }
    const edits = new Map<string, ParrotImportEdit>();
    for (const item of selection) {
      const entry = scanned.get(item.file);
      if (!entry) continue;
      const edit: ParrotImportEdit = {
        artist: item.artist,
        album: item.album,
        title: item.title,
        // The matched release's album artist (PAR-META-04): replaces the file's album-artist tag.
        ...(item.albumArtist?.trim() ? { albumArtist: item.albumArtist, albumArtistMusicId: musicId(item.albumArtistMusicId) ?? null } : {}),
        year: positive(item.year),
        number: positive(item.number),
        disc: positive(item.disc),
        // The matched album's full tracklist (PAR-LIB-05), checked row by row; a file kept as is (PAR-UP-05).
        tracklist: parseParrotTracklist(JSON.stringify(item.tracklist ?? null)) ?? undefined,
        // The matched album's id in the metadata (PAR-COPY-01): the copy-changes refresh and the cover pass find the album by it.
        albumMusicId: musicId(item.albumMusicId),
        // The matched song's id in our music copy (PAR-LYR-01), for its lyrics lookup; an outside source's id is dropped (PAR-META-26).
        trackMusicId: item.trackMusicId && isParrotCopyId(item.trackMusicId) ? item.trackMusicId : undefined,
        // The matched album's genres (PAR-GENRE-01), for an album its files tag with none.
        albumGenres: item.albumGenres?.length ? item.albumGenres : undefined,
        // The matched album's cover the review showed (PAR-META-04), fetched once per album before the upload.
        coverId: musicId(item.coverId),
        // PAR-UP-08: a picture the review chose instead (built into a scanned file, or picked); only one it was given.
        coverPicture: item.coverPicture && pictures.has(item.coverPicture) ? item.coverPicture : undefined,
        // PAR-META-22: the square of the chosen cover the user framed.
        coverCrop: isCoverCrop(item.coverCrop) ? { left: item.coverCrop.left, top: item.coverCrop.top, size: item.coverCrop.size } : undefined,
        unidentified: item.unidentified === true || undefined,
      };
      // PAR-LYR-09: the lyrics file placed on this song, with the song's names in its header; a same-name `.lrc` the
      // review took off it (removed or placed elsewhere) is not read.
      const lyrics = songLyrics.get(entry.file);
      if (lyrics) {
        edit.lyrics = parrotOwnLyricsText(lyrics, {
          title: edit.title.trim() || entry.title,
          artist: edit.artist.trim() || entry.artist,
          album: edit.album.trim() || entry.album,
          durationMs: entry.durationMs,
        });
      } else if (texts.has(entry.file.replace(/\.[^./\\]*$/, ".lrc"))) edit.lyrics = null;
      edits.set(entry.file, edit);
      if (edit.artist !== entry.artist || edit.album !== entry.album || edit.title !== entry.title || edit.year || edit.number !== entry.number || edit.disc !== entry.disc) {
        log(`[import] edited ${entry.file}: ${JSON.stringify(edit)}`);
      }
    }
    log(`[import] confirmed: ${edits.size} of ${scan.entries.length} song(s); lyrics files kept on ${songLyrics.size} of them and on ${libraryLyrics.length} song(s) of the library`);
    return { edits, libraryLyrics };
  };

  /** The review was answered: every lookup stops. */
  const close = () => {
    closed = true;
    for (const lookup of lookups.values()) lookup.abort();
  };

  return {
    scan,
    /** The photos the review asked for: the import's first answer for those artists (PAR-UP-06). */
    artistPhotos: artistPhotos as ReadonlyMap<string, Promise<ParrotImportArtistPhoto>>,
    matchImportAlbum,
    stopImportAlbumMatch,
    addPicture,
    importAlbumPictures,
    importCover,
    importArtistPhoto,
    searchImportAlbums,
    confirm,
    close,
  };
};

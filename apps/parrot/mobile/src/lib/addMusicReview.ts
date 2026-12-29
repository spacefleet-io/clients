// The import review of songs picked on the phone (PAR-UP-17): reads them, answers the shared review
// (`useParrotImportReview`) and hands what the user confirmed to the upload queue. The songs and the rules are the
// computer's (`@space/parrot-ingest`); everything native comes in as a dependency (`addMusicWiring.ts`).
import { Buffer } from "buffer";
import type { PickedFile } from "@space/mobile-upload";
import type { UploadQueue } from "@space/mobile-upload/queue";
import { isParrotLyricsFileName, PARROT_LYRICS_FILE_MAX_BYTES } from "@space/parrot-core";
import { isParrotAudioFile } from "@space/parrot-ingest/audio-formats";
import type { ParrotImportReviewCalls } from "@space/parrot-ingest/review";
import {
  createParrotReviewSession,
  readParrotImportQuota,
  type ParrotConfirmedImport,
  type ParrotImportQuotaReads,
  type ParrotReviewSessionDeps,
} from "@space/parrot-ingest/review-session";
import { parrotLightCopyBytes, scanParrotSongs } from "@space/parrot-ingest/song";
import { readPickedSong, type AddMusicDeps, type AddMusicMeta, type AddMusicSent } from "./addMusic";

export type AddMusicReviewDeps = Pick<ParrotReviewSessionDeps, "client" | "libraryAlbums" | "keepPicture"> & {
  readRange: AddMusicDeps["readRange"];
  releaseFile: (file: PickedFile) => Promise<void>;
  queue: Pick<UploadQueue<AddMusicMeta, AddMusicSent>, "add" | "snapshot">;
  quota: Omit<ParrotImportQuotaReads, "pending">;
  makeAutoScaleRoom: ParrotImportReviewCalls["makeAutoScaleRoom"];
  /** Keeps lyrics files placed on songs the library already has, as their own lyrics (PAR-LYR-09). */
  keepLibraryLyrics: (placed: ParrotConfirmedImport["libraryLyrics"]) => Promise<void>;
  /** Lines that may name songs, albums and files: never for a log that leaves the phone. */
  log: (line: string) => void;
  /** Lines for the feedback log, as `fail`'s: counts, ids and error reasons, never a name. */
  note: (line: string) => void;
  fail: (line: string) => void;
};

/** An open review: what was read, and one stable `calls` object, as `useParrotImportReview` needs. */
export type AddMusicReview = Awaited<ReturnType<typeof openAddMusicReview>>;

/** As on the computer: what a folder hides stays out of the import; a file picked itself comes in whatever its name. */
const isHidden = ({ relativePath }: PickedFile) => relativePath.split("/").some((part, index) => index > 0 && part.startsWith("."));

/**
 * The picked files under the names the review knows them by, sorted: their path in the picked folder, which tells which
 * lyrics file goes with which song. Of two with one path, the second gets a number in front.
 */
const namedFiles = (picked: readonly PickedFile[]): Map<string, PickedFile> => {
  const named = new Map<string, PickedFile>();
  for (const file of picked) {
    let name = file.relativePath;
    for (let copy = 2; named.has(name); copy++) name = `${copy}/${file.relativePath}`;
    named.set(name, file);
  }
  return new Map([...named].sort(([a], [b]) => (a < b ? -1 : 1)));
};

/**
 * Reads the picked songs and opens their review. Every picked file is given back (`releaseFile`) once no import needs
 * it: a file of another kind now, the rest when the review is answered. Aborting `signal` gives all of them back and
 * rejects.
 */
export const openAddMusicReview = async (
  picked: readonly PickedFile[],
  deps: AddMusicReviewDeps,
  { onProgress, signal }: { onProgress?: (done: number, total: number) => void; signal?: AbortSignal } = {}
) => {
  const { queue, log, note, fail } = deps;
  const release = (files: Iterable<PickedFile>) => {
    for (const file of files) deps.releaseFile(file).catch((error: unknown) => fail(`[add-music] picked file not given back: ${String(error)}`));
  };
  const usable = picked.filter((file) => !isHidden(file) && (isParrotAudioFile(file.name) || isParrotLyricsFileName(file.name)));
  const used = new Set(usable);
  release(picked.filter((file) => !used.has(file)));
  const files = namedFiles(usable);
  const names = [...files.keys()];
  const fileOf = (name: string) => files.get(name)!;

  const scan = await scanParrotSongs({
    folders: [...new Set(usable.flatMap(({ relativePath }) => (relativePath.includes("/") ? [relativePath.split("/")[0]!] : [])))],
    songs: names.filter((name) => isParrotAudioFile(fileOf(name).name)),
    lyricsFiles: names.filter((name) => isParrotLyricsFileName(fileOf(name).name)),
    readSong: async (name) => ({ info: await readPickedSong(deps.readRange, fileOf(name)), size: fileOf(name).size }),
    readLyrics: async (name) => {
      const { uri, size } = fileOf(name);
      return size > PARROT_LYRICS_FILE_MAX_BYTES ? null : Buffer.from(await deps.readRange(uri, 0, size)).toString("utf8");
    },
    log,
    onProgress,
    signal,
  }).catch((error: unknown) => {
    release(usable);
    throw error;
  });
  note(`scan: songs ${scan.entries.length}, lyrics files ${scan.lyrics.length}, unreadable ${scan.unreadable.length}`);

  const session = createParrotReviewSession({
    scan,
    client: deps.client,
    libraryAlbums: deps.libraryAlbums,
    fileCover: async (name) => (await readPickedSong(deps.readRange, fileOf(name))).cover ?? null,
    keepPicture: deps.keepPicture,
    log,
    fail,
  });
  const entries = new Map(scan.entries.map((entry) => [entry.file, entry]));

  const calls: ParrotImportReviewCalls = {
    matchImportAlbum: async (query) => {
      const answer = await session.matchImportAlbum(query);
      if (answer.kind === "found") {
        const failed = answer.unidentified.filter(({ reason }) => reason === "lookup-failed").length;
        note(`match: songs ${query.files.length}, albums found ${answer.albums.length}, songs as is ${answer.unidentified.length}, on a failed lookup ${failed}`);
      }
      return answer;
    },
    stopImportAlbumMatch: async (id) => session.stopImportAlbumMatch(id),
    importCover: session.importCover,
    importAlbumPictures: session.importAlbumPictures,
    importArtistPhoto: session.importArtistPhoto,
    importQuotaFigures: async () => {
      const pending = async () => {
        const open = queue.snapshot().batches.filter((batch) => !batch.ended);
        return { bytes: open.reduce((sum, { bytes, sentBytes }) => sum + bytes - sentBytes, 0), note: `imports=${open.length}` };
      };
      const read = await readParrotImportQuota({ ...deps.quota, pending }, note);
      return read.ok ? read : { ok: false, code: "request_failed" };
    },
    makeAutoScaleRoom: deps.makeAutoScaleRoom,
    confirmImport: async (selection, lyrics) => {
      const { edits, libraryLyrics } = session.confirm(selection, lyrics);
      note(`confirm: songs ${edits.size} of ${scan.entries.length}, library songs given lyrics ${libraryLyrics.length}`);
      const items = [...edits].map(([name, edit]) => {
        const { uri, name: fileName, size, relativePath } = fileOf(name);
        return {
          file: { uri, name: fileName, size },
          bytes: size + parrotLightCopyBytes(entries.get(name)!.durationMs),
          meta: { edit, relativePath },
        };
      });
      if (items.length > 0) await queue.add({ items });
      session.close();
      release([...files].flatMap(([name, file]) => (edits.has(name) ? [] : [file])));
      if (libraryLyrics.length > 0) {
        // The songs are already on their way: these words never hold them up.
        deps.keepLibraryLyrics(libraryLyrics).catch((error: unknown) => fail(`[add-music] lyrics of ${libraryLyrics.length} song(s) of the library not kept: ${String(error)}`));
      }
    },
    cancelImport: async () => {
      session.close();
      release(files.values());
    },
  };

  return { scan, calls, searchImportAlbums: session.searchImportAlbums, addPicture: session.addPicture };
};

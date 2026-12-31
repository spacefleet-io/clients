// Adding music from the phone (PAR-UP-17): what the upload queue does with one song, and how sent songs enter the
// library. A song gets the same ids, pieces and library entries as on the desktop (`@space/parrot-ingest`), so adding it
// from both never makes two. Everything native comes in as a dependency (`addMusicWiring.ts`).
import { Buffer } from "buffer";
import type { PickedFile } from "@space/mobile-upload";
import { inLanes } from "@space/mobile-upload/lanes";
import { UploadRestartError, type UploadHandlers, type UploadItem, type UploadSendContext } from "@space/mobile-upload/queue";
import type { PieceObject } from "@space/mobile-upload/storage";
import { classifyUploadError, type UploadFailure } from "@space/shared/uploadErrors";
import {
  heldParrotAlbum,
  opusTags,
  PARROT_FIRST_PAYLOAD_PIECE_BYTES,
  PARROT_LIGHT_COPY,
  PARROT_PAYLOAD_PIECE_BYTES,
  parrotAlbumPayload,
  parrotOpusComments,
  type HeldParrotAlbum,
  type ParrotGenreIndex,
  type ParrotLibraryQuery,
} from "@space/parrot-core";
import { contentShortId } from "@space/shared/contentId";
import { type CoverCopies, pictureSizeProblem } from "@space/shared/coverPicture";
import {
  applyParrotImportEdit,
  buildParrotLightCopyOp,
  buildParrotTrackOps,
  parrotCopyTagsOf,
  parrotFileLyricsOp,
  parrotLightFileId,
  parrotTrackIds,
  readParrotTrackInfoFrom,
  splitParrotOriginalFrom,
  type ParrotImportEdit,
  type ParrotPayloadPart,
  type ParrotStoredOriginal,
  type ParrotTrackInfo,
} from "@space/parrot-ingest/song";
import { createParrotOp, parseParrotTracklist, TRACK_FILE_CHUNK_SIZE_BYTES, type ParrotLibraryOp, type TrackFileChunkRow } from "@space/parrot-library-db-definition";
import { apportionDeclaredBytes } from "@space/shared/storageCounting";
import { UPLOAD_RECHECK_AFTER_MS } from "@space/shared/storageLeftovers";
import { storedFileNames, type StoredForm } from "@space/shared/storedNames";

/** What the review confirmed for one song, the lyrics file beside it included; `relativePath` starts at the picked folder. */
export type AddMusicMeta = { edit: ParrotImportEdit; relativePath: string };

type StoredCopy = { fileId: string; sizeBytes: number; chunks: TrackFileChunkRow[] };

/** A stored song waiting for its library entry. `original` is null when the library already had the file. */
export type AddMusicSent = {
  info: ParrotTrackInfo;
  fileHash: string;
  /** Names the library key the song was sealed with, without telling it. */
  keyPrint: string;
  original: ParrotStoredOriginal | null;
  light: StoredCopy | null;
};

type FileRange = { uri: string; offset: number; length: number };
type CoverKeys = { coverObjectKey: string; coverThumbObjectKey: string | null };

export type AddMusicDeps = {
  /** The open library's key in base64; throws when none is open. */
  libraryKey: () => string;
  query: ParrotLibraryQuery;
  /** Whether this account's songs are stored split (PAR-FMT-01). */
  splitOriginals: () => Promise<boolean>;
  hashFile: (uri: string) => Promise<string>;
  readRange: (uri: string, offset: number, length: number) => Promise<Uint8Array>;
  /** What stores pieces of one file, one after another. */
  openPieces: (placementId: string) => {
    /** Seal with the key and store; they resolve to the object's key. */
    storeRange: (range: FileRange, libraryKey: string, object: PieceObject) => Promise<string>;
    storeBytes: (bytes: Uint8Array, libraryKey: string, object: PieceObject) => Promise<string>;
    close: () => Promise<void>;
  };
  lightCopy: <T>(
    request: { uri: string; tagsBase64: string; bitrateKbps: number },
    signal: AbortSignal,
    use: (copy: { uri: string; sizeBytes: number; samples: number }) => Promise<T>
  ) => Promise<T>;
  /** The picture chosen in the review, by the id it was kept under; null when it is gone. */
  picture: (pictureId: string) => Promise<Uint8Array | null>;
  /** The matched album's picture, by the id the review kept. */
  cover: (coverId: string) => Promise<Uint8Array | null>;
  coverCopies: (picture: Uint8Array) => Promise<CoverCopies | null>;
  storeCover: (bytes: Uint8Array) => Promise<string>;
  /** Saves the ops as the account's next library; `rebase` runs again when another device published first. */
  publish: (what: string, signal: AbortSignal, rebase: (library: ParrotLibraryQuery) => Promise<ParrotLibraryOp[]>) => Promise<void>;
  genreIndex: () => ParrotGenreIndex | null;
  now: () => number;
  /** The encoder's name written in a light copy. */
  vendor: string;
  log: (event: string, detail: Record<string, unknown>) => void;
};

type Item = UploadItem<AddMusicMeta, AddMusicSent>;
type SentItem = Item & { sent: AddMusicSent };

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** With no library open a song is not at fault: the queue waits, as it does for a sign-in. */
export const classifyAddMusicError = (error: unknown): UploadFailure => (messageOf(error) === "LIBRARY_NOT_OPEN" ? "sign-in" : classifyUploadError(error));

const keyPrintOf = (libraryKey: string) => contentShortId("key", libraryKey);

/** `part` cut in pieces: the first of `first` bytes, the others of 1 MiB. */
const cut = (part: ParrotPayloadPart, first: number): ParrotPayloadPart[] => {
  const length = part.kind === "range" ? part.length : part.bytes.length;
  const pieces: ParrotPayloadPart[] = [];
  for (let at = 0; at < length; ) {
    const size = Math.min(at === 0 ? first : PARROT_PAYLOAD_PIECE_BYTES, length - at);
    pieces.push(part.kind === "range" ? { kind: "range", offset: part.offset + at, length: size } : { kind: "bytes", bytes: part.bytes.subarray(at, at + size) });
    at += size;
  }
  return pieces;
};
const pieceBytes = (piece: ParrotPayloadPart) => (piece.kind === "range" ? piece.length : piece.bytes.length);

const trackOfFile = async (query: ParrotLibraryQuery, fileId: string) =>
  (await query<{ trackId: string }>("SELECT track_id AS trackId FROM track_files WHERE id = ?", [fileId]))[0]?.trackId ?? null;
const hasLightCopy = async (query: ParrotLibraryQuery, trackId: string) =>
  (await query("SELECT 1 AS found FROM track_files WHERE track_id = ? AND light_copy = 1", [trackId])).length > 0;
const hasArtist = async (query: ParrotLibraryQuery, artistId: string) => (await query("SELECT 1 AS found FROM artists WHERE id = ?", [artistId])).length > 0;
const lacksCover = (album: HeldParrotAlbum | null) => !album?.coverObjectKey || !album.coverThumbObjectKey;

/** A picked song's tags and picture; only folders inside the picked one can name an artist or an album. */
export const readPickedSong = (readRange: AddMusicDeps["readRange"], file: PickedFile): Promise<ParrotTrackInfo> => {
  const folders = file.relativePath.split("/").slice(1, -1);
  return readParrotTrackInfoFrom({
    file: file.uri,
    fileName: file.name,
    source: { size: file.size, read: (offset, length) => readRange(file.uri, offset, length) },
    folder: folders.at(-1) ?? null,
    folderAbove: folders.at(-2) ?? null,
    lrc: null,
  });
};

export const createAddMusicHandlers = (deps: AddMusicDeps): UploadHandlers<AddMusicMeta, AddMusicSent> => {
  const { query, log } = deps;

  /** The song as confirmed in the review, its picture included. */
  const readSong = async ({ file, meta }: Item): Promise<ParrotTrackInfo> =>
    applyParrotImportEdit(await readPickedSong(deps.readRange, { ...file, relativePath: meta.relativePath }), meta.edit);

  const send = async (item: Item, { signal, part, progress }: UploadSendContext): Promise<AddMusicSent> => {
    const { uri, size } = item.file;
    // Read once: one file is never sealed with two keys.
    const libraryKey = deps.libraryKey();
    const keyPrint = keyPrintOf(libraryKey);
    const fileHash = await deps.hashFile(uri);
    // The picture is stored with the album, not kept with the song.
    const info: ParrotTrackInfo = { ...(await readSong(item)), cover: undefined, coverCrop: undefined };
    const { fileId, trackId } = parrotTrackIds({ ...info, fileHash });
    if (await trackOfFile(query, fileId)) return { info, fileHash, keyPrint, original: null, light: null };

    const work = new AbortController();
    const stop = () => work.abort();
    signal.addEventListener("abort", stop);
    if (signal.aborted) stop();

    let sentBytes = 0;
    /**
     * Stores one file's pieces, and the tags kept beside them when there are some; `declared` bytes are counted for each,
     * the tags last (STOR-USE-02). "named" in a part: pieces an earlier version sent have names of their own, and one song
     * is never stored under both.
     */
    const storeFile = async (
      file: { uri: string; hash: string; form: StoredForm },
      pieces: ParrotPayloadPart[],
      declared: number[],
      tags: Uint8Array | null = null
    ) => {
      const names = storedFileNames({ libraryKey: Buffer.from(libraryKey, "base64"), appId: "parrot", fileHash: file.hash });
      const objects = pieces.map((piece, idx) => ({ piece, name: `${idx}`, rawKey: names.piece(file.form, idx) }));
      if (tags) objects.push({ piece: { kind: "bytes", bytes: tags }, name: "tags", rawKey: names.tags });
      const keys = await inLanes(objects, {
        signal: work.signal,
        open: () => deps.openPieces(names.placementId),
        send: async (store, { piece, name, rawKey }, idx) => {
          const object = { rawKey, declaredBytes: declared[idx]! };
          const objectKey = await part(`${file.hash}/${keyPrint}/named/${file.form}/${name}`, () =>
            piece.kind === "range"
              ? store.storeRange({ uri: file.uri, offset: piece.offset, length: piece.length }, libraryKey, object)
              : store.storeBytes(piece.bytes, libraryKey, object)
          );
          sentBytes += pieceBytes(piece);
          progress(sentBytes);
          return objectKey;
        },
      });
      let sizeBytes = 0;
      const chunks = pieces.map((piece, idx): TrackFileChunkRow => {
        const plainOffset = sizeBytes;
        sizeBytes += pieceBytes(piece);
        return { idx, objectKey: keys[idx]!, plainOffset, plainSize: pieceBytes(piece) };
      });
      return { stored: { chunks, sizeBytes }, tagsObjectKey: tags ? keys.at(-1)! : null };
    };

    const storeOriginal = async (): Promise<ParrotStoredOriginal> => {
      const source = { size, read: (offset: number, length: number) => deps.readRange(uri, offset, length) };
      const split = (await deps.splitOriginals()) ? await splitParrotOriginalFrom(source, info.format.container) : null;
      if (split?.kind !== "split") {
        if (split) log("add_music.stored_whole", { fileId, reason: split.reason });
        const pieces = cut({ kind: "range", offset: 0, length: size }, TRACK_FILE_CHUNK_SIZE_BYTES);
        const { stored } = await storeFile({ uri, hash: fileHash, form: "whole" }, pieces, pieces.map(pieceBytes));
        return { ...stored, split: null };
      }
      const pieces = cut(split.payload, PARROT_FIRST_PAYLOAD_PIECE_BYTES);
      if (split.header.length > 0) pieces.unshift({ kind: "bytes", bytes: split.header });
      const tags = split.tags.groups.length > 0 ? new Uint8Array(Buffer.from(JSON.stringify(split.tags), "utf8")) : null;
      const declared = apportionDeclaredBytes(size, [...pieces.map(pieceBytes), ...(tags ? [tags.length] : [])]);
      const { stored, tagsObjectKey } = await storeFile({ uri, hash: fileHash, form: "split" }, pieces, declared, tags);
      return { ...stored, split: { headerBytes: split.header.length, sourceSizeBytes: size, tagsObjectKey } };
    };

    /** The light copy (PAR-FMT-02), made while the original goes out and sent after it. */
    const storeLight = async (original: Promise<ParrotStoredOriginal>): Promise<StoredCopy | null> => {
      if ((info.durationMs ?? 0) > PARROT_LIGHT_COPY.autoMaxDurationMs || (await hasLightCopy(query, trackId))) return null;
      const tagsBase64 = Buffer.from(opusTags(deps.vendor, parrotOpusComments(parrotCopyTagsOf(info)))).toString("base64");
      let sending = false;
      try {
        return await deps.lightCopy({ uri, tagsBase64, bitrateKbps: PARROT_LIGHT_COPY.bitrateKbps }, work.signal, async (copy) => {
          await original;
          sending = true;
          const file = { uri: copy.uri, hash: await deps.hashFile(copy.uri), form: "whole" as const };
          const pieces = cut({ kind: "range", offset: 0, length: copy.sizeBytes }, TRACK_FILE_CHUNK_SIZE_BYTES);
          const { stored } = await storeFile(file, pieces, pieces.map(pieceBytes));
          return { fileId: parrotLightFileId(fileId), ...stored };
        });
      } catch (error) {
        if (sending || work.signal.aborted) throw error;
        // The song is worth more than its copy: a computer makes the missing one later.
        log("add_music.no_light_copy", { fileId, message: messageOf(error) });
        return null;
      }
    };

    try {
      const original = storeOriginal();
      original.catch(stop);
      const [stored, light] = await Promise.allSettled([original, storeLight(original)]);
      if (stored.status === "rejected") throw stored.reason;
      if (light.status === "rejected") throw light.reason;
      return { info, fileHash, keyPrint, original: stored.value, light: light.value };
    } finally {
      signal.removeEventListener("abort", stop);
    }
  };

  /** Covers stored for an album whose library entry is not saved yet, so a publish tried again does not store them twice. */
  const storedCovers = new Map<string, { keys: CoverKeys; at: number }>();
  const emptyCoverIds = new Set<string>();

  const coverFrom = async (picture: Uint8Array, album: HeldParrotAlbum | null): Promise<CoverKeys | null> => {
    const problem = pictureSizeProblem(picture);
    if (problem) {
      log("add_music.cover_not_used", { problem });
      return null;
    }
    const copies = await deps.coverCopies(picture);
    // A held cover with no small copy is replaced only by a picture large enough to have one.
    if (!copies || (album?.coverObjectKey && !copies.thumb)) return null;
    return { coverObjectKey: await deps.storeCover(copies.large), coverThumbObjectKey: copies.thumb ? await deps.storeCover(copies.thumb) : null };
  };

  /** The first usable picture among an album's songs: the one chosen in the review, else the matched album's, else the one in the file (PAR-META-04). */
  const findCover = async (songs: SentItem[], album: HeldParrotAlbum | null): Promise<CoverKeys | null> => {
    for (const song of songs) {
      const { coverId, coverPicture } = song.meta.edit;
      const sources = [
        async () => {
          const picture = coverPicture ? await deps.picture(coverPicture) : null;
          return picture ? coverFrom(picture, album) : null;
        },
        async () => {
          if (!coverId || emptyCoverIds.has(coverId)) return null;
          // A metadata service out of reach costs the album this picture, never the song.
          const picture = await deps.cover(coverId).catch((error: unknown) => {
            log("add_music.cover_lookup_failed", { coverId, message: messageOf(error) });
            return "failed" as const;
          });
          if (picture === "failed") return null;
          const keys = picture && (await coverFrom(picture, album));
          if (!keys) emptyCoverIds.add(coverId);
          return keys;
        },
        async () => {
          const picture = (await readSong(song)).cover?.bytes;
          return picture ? coverFrom(picture, album) : null;
        },
      ];
      for (const source of sources) {
        try {
          const keys = await source();
          if (keys) return keys;
        } catch (error) {
          if (classifyAddMusicError(error) !== "file") throw error;
          log("add_music.cover_failed", { id: song.id, message: messageOf(error) });
        }
      }
    }
    return null;
  };

  /** Artists an import created: a matched name may still replace the one its first song gave them (PAR-META-31). */
  const createdArtists = new Set<string>();

  const publish = async (items: SentItem[], signal: AbortSignal) => {
    const keyPrint = keyPrintOf(deps.libraryKey());
    if (items.some(({ sent }) => sent.keyPrint !== keyPrint)) throw new UploadRestartError("the library key changed since the song was sent");

    const songs = items.map((item) => ({ item, ids: parrotTrackIds({ ...item.sent.info, fileHash: item.sent.fileHash }) }));
    const covers = new Map<string, CoverKeys>();
    for (const albumId of new Set(songs.map(({ ids }) => ids.albumId))) {
      signal.throwIfAborted();
      const album = await heldParrotAlbum(query, albumId);
      if (!lacksCover(album)) continue;
      const memo = storedCovers.get(`${keyPrint}/${albumId}`);
      const keys =
        memo && deps.now() - memo.at < UPLOAD_RECHECK_AFTER_MS
          ? memo.keys
          : await findCover(
              songs.filter(({ ids }) => ids.albumId === albumId).map(({ item }) => item),
              album
            );
      if (!keys) continue;
      covers.set(albumId, keys);
      if (keys !== memo?.keys) storedCovers.set(`${keyPrint}/${albumId}`, { keys, at: deps.now() });
    }

    let newArtists = new Set<string>();
    await deps.publish(`adding ${items.length} song(s) from this phone`, signal, async (library) => {
      const now = deps.now();
      const meta = () => ({ id: crypto.randomUUID(), createdAt: new Date(now).toISOString() });
      const ops: ParrotLibraryOp[] = [];
      const files = new Set<string>();
      const lightCopies = new Set<string>();
      const fresh = new Set<string>();
      const addLight = async (trackId: string, light: StoredCopy | null) => {
        if (!light || lightCopies.has(trackId) || (await hasLightCopy(library, trackId))) return;
        lightCopies.add(trackId);
        ops.push(buildParrotLightCopyOp({ trackId, ...light, now }));
      };
      for (const { item, ids } of songs) {
        const { info, fileHash, original, light } = item.sent;
        // The same file picked twice adds one song.
        if (files.has(ids.fileId)) continue;
        files.add(ids.fileId);
        const album = await heldParrotAlbum(library, ids.albumId);
        const cover = lacksCover(album) ? (covers.get(ids.albumId) ?? null) : null;
        const heldTrackId = await trackOfFile(library, ids.fileId);
        if (heldTrackId) {
          const tracklist = parseParrotTracklist(album?.tracklistJson) ?? info.tracklist ?? null;
          if (album && (cover || (!album.tracklistJson && tracklist))) ops.push(createParrotOp("album.upsert", { ...parrotAlbumPayload(album), ...cover, tracklist }, meta()));
          if (info.lyrics?.user) ops.push(parrotFileLyricsOp(heldTrackId, info.lyrics, now, meta()));
          await addLight(heldTrackId, light);
          continue;
        }
        if (!original) throw new UploadRestartError("the song was removed from the library since it was found there");
        for (const artistId of new Set([ids.artistId, ids.albumArtistId])) {
          if (createdArtists.has(`${item.batchId}/${artistId}`) || !(await hasArtist(library, artistId))) fresh.add(`${item.batchId}/${artistId}`);
        }
        ops.push(
          ...buildParrotTrackOps({
            info,
            fileHash,
            ...original,
            now,
            newArtist: (artistId) => fresh.has(`${item.batchId}/${artistId}`),
            genreIndex: deps.genreIndex(),
            cover,
          })
        );
        await addLight(ids.trackId, light);
      }
      newArtists = fresh;
      return ops;
    });
    for (const artist of newArtists) createdArtists.add(artist);
    for (const albumId of covers.keys()) storedCovers.delete(`${keyPrint}/${albumId}`);
    const hashes = items.map(({ sent }) => sent.fileHash);
    return { alreadyThere: items.filter(({ sent }, at) => !sent.original || hashes.indexOf(sent.fileHash) < at).map(({ id }) => id) };
  };

  return { send, publish };
};

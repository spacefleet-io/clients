// The phone's side of `addMusic.ts` and `addMusicReview.ts` (PAR-UP-17): the native file reader, sealer and encoder,
// the open library and the account's storage. Kept apart so the library loads without the native upload and audio modules.
import { Buffer } from "buffer";
import { Platform } from "react-native";
import { withOpusCopy } from "@space/mobile-audio-playback";
import { scopeLogger } from "@space/mobile-shell/logger";
import { hashFile, readFileRange, releaseFile, withSealedRange, type PickedFile, type UploadQueue } from "@space/mobile-upload";
import { parrotImportLibraryAlbums } from "@space/parrot-core";
import { getAccountStorage, getBillingStatus, getSubscription, makeAutoScaleRoom } from "@space/shared/api";
import { getClientIdentity } from "@space/shared/appVersion";
import { createAddMusicHandlers, type AddMusicMeta, type AddMusicSent } from "./addMusic";
import { phoneAddMusicPictures } from "./addMusicPictures";
import { openAddMusicReview } from "./addMusicReview";
import { phoneCoverCopies } from "./coverCopies";
import { phoneGenreIndex } from "./genreIndex";
import { keepImportedLyrics, libraryQuery, libraryToken, openLibraryKey, publishSongOps, splitsOriginals, storeSealedCopy, uploadSongPiece } from "./library";
import { lookupClient } from "./lookup";
import { sealSfv1 } from "@space/mobile-shell/media-seal";
import { phoneSongStartHold } from "./songStart";

const log = scopeLogger("add-music");
/** Uploads give way to a song starting (PAR-UP-15). */
const whenFree = () => phoneSongStartHold.whenFree("add_music");

export const phoneAddMusicHandlers = ({ userId }: { userId: string }) =>
  createAddMusicHandlers({
    userId,
    libraryKey: openLibraryKey,
    query: libraryQuery,
    splitOriginals: splitsOriginals,
    hashFile,
    readRange: readFileRange,
    storeRange: async (range, libraryKey, { rawKey, ...object }) => {
      await whenFree();
      return withSealedRange(range, libraryKey, (sealed) => uploadSongPiece(rawKey, sealed, object));
    },
    storeBytes: async (bytes, libraryKey, { rawKey, ...object }) => {
      await whenFree();
      return uploadSongPiece(rawKey, sealSfv1(libraryKey, bytes), object);
    },
    lightCopy: withOpusCopy,
    cover: async (coverId) => {
      const { cover } = await (await lookupClient()).musicCover(coverId, 1200);
      return cover ? new Uint8Array(Buffer.from(cover.base64, "base64")) : null;
    },
    picture: phoneAddMusicPictures(userId).read,
    coverCopies: phoneCoverCopies,
    storeCover: storeSealedCopy,
    publish: (what, signal, rebase) => publishSongOps({ what, signal, rebase }),
    genreIndex: phoneGenreIndex,
    now: Date.now,
    vendor: `Parrot ${getClientIdentity()?.version ?? ""} (${Platform.OS === "ios" ? "Apple" : "Android"} Opus)`,
    log: (event, detail) => log.info(event, detail),
  });

const signedInToken = () => {
  const token = libraryToken();
  if (!token) throw new Error("LIBRARY_NOT_OPEN");
  return token;
};

/** Opens the review of files the user picked or shared, for the account whose `queue` is open. */
export const openPhoneAddMusicReview = (
  picked: readonly PickedFile[],
  { userId, queue }: { userId: string; queue: UploadQueue<AddMusicMeta, AddMusicSent> },
  options: Parameters<typeof openAddMusicReview>[2]
) =>
  openAddMusicReview(
    picked,
    {
      readRange: readFileRange,
      releaseFile,
      queue,
      client: lookupClient,
      libraryAlbums: () => parrotImportLibraryAlbums(libraryQuery),
      keepPicture: phoneAddMusicPictures(userId).keep,
      quota: {
        storage: async () => getAccountStorage(signedInToken()),
        billingPeriod: async () => (await getSubscription(signedInToken())).billingPeriod,
        autoScale: async () => (await getBillingStatus(signedInToken())).autoScale,
      },
      makeAutoScaleRoom: async (bytes) => makeAutoScaleRoom(signedInToken(), bytes),
      keepLibraryLyrics: keepImportedLyrics,
      // These lines name songs, albums and files: they stay on the phone, out of the feedback log and the report trail (REL-LOG-06).
      log: (line) => console.log(line),
      note: (line) => log.info(line),
      fail: (line) => log.warn(line),
    },
    options
  );

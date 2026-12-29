// The phone's side of `addMusic.ts` (PAR-UP-17): the native file reader, sealer and encoder, the open library and the
// account's storage. Kept apart so the library loads without the native upload and audio modules.
import { Buffer } from "buffer";
import { Platform } from "react-native";
import { withOpusCopy } from "@space/mobile-audio-playback";
import { scopeLogger } from "@space/mobile-shell/logger";
import { hashFile, readFileRange, withSealedRange } from "@space/mobile-upload";
import { getClientIdentity } from "@space/shared/appVersion";
import { createAddMusicHandlers } from "./addMusic";
import { phoneCoverCopies } from "./coverCopies";
import { phoneGenreIndex } from "./genreIndex";
import { libraryQuery, openLibraryKey, publishSongOps, splitsOriginals, storeSealedCopy, uploadSongPiece } from "./library";
import { lookupClient } from "./lookup";
import { sealSfv1 } from "./sfv1";
import { phoneSongStartHold } from "./songStart";

const log = scopeLogger("add-music");
/** Uploads give way to a song starting (PAR-UP-15). */
const whenFree = () => phoneSongStartHold.whenFree("add_music");

/** `saved` gets each published library version. */
export const phoneAddMusicHandlers = ({ userId, saved }: { userId: string; saved: (version: number) => void }) =>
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
    coverCopies: phoneCoverCopies,
    storeCover: storeSealedCopy,
    publish: (what, signal, rebase) => publishSongOps({ what, signal, saved, rebase }),
    genreIndex: phoneGenreIndex,
    now: Date.now,
    vendor: `Parrot ${getClientIdentity()?.version ?? ""} (${Platform.OS === "ios" ? "Apple" : "Android"} Opus)`,
    log: (event, detail) => log.info(event, detail),
  });

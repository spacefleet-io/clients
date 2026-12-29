// The pictures the import review can make an album's cover (PAR-UP-08, PAR-UP-17): those built into the picked songs and
// those the user picks. Kept in files, not in memory, for the review to show and for the songs still being sent after
// it, also once the app was closed. One folder per account: another account's imports stay on the phone too.
import { Image } from "react-native";
import { Buffer } from "buffer";
import RNFS from "react-native-fs";
import crypto from "react-native-quick-crypto";
import ImageResizer from "@bam.tech/react-native-image-resizer";
import { COVER_THUMB_WIDTH } from "@space/shared/coverPicture";
import type { ParrotReviewSessionDeps } from "@space/parrot-ingest/review-session";

// Built at each use: the iPhone moves the app's folder at an update.
const dirOf = (userId: string) => `${RNFS.DocumentDirectoryPath}/add-music-pictures/${userId}`;

const unlink = (path: string) => RNFS.unlink(path).catch(() => undefined);

/** Takes an account's pictures away, once no review and no import needs them. */
export const clearAddMusicPictures = async (userId: string): Promise<void> => {
  if (await RNFS.exists(dirOf(userId))) await RNFS.unlink(dirOf(userId));
};

/** One account's pictures: `<sha256>` as given, `<sha256>.jpg` the small copy the review shows. */
export const phoneAddMusicPictures = (userId: string) => {
  /** Albums read their pictures at once and often carry the same one: it is written once. */
  const keeping = new Map<string, ReturnType<ParrotReviewSessionDeps["keepPicture"]>>();

  const write = async (id: string, bytes: Uint8Array) => {
    const dir = dirOf(userId);
    const path = `${dir}/${id}`;
    await RNFS.mkdir(dir);
    await RNFS.writeFile(path, Buffer.from(bytes).toString("base64"), "base64");
    try {
      const { width, height } = await Image.getSize(`file://${path}`);
      const small = await ImageResizer.createResizedImage(`file://${path}`, COVER_THUMB_WIDTH, COVER_THUMB_WIDTH, "JPEG", 85, 0, dir, false, {
        mode: "contain",
        onlyScaleDown: true,
      });
      await unlink(`${path}.jpg`);
      await RNFS.moveFile(small.path, `${path}.jpg`);
      return { id, data: `file://${path}.jpg`, width, height };
    } catch {
      // Not a picture this phone can open.
      await unlink(path);
      return null;
    }
  };

  return {
    keep: ({ bytes }: { bytes: Uint8Array }) => {
      const id = crypto.createHash("sha256").update(Buffer.from(bytes)).digest("hex") as string;
      let kept = keeping.get(id);
      if (!kept) {
        kept = write(id, bytes);
        kept.catch(() => keeping.delete(id));
        keeping.set(id, kept);
      }
      return kept;
    },
    /** The picture as it was given; null when it is gone. */
    read: async (id: string): Promise<Uint8Array | null> => {
      const path = `${dirOf(userId)}/${id}`;
      return (await RNFS.exists(path)) ? new Uint8Array(Buffer.from(await RNFS.readFile(path, "base64"), "base64")) : null;
    },
  };
};

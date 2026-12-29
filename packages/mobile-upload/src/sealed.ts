// The apps typecheck this file from source, so it brings its ambient declaration along.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./declarations.d.ts" />
import { sfv1PadCapBytes } from "@space/media-crypto/format";
import type { TunnelUploadSource } from "@space/shared/storageTunnel";
import BlobManager from "react-native/Libraries/Blob/BlobManager";
import { native, readSealed } from "./native";

export type FileRange = { uri: string; offset: number; length: number };

/**
 * Seals one range of a file with the library key and hands it to `upload` as a payload for `uploadStorageObjectViaTunnel`.
 * Neither the plain nor the sealed bytes enter JS, and the sealed ones are freed when `upload` ends.
 */
export const withSealedRange = async <T>(
  { uri, offset, length }: FileRange,
  libraryKeyBase64: string,
  upload: (source: TunnelUploadSource) => Promise<T>
): Promise<T> => {
  const { handle, size } = await native().sealRange(uri, offset, length, sfv1PadCapBytes(length), libraryKeyBase64);
  try {
    return await upload({
      byteLength: size,
      read: (from, count) => readSealed(handle, from, count),
      buildWsMessage: async (frame) => {
        const built = await native().buildUploadFrame(handle, frame.offset, frame.length, frame.uploadId, frame.seq);
        const message = BlobManager.createFromOptions({ blobId: built.blobId, offset: 0, size: built.size });
        return { message, release: () => message.close() };
      },
    });
  } finally {
    native().freeSealed(handle);
  }
};

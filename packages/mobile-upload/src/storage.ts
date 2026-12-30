// Storing what a phone sealed in the user's own storage. No native code: an app's library loads this without the
// upload module.
import { encryptBytesToBytes } from "@space/mobile-shell/libraryEnvelope";
import { uploadStorageObjectViaTunnel } from "@space/shared/api";
import type { TunnelUploadSource } from "@space/shared/storageTunnel";

/** Who sends: the open session's token and the app's client version ("dodo-mobile"). */
export type StorageSender = { token: string; clientVersion: string };

/** `declaredBytes` is what the piece counts for in the account's storage (STOR-USE-02). */
export type SealedPieceOptions = { placementId: string; declaredBytes: number };

/** Stores one sealed piece of a file; resolves to the key it is kept under. */
export const storeSealedPiece = (
  { token, clientVersion }: StorageSender,
  rawKey: string,
  sealed: Uint8Array | TunnelUploadSource,
  { placementId, declaredBytes }: SealedPieceOptions
): Promise<string> =>
  uploadStorageObjectViaTunnel(token, rawKey, sealed, {
    objectNamespace: "media",
    contentType: "application/octet-stream",
    clientType: "mobile",
    clientVersion,
    placementId,
    counting: { role: "source", declaredBytes },
  });

/** Seals one picture with the library key and stores it under `assets/<id>`; resolves to the key it is kept under. */
export const storeSealedPicture = async (
  { token, clientVersion }: StorageSender,
  libraryKey: string,
  { id, bytes, beforeSend }: { id: string; bytes: Uint8Array; beforeSend?: () => Promise<void> }
): Promise<string> => {
  const sealed = await encryptBytesToBytes(libraryKey, bytes);
  await beforeSend?.();
  return uploadStorageObjectViaTunnel(token, `assets/${id}`, sealed, {
    objectNamespace: "library",
    contentType: "application/octet-stream",
    clientType: "mobile",
    clientVersion,
    counting: { role: "artwork" },
  });
};

// Storing what a phone sealed in the user's own storage. No native code: an app's library loads this without the
// upload module.
import { encryptBytesToBytes } from "@space/mobile-shell/libraryEnvelope";
import { openStorageUploadSession, uploadStorageObjectViaTunnel } from "@space/shared/api";
import type { TunnelUploadSource } from "@space/shared/storageTunnel";

/** Who sends: the open session's token and the app's client version ("dodo-mobile"). */
export type StorageSender = { token: string; clientVersion: string };

/** `declaredBytes` is what the piece counts for in the account's storage (STOR-USE-02). */
export type PieceObject = { rawKey: string; declaredBytes: number };

/** Stores one sealed piece on a storage session of its own; resolves to the key it is kept under. */
export const storeSealedPiece = (
  { token, clientVersion }: StorageSender,
  rawKey: string,
  sealed: Uint8Array | TunnelUploadSource,
  { placementId, declaredBytes }: { placementId: string; declaredBytes: number }
): Promise<string> =>
  uploadStorageObjectViaTunnel(token, rawKey, sealed, {
    objectNamespace: "media",
    contentType: "application/octet-stream",
    clientType: "mobile",
    clientVersion,
    placementId,
    counting: { role: "source", declaredBytes },
  });

export type SealedPieceStore = {
  /** Stores one sealed piece; resolves to the key it is kept under. Pieces go one after another. */
  store: (object: PieceObject, sealed: Uint8Array | TunnelUploadSource) => Promise<string>;
  close: () => Promise<void>;
};

/** Stores pieces of one placement over one storage session, opened with the first piece (STOR-REUSE-01). */
export const openSealedPieceStore = ({ token, clientVersion }: StorageSender, placementId: string): SealedPieceStore => {
  const session = openStorageUploadSession(token, { placementId, clientType: "mobile", clientVersion });
  return {
    store: ({ rawKey, declaredBytes }, sealed) =>
      session.upload(rawKey, sealed, {
        objectNamespace: "media",
        contentType: "application/octet-stream",
        counting: { role: "source", declaredBytes },
      }),
    close: () => session.close(),
  };
};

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

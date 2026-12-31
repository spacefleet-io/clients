import { decryptMediaObject } from "@space/media-crypto";
import { openStorageDownloadSession } from "@space/library-db-runtime/api";
import { cachedChunkLoader, type ParrotChunkLoader } from "@space/parrot-core";
import { createDownloadLanes } from "@space/shared/downloadLanes";
import { PARROT_APP_ID } from "./importer";

/**
 * Downloads and decrypts chunks on Node (the desktop's player), through the shared chunk cache of
 * `@space/parrot-core` (recent chunks kept up to `maxBytes`, one download per chunk in flight). A chunk kept on the
 * computer (`readKept`, PAR-OFFL-03) is read from disk instead, so a kept song plays with no connection.
 *
 * The chunks of one stored file share a few reused tunnel sessions (PAR-PLAY-08, `@space/shared/downloadLanes`), so a
 * song whose index sits at its end (13 MB of `moov` behind the audio) arrives in a few seconds instead of one ~0.9 s
 * session per 1 MiB chunk.
 */
export const createParrotChunkLoader = (input: {
  token: () => string;
  libraryKeyBase64: () => string;
  /** The profile the playback is for (STOR-BW-11): the account's main profile. The gateway refuses a playback without it. */
  profileId: () => Promise<string | null>;
  clientType: string;
  maxBytes?: number;
  openSession?: typeof openStorageDownloadSession;
  /** A kept chunk's sealed bytes, or null when it is not kept here. */
  readKept?: (objectKey: string) => Promise<Uint8Array | null>;
  log?: (message: string) => void;
  /** Each chunk downloaded (not read from disk): its sealed size and how long it took, to measure the connection (PAR-PLAY-02). */
  onDownloaded?: (bytes: number, ms: number) => void;
}): ParrotChunkLoader & { clear: () => void } => {
  const openSession = input.openSession ?? openStorageDownloadSession;
  const lanes = createDownloadLanes({
    openSession: (token, session) => openSession(token, { ...session, clientType: input.clientType }, PARROT_APP_ID),
    log: (line) => input.log?.(`[parrot-chunks] ${line}`),
  });

  const download = async (objectKey: string) => {
    const token = input.token();
    const profileId = await input.profileId();
    const started = performance.now();
    const sealed = await lanes.download(token, objectKey, profileId);
    input.onDownloaded?.(sealed.length, performance.now() - started);
    return sealed;
  };

  const load = cachedChunkLoader({
    maxBytes: input.maxBytes,
    log: input.log,
    open: async (chunk) => {
      const sealed = (await input.readKept?.(chunk.objectKey)) ?? (await download(chunk.objectKey));
      return new Uint8Array(decryptMediaObject(sealed, input.libraryKeyBase64()));
    },
  });
  const clearCache = load.clear;
  load.clear = () => {
    clearCache();
    lanes.clear();
  };
  return load;
};

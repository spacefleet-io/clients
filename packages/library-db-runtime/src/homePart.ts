/**
 * The desktop runtime's writer of the Home part (LIB-FMT-15): every full save also stores the same library without its
 * heavy rows, so a device that has nothing yet shows Home after a small download. Built in memory from the image being
 * saved: no second plaintext copy on disk.
 */
import { homePartStatements, uploadHomePartWith, type HomePartUpload } from "@space/library-db-definition/homePart";
import { encryptBytesToBytes } from "./crypto";
import { openDatabaseImage } from "./db";
import { scopeLogger } from "./logger";
import { nodeDeflateCodec } from "./payloadCodec";
import { hashBytes, uploadChunks } from "./snapshotTransport";

const logger = scopeLogger("library-home-part");

/** The Home part of a whole library image, as SQLite bytes carrying the part marker. */
export const buildHomePartBytes = (wholeBytes: Uint8Array): Uint8Array => {
  const db = openDatabaseImage(wholeBytes);
  try {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[];
    for (const statement of homePartStatements(tables.map((table) => table.name))) db.exec(statement);
    return db.serialize();
  } finally {
    db.close();
  }
};

/**
 * Stores the Home part of the library being saved as `snapshotId`. A part that cannot be built or uploaded never
 * stops the save: the version is then saved without one, and its readers wait for the whole library as before.
 */
export const storeHomePart = async (
  token: string,
  keyBase64: string,
  wholeBytes: Uint8Array,
  snapshotId: string
): Promise<HomePartUpload | undefined> => {
  const startedAt = Date.now();
  try {
    const partBytes = buildHomePartBytes(wholeBytes);
    const builtMs = Date.now() - startedAt;
    const { manifest, chunkRefs, sealedBytes } = await uploadHomePartWith(partBytes, snapshotId, {
      seal: (plaintext) => encryptBytesToBytes(keyBase64, plaintext),
      codec: nodeDeflateCodec,
      sha256Hex: hashBytes,
      uploadChunk: (objectKey, data) =>
        uploadChunks(token, [{ hash: objectKey.slice(objectKey.lastIndexOf("/") + 1), size: data.length, data }]),
    });
    logger.info(
      {
        snapshotId,
        wholeBytes: wholeBytes.length,
        partBytes: partBytes.length,
        sealedBytes,
        chunks: chunkRefs.length,
        builtMs,
        durationMs: Date.now() - startedAt,
      },
      "library.home_part.stored"
    );
    return { manifest, chunkRefs };
  } catch (error) {
    logger.warn(
      { snapshotId, durationMs: Date.now() - startedAt, error: error instanceof Error ? error.message : String(error) },
      "library.home_part.store_failed: saving the library without it"
    );
    return undefined;
  }
};

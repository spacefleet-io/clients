/**
 * The phone's and TV's writer of the Home part (LIB-FMT-15): every full save also stores the same library without its
 * heavy rows, so a device that has nothing yet shows Home after a small download. Hashing, sealing and uploading run
 * natively, as for the whole library (LIB-SYNC-14).
 */
import { Buffer } from "buffer";
import RNFS from "react-native-fs";
import type { SQLiteDatabase } from "react-native-sqlite-storage";
import { buildHomePartManifest, homePartStatements, type HomePartUpload } from "@space/library-db-definition/homePart";
import { encryptSnapshotFile } from "../../native/LibrarySync";
import { encryptBytesToBytes } from "../crypto";
import { getSnapshotDbPath } from "../libraryStorage";
import { buildChunkIndexFromFile, encodeUtf8, hashDbFile } from "./snapshot";
import { queryAll } from "./sqlRows";
import { CHUNK_SIZE_BYTES, uploadChunksFromFile } from "./transport";

/**
 * Stores the Home part of the library being saved as `snapshotId`. `snapshotDb` is the open combined copy the whole
 * library was just sealed from; it BECOMES the part, so the caller must drop it afterwards. A part that cannot be built
 * or uploaded never stops the save: the version is then saved without one, and its readers wait for the whole library.
 */
export const storeHomePart = async (
  token: string,
  keyBase64: string,
  snapshotDb: SQLiteDatabase,
  snapshotId: string
): Promise<HomePartUpload | undefined> => {
  const startedAt = Date.now();
  const sealedPath = `${RNFS.CachesDirectoryPath}/library-home-part-${snapshotId}.blob`;
  try {
    const tables = await queryAll<{ name: string }>(snapshotDb, "SELECT name FROM sqlite_master WHERE type = 'table';");
    for (const statement of homePartStatements(tables.map((table) => table.name))) await snapshotDb.executeSql(statement);
    const builtMs = Date.now() - startedAt;
    const partPath = getSnapshotDbPath();
    await encryptSnapshotFile(partPath, keyBase64, sealedPath);
    const db = await hashDbFile(partPath);
    const { totalSize, chunks } = await buildChunkIndexFromFile(sealedPath);
    await uploadChunksFromFile(token, sealedPath, chunks);
    const manifest = buildHomePartManifest({
      snapshotId,
      dbSizeBytes: db.sizeBytes,
      dbHash: db.hash,
      chunkSizeBytes: CHUNK_SIZE_BYTES,
      chunks,
    });
    const sealedManifest = await encryptBytesToBytes(keyBase64, encodeUtf8(JSON.stringify(manifest)));
    console.warn(
      "library.home_part.stored",
      JSON.stringify({
        snapshotId,
        partBytes: db.sizeBytes,
        sealedBytes: totalSize,
        chunks: chunks.length,
        builtMs,
        durationMs: Date.now() - startedAt,
      })
    );
    return { manifest: Buffer.from(sealedManifest).toString("base64"), chunkRefs: chunks.map((chunk) => chunk.hash) };
  } catch (error) {
    console.warn(
      "library.home_part.store_failed",
      JSON.stringify({
        snapshotId,
        durationMs: Date.now() - startedAt,
        error: error instanceof Error ? error.message : String(error),
      })
    );
    return undefined;
  } finally {
    await RNFS.unlink(sealedPath).catch(() => undefined);
  }
};

import type { LibraryOp } from "@space/shared/libraryOps";
import type { LibraryOpsResponse } from "@space/shared/contracts/library";
import { decryptLibraryPayload } from "./payloadCodec";
import { downloadObjectViaDedicatedSession } from "./snapshotTransport";

const CONCURRENCY = 4;

/** Downloads (when the server did not inline them) and opens a list of library changes, in order. */
export const openLibraryOpEntries = async (
  token: string,
  keyBase64: string,
  entries: LibraryOpsResponse["ops"]
): Promise<LibraryOp[]> => {
  const ops: LibraryOp[] = [];
  for (let i = 0; i < entries.length; i += CONCURRENCY) {
    const batch = entries.slice(i, i + CONCURRENCY);
    const results = await Promise.all(
      batch.map(async (entry) => {
        // Prefer the inline ciphertext shipped by the API (postgres copy) so
        // we don't depend on gateway storage having the blob. Tunnel download remains
        // the fallback when older API versions omit the inline field.
        const inlineCiphertext = entry.payloadCiphertext;
        const payload = inlineCiphertext
          ? new Uint8Array(Buffer.from(inlineCiphertext, "base64"))
          : await downloadObjectViaDedicatedSession(token, entry.objectKey);
        const decrypted = await decryptLibraryPayload(keyBase64, payload).catch(() => {
          throw new Error("DECRYPT_FAILED");
        });
        return JSON.parse(new TextDecoder().decode(decrypted)) as LibraryOp;
      })
    );
    ops.push(...results);
  }
  return ops;
};

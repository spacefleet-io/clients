/**
 * The names a file's pieces are stored under (PRIV-SRV-06). The server sees them, so they are made with a key derived
 * from the library key: the same file gets the same names on every device of an account, and nothing in a name tells
 * which file it is, that another account holds it too, or which piece it is. Readers use the names the library holds
 * and never compute them again. Computer and phone share this code; `test-vectors/stored-names.json` pins it.
 */
import { hkdf } from "@noble/hashes/hkdf.js";
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

/** How a file was cut before it was sealed: the same piece number holds other bytes in the other form. */
export type StoredForm = "whole" | "split";

export type StoredFileNames = {
  placementId: string;
  piece: (form: StoredForm, idx: number) => string;
  /** The object that holds a split song's own tags (PAR-FMT-01). */
  tags: string;
};

/** The first 16 bytes of an HMAC-SHA256 over the parts joined by NUL, written as a UUID. */
const keyedName = (key: Uint8Array, ...parts: Array<string | number>): string =>
  bytesToHex(hmac(sha256, key, utf8ToBytes(parts.join("\u0000"))).subarray(0, 16)).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");

/** The names of the file whose content has the hash `fileHash`. */
export const storedFileNames = (input: { libraryKey: Uint8Array; appId: string; fileHash: string }): StoredFileNames => {
  const { libraryKey, appId, fileHash } = input;
  if (libraryKey.length !== 32) throw new Error(`library key must be 32 bytes, got ${libraryKey.length}`);
  const key = hkdf(sha256, libraryKey, utf8ToBytes("sf-stored-names"), utf8ToBytes(`sf-stored-names:${appId}`), 32);
  return {
    placementId: keyedName(key, "placement", fileHash),
    piece: (form, idx) => keyedName(key, "piece", fileHash, form, idx),
    tags: keyedName(key, "tags", fileHash),
  };
};

/**
 * The names of the pieces one conversion attempt stores beside the ones they replace, and the folder a move stores them
 * in. `attempt` is random and known only to the device, so a resumed attempt finds its names again and the server
 * learns nothing from them.
 */
export const convertedNames = (attempt: string) => {
  const key = utf8ToBytes(attempt);
  return {
    placementId: keyedName(key, "placement"),
    piece: (idx: number): string => keyedName(key, "piece", idx),
    tags: keyedName(key, "tags"),
  };
};

/** Whether `objectKey` is in a folder named from the file's own hash, as Parrot stored songs before PRIV-SRV-06. */
export const isRecognisableStoredKey = (objectKey: string): boolean => objectKey.startsWith(RECOGNISABLE_PREFIX);
export const RECOGNISABLE_PREFIX = "media/parrot-";

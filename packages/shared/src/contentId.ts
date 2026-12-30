/**
 * Library ids made from what a thing is (its names, its file's content), so the same file imported again, on any
 * device, lands on the same rows. Pure JS SHA-256: the phone computes the same ids as the desktop.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

/** `prefix-` + the first 24 hex digits of SHA-256 over the parts joined by NUL. */
export const contentShortId = (prefix: string, ...parts: Array<string | number>): string =>
  `${prefix}-${bytesToHex(sha256(utf8ToBytes(parts.map(String).join("\u0000")))).slice(0, 24)}`;

/** One imported file = one placement (one silo), stable per app, account and file so a re-run resumes. */
export const contentPlacementId = (appId: string, userId: string, fileHash: string): string =>
  `${appId}-${bytesToHex(sha256(utf8ToBytes(`${userId}:${fileHash}`))).slice(0, 32)}`;

/** One hash for a thing made of several files: the same whatever their order and their names. */
export const contentSetHash = (prefix: string, fileHashes: readonly string[]): string =>
  bytesToHex(sha256(utf8ToBytes([prefix, ...[...fileHashes].sort()].join("\u0000"))));

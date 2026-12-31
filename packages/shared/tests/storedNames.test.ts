/**
 * @test-id SHARED-STORED-NAMES-001
 * @req PRIV-SRV-06
 * @level unit
 * @why The server sees the names of stored objects. Every device of an account must make the same names for a file, and
 *      the server must learn nothing from them. The vectors fix the scheme: a change would store a resumed file twice.
 * @covers packages/shared/src/storedNames.ts
 */
import { createHash, createHmac, hkdfSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildMediaObjectKey } from "../src/storagePlacement";
import { convertedNames, isRecognisableStoredKey, storedFileNames } from "../src/storedNames";
import vectors from "../test-vectors/stored-names.json";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const uuidOf = (key: Uint8Array | string, parts: string[]) =>
  createHmac("sha256", key).update(parts.join("\0")).digest("hex").slice(0, 32).replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, "$1-$2-$3-$4-$5");
const keyA = Buffer.alloc(32, 1);
const hash = "ab".repeat(32);
const allNames = (libraryKey: Uint8Array, appId: string, fileHash: string) => {
  const { placementId, piece, tags } = storedFileNames({ libraryKey, appId, fileHash });
  return [placementId, tags, piece("whole", 0), piece("whole", 1), piece("split", 0), piece("split", 1)];
};

describe("stored names", () => {
  it("match the vectors, and the vectors match another HMAC", () => {
    // The vectors name the text each test key is the SHA-256 of: a written-out key reads as a leaked one (REL-OSS-03).
    for (const { libraryKeySha256Of, appId, fileHash, placementId, whole, split, tags } of vectors.files) {
      const libraryKey = createHash("sha256").update(libraryKeySha256Of).digest();
      const names = storedFileNames({ libraryKey, appId, fileHash });
      expect({ placementId: names.placementId, whole: whole.map((_, idx) => names.piece("whole", idx)), split: split.map((_, idx) => names.piece("split", idx)), tags: names.tags }).toEqual({ placementId, whole, split, tags });
      const key = Buffer.from(hkdfSync("sha256", libraryKey, "sf-stored-names", `sf-stored-names:${appId}`, 32));
      expect(uuidOf(key, ["placement", fileHash])).toBe(placementId);
      expect(uuidOf(key, ["tags", fileHash])).toBe(tags);
      expect(whole.map((_, idx) => uuidOf(key, ["piece", fileHash, "whole", String(idx)]))).toEqual(whole);
      expect(split.map((_, idx) => uuidOf(key, ["piece", fileHash, "split", String(idx)]))).toEqual(split);
    }
    for (const { attempt, pieces, tags } of vectors.conversions) {
      const names = convertedNames(attempt);
      expect({ pieces: pieces.map((_, idx) => names.piece(idx)), tags: names.tags }).toEqual({ pieces, tags });
      expect(uuidOf(attempt, ["piece", "0"])).toBe(pieces[0]);
      expect(names.placementId).toBe(uuidOf(attempt, ["placement"]));
    }
  });

  it("only Parrot's names made from the file's own hash count as recognisable", () => {
    const old = `parrot-${createHash("sha256").update(`user-1:${hash}`).digest("hex").slice(0, 32)}`;
    expect(isRecognisableStoredKey(buildMediaObjectKey(old, "tf-1/chunk-00000"))).toBe(true);
    expect(isRecognisableStoredKey(buildMediaObjectKey(old, "tf-1/tags"))).toBe(true);
    const names = [storedFileNames({ libraryKey: keyA, appId: "parrot", fileHash: hash }), { ...convertedNames("one"), piece: (_: string, idx: number) => convertedNames("one").piece(idx) }];
    for (const { placementId, piece } of names) expect(isRecognisableStoredKey(buildMediaObjectKey(placementId, piece("whole", 0)))).toBe(false);
    expect(isRecognisableStoredKey("library/parrot-cover")).toBe(false);
  });

  it("differ for another account, app, file, form or piece, and all look alike", () => {
    const names = [
      ...allNames(keyA, "dodo", hash),
      ...allNames(keyA, "parrot", hash),
      ...allNames(Buffer.alloc(32, 2), "dodo", hash),
      ...allNames(keyA, "dodo", "cd".repeat(32)),
      convertedNames("one").piece(0),
      convertedNames("two").piece(0),
    ];
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) expect(name).toMatch(UUID);
  });

  it("refuse a key that is not 32 bytes", () => {
    expect(() => storedFileNames({ libraryKey: new Uint8Array(16), appId: "dodo", fileHash: hash })).toThrow("32 bytes");
  });
});

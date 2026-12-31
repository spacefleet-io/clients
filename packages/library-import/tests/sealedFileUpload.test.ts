/**
 * @test-id LIBRARY-IMPORT-SEALED-UPLOAD-001
 * @req PAR-UP-02[parrot]
 * @req INGS-RESUME-01[parrot]
 * @req INGS-RESUME-01[dodo]
 * @level unit
 * @why Chunks recorded out of order, or an upload that goes on after a cancel or a failure, leave a file nobody can
 *      read or bytes nobody asked for in the user's storage.
 * @covers packages/library-import/src/sealedFileUpload.ts
 */
import { expect, test } from "bun:test";
import { decryptMediaObject } from "@space/media-crypto";
import { createConnectionHold } from "../src/connection";
import { cutIntoPieces, uploadSealedFile, type SealedFileUpload } from "../src/sealedFileUpload";

const libraryKey = Buffer.alloc(32, 7);
const file = Uint8Array.from({ length: 1050 }, (_, idx) => idx % 251);

const uploadOf = (upload: (key: string, sealed: Uint8Array) => Promise<string>, more: Partial<SealedFileUpload> = {}) =>
  uploadSealedFile({
    token: "token",
    appId: "dodo",
    placementId: "placement",
    libraryKey,
    pieces: cutIntoPieces(file, 100),
    chunkKey: (idx) => `file/${idx}`,
    clientType: "test",
    upload: (_token, key, sealed) => upload(key, sealed as Uint8Array),
    ...more,
  });

test("the chunks come back in order and open to the file, whichever ends first", async () => {
  const stored = new Map<string, Uint8Array>();
  const chunks = await uploadOf(async (key, sealed) => {
    // The first chunks end last.
    await Bun.sleep(key.endsWith("/0") ? 15 : 1);
    stored.set(`stored/${key}`, sealed);
    return `stored/${key}`;
  });
  expect(chunks.map((chunk) => [chunk.idx, chunk.plainOffset, chunk.plainSize])).toEqual(Array.from({ length: 11 }, (_, idx) => [idx, idx * 100, idx === 10 ? 50 : 100]));
  const opened = Buffer.concat(chunks.map((chunk) => decryptMediaObject(stored.get(chunk.objectKey)!, libraryKey.toString("base64"))));
  expect(opened.equals(Buffer.from(file))).toBe(true);
});

test("a piece read in its turn is stored like one already there, and one cut short fails the file", async () => {
  const later = (length: number) => cutIntoPieces(file, 100).map((piece) => ({ length: piece.length, read: async () => piece.subarray(0, length) }));
  const stored: Uint8Array[] = [];
  const keep = async (key: string, sealed: Uint8Array) => {
    stored[Number(key.split("/")[1])] = decryptMediaObject(sealed, libraryKey.toString("base64"));
    return key;
  };
  const chunks = await uploadOf(keep, { pieces: later(100) });
  expect(chunks.at(-1)).toMatchObject({ plainOffset: 1000, plainSize: 50 });
  expect(Buffer.concat(stored).equals(Buffer.from(file))).toBe(true);
  await expect(uploadOf(keep, { pieces: later(60) })).rejects.toThrow("holds 60 of its 100 bytes");
});

test("a chunk that fails fails the file once the others in flight have ended, and no new one starts", async () => {
  let started = 0;
  let inFlight = 0;
  const upload = uploadOf(async (key) => {
    started += 1;
    inFlight += 1;
    await Bun.sleep(key.endsWith("/1") ? 1 : 10);
    inFlight -= 1;
    if (key.endsWith("/1")) throw new Error("storage said no");
    return key;
  });
  await expect(upload).rejects.toThrow("storage said no");
  expect(inFlight).toBe(0);
  expect(started).toBe(4);
});

test("a cancel stops the file, even when its last chunks were already in flight", async () => {
  const cancel = new AbortController();
  const keys: string[] = [];
  const upload = uploadOf(
    async (key) => {
      keys.push(key);
      if (key.endsWith("/10")) cancel.abort(new Error("stopped by the user"));
      return key;
    },
    { signal: cancel.signal }
  );
  await expect(upload).rejects.toThrow("stopped by the user");
});

test("a chunk the connection drops goes up again under its own name, and the file is whole", async () => {
  const tries = new Map<string, number>();
  const hold = createConnectionHold({ log: () => {}, onChange: () => {}, wait: async () => {} });
  const chunks = await uploadOf(
    async (key) => {
      tries.set(key, (tries.get(key) ?? 0) + 1);
      if (key.endsWith("/3") && tries.get(key)! < 9) throw new Error("fetch failed");
      return key;
    },
    { hold }
  );
  expect(chunks.map((chunk) => chunk.objectKey)).toEqual(Array.from({ length: 11 }, (_, idx) => `file/${idx}`));
  expect([...tries.values()].reduce((sum, n) => sum + n, 0)).toBe(11 + 8);
});

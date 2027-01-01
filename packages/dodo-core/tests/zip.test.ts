/**
 * @test-id dodo-core-zip-sizes
 * @level unit
 * @why The reader measures how far through a book the user is from the sizes of its files. A wrong size would show a wrong progress.
 * @covers packages/dodo-core/src/zip.ts
 */
import { expect, test } from "bun:test";
import { strToU8, zipSync } from "fflate";
import { openZip } from "../src/zip";

test("an entry's size is its unpacked one, and a missing entry has none", async () => {
  const bytes = zipSync({ "a.txt": strToU8("a".repeat(500)) });
  const zip = await openZip({ size: bytes.length, read: async (offset, length) => bytes.subarray(offset, offset + length) });
  expect(zip.sizeOf("a.txt")).toBe(500);
  expect(zip.sizeOf("b.txt")).toBe(0);
});

const startOf = async (bytes: Uint8Array, name: string, length: number) => {
  let read = 0;
  const zip = await openZip({ size: bytes.length, read: async (offset, count) => bytes.slice(offset, offset + count) });
  const start = await zip.readStart(name, length, async (offset, count) => {
    read += count;
    return bytes.slice(offset, offset + count);
  });
  return { start, read };
};
const noise = Uint8Array.from({ length: 200_000 }, (_, index) => ((index * 2654435761) >>> 13) & 63);

test.each([["stored", 0], ["packed", 9]] as const)("the start of a %s entry is read without the rest", async (_, level) => {
  const { start, read } = await startOf(zipSync({ "a.bin": noise }, { level }), "a.bin", 2000);
  expect(start!.length).toBeGreaterThan(1000);
  expect(start!).toEqual(noise.slice(0, start!.length));
  expect(read).toBeLessThan(2100);
});

test("an entry that unpacks to a thousand times its size gives only its start", async () => {
  const { start } = await startOf(zipSync({ "a.bin": new Uint8Array(60_000_000) }, { level: 9 }), "a.bin", 65_536);
  expect(start!.length).toBeLessThan(8_000_000);
});

test("no start is given for an entry that is missing, locked or damaged", async () => {
  const bytes = zipSync({ "a.txt": strToU8("a".repeat(5000)) });
  expect((await startOf(bytes, "b.txt", 100)).start).toBeNull();

  const locked = bytes.slice();
  const directory = locked.findLastIndex((byte, at) => byte === 0x50 && locked[at + 1] === 0x4b && locked[at + 2] === 1 && locked[at + 3] === 2);
  locked[directory + 8]! |= 1;
  expect((await startOf(locked, "a.txt", 100)).start).toBeNull();

  const damaged = bytes.slice();
  damaged.fill(0xff, 35, 45);
  expect((await startOf(damaged, "a.txt", 100)).start).toBeNull();
});

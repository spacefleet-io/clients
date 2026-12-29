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

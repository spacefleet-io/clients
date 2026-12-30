/**
 * @test-id PARROT-CORE-FILERANGE-001
 * @level unit
 * @why The desktop's loopback server and the web player's service worker answer the audio element's `Range:`
 *   requests through this function (PAR-PLAY-01, PLAT-WEB-08). A wrong range answer stalls or garbles a song
 *   mid-play, and a seek that loads chunks it does not need wastes the user's bandwidth.
 * @covers packages/parrot-core/src/fileRange.ts
 */
import { describe, expect, it } from "bun:test";
import { readParrotFileRange, type ParrotChunkRef } from "../src/fileRange";

const SIZE = 10;
// A 25-byte file in chunks of 10, 10 and 5 bytes; byte i holds the value i.
const chunks: ParrotChunkRef[] = [
  { objectKey: "c0", plainOffset: 0, plainSize: SIZE },
  { objectKey: "c1", plainOffset: 10, plainSize: SIZE },
  { objectKey: "c2", plainOffset: 20, plainSize: 5 },
];
const plainOf = (chunk: ParrotChunkRef) => Uint8Array.from({ length: chunk.plainSize }, (_, i) => chunk.plainOffset + i);

const collect = async (parts: AsyncGenerator<Uint8Array>) => {
  const out: number[] = [];
  for await (const part of parts) out.push(...part);
  return out;
};

describe("readParrotFileRange", () => {
  it("returns exactly the asked bytes across chunk borders, loading only the chunks they cover", async () => {
    const loaded: string[] = [];
    const load = async (chunk: ParrotChunkRef) => {
      loaded.push(chunk.objectKey);
      return plainOf(chunk);
    };
    expect(await collect(readParrotFileRange(chunks, 8, 21, load))).toEqual([8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21]);
    expect(loaded).toEqual(["c0", "c1", "c2"]);
    loaded.length = 0;
    expect(await collect(readParrotFileRange(chunks, 12, 14, load))).toEqual([12, 13, 14]);
    expect(loaded).toEqual(["c1"]);
  });

  it("passes a chunk's load failure to the reader", async () => {
    const load = async (chunk: ParrotChunkRef) => {
      if (chunk.objectKey === "c1") throw new Error("gone");
      return plainOf(chunk);
    };
    await expect(collect(readParrotFileRange(chunks, 0, 24, load))).rejects.toThrow("gone");
  });
});

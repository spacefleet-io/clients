/**
 * @test-id SHARED-BYTE-RANGE-001
 * @level unit
 * @why Parrot's players and Dodo's computer player answer the audio element's `Range:` requests from this reading
 *   (PAR-PLAY-01, PLAT-WEB-08, DODO-LISTEN-01). A wrong range stalls or garbles what is playing.
 * @covers packages/shared/src/byteRange.ts
 */
import { describe, expect, it } from "vitest";
import { parseByteRange } from "../src/byteRange";

describe("parseByteRange", () => {
  it("serves the whole file without a header", () => {
    expect(parseByteRange(null, 25)).toEqual({ start: 0, end: 24 });
  });

  it("reads open, closed and suffix ranges, clamping the end to the file", () => {
    expect(parseByteRange("bytes=5-", 25)).toEqual({ start: 5, end: 24 });
    expect(parseByteRange("bytes=5-9", 25)).toEqual({ start: 5, end: 9 });
    expect(parseByteRange("bytes=20-99", 25)).toEqual({ start: 20, end: 24 });
    expect(parseByteRange("bytes=-5", 25)).toEqual({ start: 20, end: 24 });
    expect(parseByteRange("bytes=-99", 25)).toEqual({ start: 0, end: 24 });
  });

  it("refuses ranges it cannot serve", () => {
    expect(parseByteRange("bytes=25-", 25)).toBeNull();
    expect(parseByteRange("bytes=9-5", 25)).toBeNull();
    expect(parseByteRange("bytes=-", 25)).toBeNull();
    expect(parseByteRange("bytes=-0", 25)).toBeNull();
    expect(parseByteRange("bytes=0-1,4-5", 25)).toBeNull();
    expect(parseByteRange("items=0-1", 25)).toBeNull();
    expect(parseByteRange(null, 0)).toBeNull();
  });
});

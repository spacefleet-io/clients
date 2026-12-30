/**
 * @test-id DODO-RECORDING-FILES-001
 * @level unit
 * @req DODO-LISTEN-01[dodo]
 * @why The phone's player is given each sound file of a book on its own; a wrong border plays noise or stops the book.
 * @covers packages/dodo-core/src/recordingFiles.ts
 */
import { describe, expect, test } from "bun:test";
import { recordingFiles } from "../src/recordingFiles";

const piece = (n: number, plainOffset: number) => ({ objectKey: `k${n}`, plainOffset });

describe("recordingFiles", () => {
  test("gives each part its own pieces, counted from its first byte", () => {
    const files = recordingFiles({ sizeBytes: 250, chunks: [piece(0, 0), piece(1, 100), piece(2, 150)] }, [
      { name: "one.mp3", sizeBytes: 150, durationMs: 4_000 },
      { name: "two.M4B", sizeBytes: 100, durationMs: 6_000 },
    ]);
    expect(files).toEqual([
      {
        mimeType: "audio/mpeg",
        sizeBytes: 150,
        startMs: 0,
        chunks: [
          { objectKey: "k0", plainOffset: 0, plainSize: 100 },
          { objectKey: "k1", plainOffset: 100, plainSize: 50 },
        ],
      },
      { mimeType: "audio/mp4", sizeBytes: 100, startMs: 4_000, chunks: [{ objectKey: "k2", plainOffset: 0, plainSize: 100 }] },
    ]);
  });
});

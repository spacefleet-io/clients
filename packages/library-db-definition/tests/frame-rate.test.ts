/**
 * @req PLAY-SUBGET-14[badger-desktop]
 * @req LIB-FMT-02[ci]
 *
 * The frame rate stored in `media_files.frame_rate` comes from the video stream ffprobe reports at ingest. The
 * subtitle ranking compares it to a subtitle file's fps, so a wrong or made-up value is worse than none.
 */
import { describe, expect, it } from "vitest";
import { frameRateMigrationStatements, parseFfprobeFrameRate } from "../src/frameRate";

const log = (phase: string, data: unknown) => console.info(`[frame-rate] ${phase}`, JSON.stringify(data));

describe("parseFfprobeFrameRate", () => {
  const cases: Array<[string, Parameters<typeof parseFfprobeFrameRate>[0], number | null]> = [
    ["NTSC film", { avg_frame_rate: "24000/1001", r_frame_rate: "24000/1001" }, 23.976],
    ["PAL", { avg_frame_rate: "25/1", r_frame_rate: "25/1" }, 25],
    ["NTSC video", { avg_frame_rate: "30000/1001" }, 29.97],
    ["avg 0/0 falls back to r_frame_rate", { avg_frame_rate: "0/0", r_frame_rate: "25/1" }, 25],
    ["avg preferred over r_frame_rate", { avg_frame_rate: "25/1", r_frame_rate: "50/1" }, 25],
    ["both 0/0", { avg_frame_rate: "0/0", r_frame_rate: "0/0" }, null],
    ["garbage", { avg_frame_rate: "abc" }, null],
    ["implausibly high", { avg_frame_rate: "1000/1" }, null],
    ["negative", { avg_frame_rate: "-25/1" }, null],
    ["missing stream", undefined, null],
    ["empty stream", {}, null],
    ["plain number", { r_frame_rate: "25" }, 25],
  ];
  for (const [name, stream, expected] of cases) {
    it(`PLAY-SUBGET-14 ${name}`, () => {
      const fps = parseFfprobeFrameRate(stream);
      log("case", { name, stream: stream ?? null, fps, expected });
      expect(fps).toBe(expected);
    });
  }
});

describe("frameRateMigrationStatements", () => {
  it("LIB-FMT-02 adds the column only when absent", () => {
    const missing = frameRateMigrationStatements(["id", "original_size_bytes"]);
    const present = frameRateMigrationStatements(["id", "frame_rate"]);
    log("statements", { missing, present });
    expect(missing).toEqual(["ALTER TABLE media_files ADD COLUMN frame_rate REAL;"]);
    expect(present).toEqual([]);
  });
});

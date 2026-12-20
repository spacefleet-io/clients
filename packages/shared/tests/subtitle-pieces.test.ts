// @req PLAY-TRACK-10[runtime]
import { describe, expect, it } from "vitest";
import {
  parseSubtitlePieces,
  planSubtitlePieces,
  SUBTITLE_PIECE_SECONDS,
  subtitlePieceKeys,
  subtitlePieceWindow,
  type SubtitlePieces,
} from "../src/subtitlePieces";

const SUITE = "PLAY-TRACK-10 subtitle-pieces";

const index: SubtitlePieces = {
  version: 1,
  pieceSeconds: SUBTITLE_PIECE_SECONDS,
  sourceKey: "media/p1/sub-a",
  format: "sup",
  pieces: [
    { index: 0, objectKey: "media/p1/sub-a.p0", sizeBytes: 10 },
    { index: 1, objectKey: "media/p1/sub-a.p1", sizeBytes: 11 },
    // Window 2 (600–900 s) holds no subtitle, so it has no piece.
    { index: 3, objectKey: "media/p1/sub-a.p3", sizeBytes: 12 },
  ],
};

describe(SUITE, () => {
  it("parses a stored index and ignores one cut from another file", () => {
    console.info(`[${SUITE}:phase] parse`);
    expect(parseSubtitlePieces(JSON.stringify(index), "media/p1/sub-a")).toEqual(index);
    expect(parseSubtitlePieces(index)).toEqual(index);
    expect(parseSubtitlePieces(JSON.stringify(index), "media/p1/sub-b")).toBeNull();
    expect(parseSubtitlePieces(null)).toBeNull();
    expect(parseSubtitlePieces("not json")).toBeNull();
    expect(parseSubtitlePieces(JSON.stringify({ ...index, pieceSeconds: 0 }))).toBeNull();
    expect(parseSubtitlePieces(JSON.stringify({ ...index, format: "exe" }))).toBeNull();
    const oneBad = { ...index, pieces: [...index.pieces, { index: 4, objectKey: "" }] };
    expect(parseSubtitlePieces(JSON.stringify(oneBad))?.pieces).toHaveLength(3);
  });

  it("an empty track is a valid index with no pieces", () => {
    const empty = { ...index, pieces: [] };
    expect(parseSubtitlePieces(JSON.stringify(empty), "media/p1/sub-a")).toEqual(empty);
  });

  it("lists every piece key for deletion walks", () => {
    expect(subtitlePieceKeys(index)).toEqual(["media/p1/sub-a.p0", "media/p1/sub-a.p1", "media/p1/sub-a.p3"]);
    expect(subtitlePieceKeys(null)).toEqual([]);
  });

  it("holds the piece for the current moment and the next one only", () => {
    console.info(`[${SUITE}:phase] window`);
    const at = (t: number) => {
      const w = subtitlePieceWindow(index, t);
      return { current: w.currentIndex, keys: w.hold.map((p) => p.objectKey) };
    };
    expect(at(0)).toEqual({ current: 0, keys: ["media/p1/sub-a.p0", "media/p1/sub-a.p1"] });
    expect(at(299.9)).toEqual({ current: 0, keys: ["media/p1/sub-a.p0", "media/p1/sub-a.p1"] });
    expect(at(300)).toEqual({ current: 1, keys: ["media/p1/sub-a.p1"] });
    expect(at(650)).toEqual({ current: 2, keys: ["media/p1/sub-a.p3"] });
    expect(at(950)).toEqual({ current: 3, keys: ["media/p1/sub-a.p3"] });
    expect(at(5000)).toEqual({ current: 16, keys: [] });
    expect(at(-4)).toEqual({ current: 0, keys: ["media/p1/sub-a.p0", "media/p1/sub-a.p1"] });
    expect(at(Number.NaN)).toEqual({ current: 0, keys: ["media/p1/sub-a.p0", "media/p1/sub-a.p1"] });
  });

  it("plans the pieces to add, show and drop as playback moves and seeks", () => {
    console.info(`[${SUITE}:phase] plan`);
    const key = (piece: { objectKey: string }) => piece.objectKey;
    // Start: nothing held, the current piece comes first and is the one shown.
    const start = planSubtitlePieces(index, [], 10);
    expect(start.add.map(key)).toEqual(["media/p1/sub-a.p0", "media/p1/sub-a.p1"]);
    expect(start).toMatchObject({ show: 0, drop: [] });
    // Crossing into window 1: piece 1 is already held, piece 0 is passed and dropped; window 2 has no piece.
    expect(planSubtitlePieces(index, [0, 1], 301)).toEqual({ add: [], show: 1, drop: [0] });
    // Window 2 holds nothing on screen: piece 3 is loaded ahead and shown early (it has no cue before 900 s).
    const empty = planSubtitlePieces(index, [1], 620);
    expect(empty.add.map(key)).toEqual(["media/p1/sub-a.p3"]);
    expect(empty).toMatchObject({ show: 3, drop: [1] });
    // A seek back to the start drops what was ahead and loads the start again.
    const back = planSubtitlePieces(index, [3], 5);
    expect(back.add.map(key)).toEqual(["media/p1/sub-a.p0", "media/p1/sub-a.p1"]);
    expect(back).toMatchObject({ show: 0, drop: [3] });
    // Past the last piece: nothing to show, everything dropped.
    expect(planSubtitlePieces(index, [3], 1300)).toEqual({ add: [], show: null, drop: [3] });
    // Steady state: nothing to do.
    expect(planSubtitlePieces(index, [0, 1], 100)).toEqual({ add: [], show: 0, drop: [] });
  });
});

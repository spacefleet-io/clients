// @req PLAY-TRACK-10[runtime]
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { requireMediaBinary } from "@space/media-deps";
import { decodePictureSubtitleFile } from "../src/subtitleOcr/decode";
import { decodePgsSup } from "../src/subtitleOcr/pgs";
import { cutSrtPieces, parseSrtCues } from "@space/shared/subtitleCut";
import { cutPgsPieces, cutSubtitlePieces, readPgsDisplaySets } from "../src/subtitlePieces";
import { SYNTHETIC_CUES, subtitleOcrFixture, VOBSUB_SAMPLES } from "./helpers/subtitleOcrFixtures";

const SUITE = "PLAY-TRACK-10 subtitle-pieces";

const ffmpegAvailable = requireMediaBinary(
  "ffmpeg",
  spawnSync("ffmpeg", ["-version"]).status === 0 && spawnSync("ffprobe", ["-version"]).status === 0
);
if (!ffmpegAvailable) console.warn(`[${SUITE}:SKIPPED] ffmpeg/ffprobe unavailable: Matroska and conversion cuts did not run`);

const dirs: string[] = [];
const tempDir = async () => {
  const dir = await mkdtemp(join(tmpdir(), "sf-subtitle-pieces-"));
  dirs.push(dir);
  return dir;
};
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const SRT = `1
00:00:01,000 --> 00:00:03,000
First line

2
00:00:04,500 --> 00:00:05,500
Crosses the first boundary
on two lines

3
00:00:12,000 --> 00:00:13,000
Third window
`;

describe(`${SUITE} text`, () => {
  it("puts every cue visible in a window in that window's piece, at its own time", () => {
    console.info(`[${SUITE}:phase] srt cut`);
    const pieces = cutSrtPieces(SRT, 5);
    const summary = pieces.map((piece) => ({ index: piece.index, cues: parseSrtCues(piece.content).map((cue) => [cue.startMs, cue.endMs, cue.text]) }));
    console.info(`[${SUITE}:state] srt`, JSON.stringify(summary));
    expect(summary).toEqual([
      { index: 0, cues: [[1000, 3000, "First line"], [4500, 5500, "Crosses the first boundary\non two lines"]] },
      { index: 1, cues: [[4500, 5500, "Crosses the first boundary\non two lines"]] },
      // Window 1 (5–10 s) ends before the third cue; there is nothing in 10–15 s but it, so no window is empty but 3+.
      { index: 2, cues: [[12_000, 13_000, "Third window"]] },
    ]);
    expect(pieces[0]!.content.startsWith("1\n00:00:01,000 --> 00:00:03,000\nFirst line\n")).toBe(true);
    expect(pieces[1]!.content.startsWith("1\n00:00:04,500")).toBe(true);
  });

  it("reads CRLF, a BOM and dotted milliseconds", () => {
    const cues = parseSrtCues("\uFEFF1\r\n00:00:01.5 --> 00:00:02.250\r\nHi\r\n\r\n");
    expect(cues).toEqual([{ startMs: 1500, endMs: 2250, text: "Hi" }]);
  });

  it("an empty track has no pieces", () => {
    expect(cutSrtPieces("", 300)).toEqual([]);
  });

  it.skipIf(!ffmpegAvailable)("converts WebVTT to SRT pieces", async () => {
    const dir = await tempDir();
    const input = join(dir, "track.vtt");
    await writeFile(input, "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello\n\n00:00:06.000 --> 00:00:07.000\nAgain\n");
    const result = await cutSubtitlePieces({ inputPath: input, storedFormat: "vtt", outDir: dir, ffmpegPath: "ffmpeg", ffprobePath: "ffprobe", pieceSeconds: 5 });
    console.info(`[${SUITE}:state] vtt`, JSON.stringify(result));
    expect(result.format).toBe("srt");
    expect(result.pieces.map((piece) => piece.index)).toEqual([0, 1]);
    const second = parseSrtCues(await readFile(result.pieces[1]!.filePath, "utf8"));
    expect(second).toEqual([{ startMs: 6000, endMs: 7000, text: "Again" }]);
  });
});

describe(`${SUITE} PGS`, () => {
  it("cuts whole display sets; each piece decodes on its own to the pictures of its window", async () => {
    console.info(`[${SUITE}:phase] pgs cut`);
    const sup = await readFile(subtitleOcrFixture("ocr-synthetic.sup"));
    const sets = readPgsDisplaySets(sup);
    console.info(`[${SUITE}:state] display sets`, JSON.stringify(sets.map((set) => ({ ptsMs: set.ptsMs, objects: set.objects, acquisition: set.acquisition }))));
    // Cues 1–3 s, 4–6.5 s, 8–10 s; 5 s windows: [0,5) shows 1 and 2, [5,10) shows 2 and 3.
    const pieces = cutPgsPieces(sup, 5);
    const summary = pieces.map((piece) => {
      const decoded = decodePgsSup(piece.content);
      return { index: piece.index, failures: decoded.failures, pictures: decoded.pictures.map((p) => [p.startMs, Math.round(p.endMs)]) };
    });
    console.info(`[${SUITE}:state] pgs`, JSON.stringify(summary));
    const [one, two, three] = SYNTHETIC_CUES.map((cue) => [cue.startMs, cue.endMs]);
    expect(summary).toEqual([
      { index: 0, failures: 0, pictures: [one, two] },
      { index: 1, failures: 0, pictures: [two, three] },
    ]);
    expect(pieces.every((piece) => piece.content.byteLength < sup.byteLength)).toBe(true);
  });

  it("a window starting in the middle of a picture carries that picture from its acquisition point", async () => {
    const sup = await readFile(subtitleOcrFixture("ocr-synthetic.sup"));
    // 2 s windows: window 2 (4–6 s) and 3 (6–8 s) both show cue 2 (4–6.5 s), which starts in window 2.
    const piece = cutPgsPieces(sup, 2).find((entry) => entry.index === 3)!;
    const decoded = decodePgsSup(piece.content);
    expect(decoded.failures).toBe(0);
    expect(decoded.pictures.map((p) => [p.startMs, Math.round(p.endMs)])).toEqual([[4000, 6500]]);
  });
});

describe.skipIf(!ffmpegAvailable)(`${SUITE} Matroska`, () => {
  it.each([
    ["ocr-synthetic-dvdsub.mkv", 5, []],
    // DVB clears the screen with its own (empty) page packet: the one at 10 s lands in window 2.
    ["ocr-synthetic-dvbsub.mkv", 5, [{ index: 2, pictures: [] }]],
  ] as const)("%s: each piece is a standalone Matroska track with its window's pictures, timestamps kept", async (file, pieceSeconds, clears) => {
    console.info(`[${SUITE}:phase] mkv cut ${file}`);
    const dir = await tempDir();
    const result = await cutSubtitlePieces({ inputPath: subtitleOcrFixture(file), storedFormat: "mkv", outDir: dir, ffmpegPath: "ffmpeg", ffprobePath: "ffprobe", pieceSeconds });
    const summary = await Promise.all(
      result.pieces.map(async (piece) => ({
        index: piece.index,
        pictures: (await decodePictureSubtitleFile(piece.filePath, { ffprobePath: "ffprobe" })).pictures.map((p) => p.startMs),
      }))
    );
    console.info(`[${SUITE}:state] mkv`, JSON.stringify({ file, format: result.format, summary }));
    expect(result.format).toBe("mkv");
    expect(summary).toEqual([
      { index: 0, pictures: [1000, 4000] },
      { index: 1, pictures: [4000, 8000] },
      ...clears,
    ]);
  });

  it("VobSub sample: a piece far into the track holds only its window", async () => {
    const dir = await tempDir();
    const sample = VOBSUB_SAMPLES.eng;
    // 10 s windows: 47.9 s → window 4; 50.2, 53.1, 55.6 s → window 5.
    const result = await cutSubtitlePieces({ inputPath: subtitleOcrFixture(sample.file), storedFormat: "mkv", outDir: dir, ffmpegPath: "ffmpeg", ffprobePath: "ffprobe", pieceSeconds: 10 });
    const summary = await Promise.all(
      result.pieces.map(async (piece) => ({
        index: piece.index,
        pictures: (await decodePictureSubtitleFile(piece.filePath, { ffprobePath: "ffprobe" })).pictures.map((p) => p.startMs),
      }))
    );
    console.info(`[${SUITE}:state] vobsub`, JSON.stringify(summary));
    const starts = sample.cues.map((cue) => cue.startMs);
    expect(summary).toEqual([
      { index: 4, pictures: [starts[0]] },
      { index: 5, pictures: starts.slice(1) },
    ]);
  });
});

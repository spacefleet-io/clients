// @req PLAY-TRACK-10[badger-desktop]
// A subtitle file added on the computer app is stored whole and in its 5-minute pieces in one go.
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { uploadSubtitleFileWithPieces } from "../src/main/subtitleUpload";

const SRT = "1\n00:00:01,000 --> 00:00:02,000\nOpening\n\n2\n00:16:00,000 --> 00:16:01,000\nLater\n";

describe("uploadSubtitleFileWithPieces", () => {
  let dir = "";
  let path = "";
  const stored: string[] = [];
  const upload = async (file: string) => {
    const text = await readFile(file, "utf8");
    stored.push(text);
    return { key: `obj/${stored.length}`, sizeBytes: text.length, checksum: "c" };
  };

  beforeEach(async () => {
    stored.length = 0;
    dir = await mkdtemp(join(tmpdir(), "sf-subtitle-upload-"));
    path = join(dir, "Sintel.fr.srt");
    await writeFile(path, SRT);
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  // SRT is cut without ffmpeg, so no binary is needed here.
  const run = (send: typeof upload) => uploadSubtitleFileWithPieces(path, { upload: send, ffmpegPath: "ffmpeg", ffprobePath: "ffprobe" });

  it("uploads the file, then each 5-minute piece", async () => {
    const result = await run(upload);
    console.info("[subtitle-upload] stored", JSON.stringify({ result, uploads: stored.length }));
    expect(stored[0]).toBe(SRT);
    expect(stored).toHaveLength(3);
    expect(result).toMatchObject({ key: "obj/1", sizeBytes: SRT.length });
    expect(result.pieces).toMatchObject({ version: 1, pieceSeconds: 300, sourceKey: "obj/1", format: "srt" });
    expect(result.pieces?.pieces.map((piece) => piece.index)).toEqual([0, 3]);
    const later = result.pieces!.pieces[1]!;
    expect(stored[Number(later.objectKey.split("/")[1]) - 1]).toBe("1\n00:16:00,000 --> 00:16:01,000\nLater\n");
  });

  it("a piece that fails still adds the subtitle, whole", async () => {
    const result = await run(async (file) => {
      if (stored.length >= 1) throw new Error("vault down");
      return upload(file);
    });
    expect(result).toMatchObject({ key: "obj/1", pieces: null });
  });
});

/**
 * @req PLAY-TRACK-10[badger-desktop,badger-mobile,badger-tv,badger-web-player]
 *
 * A subtitle is stored whole and in its 5-minute pieces in one go, the moment it is first uploaded.
 */
import { describe, expect, it } from "vitest";
import { cutCues, textSubtitleCues } from "../src/subtitleCut";
import { uploadSubtitlePieces, uploadSubtitleWithPieces } from "../src/subtitleStore";

const SRT = `1
00:00:01,000 --> 00:00:02,000
Opening

2
00:04:59,000 --> 00:05:01,000
Across the edge

3
00:16:00,000 --> 00:16:01,000
Later
`;

/** A vault that keeps what it is sent; `failAt` refuses that upload (counted from 1). */
const vault = (failAt?: number) => {
  const objects = new Map<string, string>();
  let count = 0;
  return {
    objects,
    upload: async (content: string) => {
      count += 1;
      const key = `obj/${count}`;
      if (count === failAt) throw new Error("vault down");
      objects.set(key, content);
      return key;
    },
    release: async (key: string) => void objects.delete(key),
  };
};

describe("uploadSubtitleWithPieces", () => {
  it("stores the whole file, then one piece per 5 minutes that shows something", async () => {
    const store = vault();
    const { objectKey, pieces } = await uploadSubtitleWithPieces(SRT, "srt", store);
    console.info("[subtitle-store] stored", JSON.stringify({ objectKey, pieces }));
    expect(store.objects.get(objectKey)).toBe(SRT);
    expect(pieces).toMatchObject({ version: 1, pieceSeconds: 300, sourceKey: objectKey, format: "srt" });
    expect(pieces?.pieces.map((piece) => piece.index)).toEqual([0, 1, 3]);
    const text = pieces!.pieces.map((piece) => store.objects.get(piece.objectKey));
    expect(text[0]).toContain("Opening");
    // Shown on both sides of the 5-minute mark, at its own time.
    expect(text[0]).toContain("00:04:59,000 --> 00:05:01,000\nAcross the edge");
    expect(text[1]).toBe("1\n00:04:59,000 --> 00:05:01,000\nAcross the edge\n");
    expect(text[2]).toBe("1\n00:16:00,000 --> 00:16:01,000\nLater\n");
  });

  it("a piece that fails keeps the whole file and releases the pieces already stored", async () => {
    const store = vault(3);
    const { objectKey, pieces } = await uploadSubtitleWithPieces(SRT, "srt", store);
    expect(pieces).toBeNull();
    expect([...store.objects.keys()]).toEqual([objectKey]);
  });

  it("leaving while the pieces upload releases them", async () => {
    const store = vault();
    const leave = new AbortController();
    const upload = async (content: string) => {
      const key = await store.upload(content);
      leave.abort();
      return key;
    };
    expect(await uploadSubtitlePieces(SRT, "srt", "obj/whole", { ...store, upload }, leave.signal)).toBeNull();
    expect(store.objects.size).toBe(0);
  });

  it("a file with no readable cue is stored whole only", async () => {
    const store = vault();
    expect((await uploadSubtitleWithPieces("not a subtitle", "srt", store)).pieces).toBeNull();
    expect((await uploadSubtitleWithPieces(SRT, "sup", store)).pieces).toBeNull();
    expect(store.objects.size).toBe(2);
  });
});

describe("cutting the formats an app reads without ffmpeg", () => {
  it("WebVTT: hours left out, styling tags dropped, escapes read", () => {
    const vtt =
      "WEBVTT\n\nSTYLE\n::cue { color: red }\n\nintro\n00:01.500 --> 00:02.500 align:start\n<v Bob><i>Tom</i> &amp; <c.yellow>Jerry</c>\n\n01:00:00.000 --> 01:00:01.000\nLate\n";
    expect(cutCues(textSubtitleCues(vtt, "vtt")!, 300)).toEqual([
      { index: 0, content: "1\n00:00:01,500 --> 00:00:02,500\n<i>Tom</i> & Jerry\n" },
      { index: 12, content: "1\n01:00:00,000 --> 01:00:01,000\nLate\n" },
    ]);
  });

  it("ASS: the text of every dialogue line, override codes dropped, both lines of a two-line cue kept", () => {
    const ass = [
      "[Events]",
      "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
      "Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\\an8}Hello, you\\Nthere",
      "Dialogue: 0,0:06:00.00,0:06:01.00,Default,,0,0,0,,Bye",
      "",
    ].join("\n");
    const cut = cutCues(textSubtitleCues(ass, "ass")!, 300);
    expect(cut.map((piece) => piece.index)).toEqual([0, 1]);
    expect(cut[0]!.content).toBe("1\n00:00:01,000 --> 00:00:02,000\nHello, you\nthere\n");
    expect(cut[1]!.content).toBe("1\n00:06:00,000 --> 00:06:01,000\nBye\n");
  });
});

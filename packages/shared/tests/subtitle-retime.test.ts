/**
 * @req PLAY-SUBGET-26[badger-desktop,badger-mobile,badger-tv,badger-web-player]
 *
 * A fetched subtitle made for another playback speed is retimed to the user's video before it is stored (Chris
 * 2026-12-11: Nadège's Brooklyn Nine-Nine S4 is 25 fps, every English subtitle is 23.976 or 29.97, so the subtitle
 * drifted to 50 s late by the end even after ranking by frame rate).
 */
import { describe, expect, it } from "vitest";
import {
  buildSubtitleEntries,
  replaceFetchedSubtitle,
  storeFetchedSubtitle,
  subtitleFetchCopy,
  subtitleFetchLabels,
  subtitleFetchTarget,
  subtitleFetchVideo,
  type SubtitleFetchCandidate,
} from "../src/subtitleFetch";
import { retimeFetchedSubtitle, retimeSubtitleText, subtitleRetimeFactor, subtitleSpeedFamily } from "../src/subtitleRetime";

const FILM_TO_PAL = 24000 / 1001 / 25;
const PAL_TO_FILM = 25 / (24000 / 1001);

// Brooklyn Nine-Nine S4E3 as fetched: timed for 23.976, last cue ending 20:51.9; Nadège's episode runs 20:06 at 25 fps.
const B99_SRT = [
  "\uFEFF1",
  "00:00:10,000 --> 00:00:12,500",
  "<i>Previously on Brooklyn Nine-Nine...</i>",
  "",
  "2",
  "00:10:00,000 --> 00:10:02,000 X1:100 X2:200",
  "- Title, cool cool cool.",
  "- No doubt --> no doubt.",
  "",
  "3",
  "00:20:49,400 --> 00:20:51,900",
  "{\\an8}Nine-Nine!",
  "",
].join("\r\n");
const PAL_EPISODE = { frameRate: 25, durationSeconds: 1206 };

describe("speed families, not frame-rate ratios", () => {
  it("names the speed a frame rate's timing follows", () => {
    for (const fps of [23.976, 23.98, 24, 29.97, 30, 59.94, 60]) expect(subtitleSpeedFamily(fps)).toBe("film");
    for (const fps of [25, 50]) expect(subtitleSpeedFamily(fps)).toBe("pal");
    for (const fps of [null, undefined, 0, -25, Number.NaN, 15, 48]) expect(subtitleSpeedFamily(fps)).toBeNull();
  });

  it("29.97 subtitle on a 25 fps video: film to PAL speed (23.976/25), never 25/29.97", () => {
    const factor = subtitleRetimeFactor(25, 29.97);
    console.info("[subtitle-retime.test] 29.97 -> 25", factor);
    expect(factor).toBeCloseTo(FILM_TO_PAL, 9);
    expect(factor).toBeCloseTo(0.95904, 5);
  });

  it("25 fps subtitle on a 23.976 video: PAL to film speed (25/23.976)", () => {
    expect(subtitleRetimeFactor(23.976, 25)).toBeCloseTo(PAL_TO_FILM, 9);
    expect(subtitleRetimeFactor(29.97, 50)).toBeCloseTo(PAL_TO_FILM, 9);
  });

  it("same speed or an unknown rate: no retiming", () => {
    expect(subtitleRetimeFactor(23.976, 29.97)).toBeNull();
    expect(subtitleRetimeFactor(24, 23.976)).toBeNull();
    expect(subtitleRetimeFactor(25, 50)).toBeNull();
    expect(subtitleRetimeFactor(25, null)).toBeNull();
    expect(subtitleRetimeFactor(null, 23.976)).toBeNull();
    expect(subtitleRetimeFactor(0, 23.976)).toBeNull();
    expect(subtitleRetimeFactor(25, 0)).toBeNull();
  });
});

describe("retimeSubtitleText changes the cue times and nothing else", () => {
  it("SRT: every start and end scaled, BOM, CRLF, cue settings, tags and a '-->' in the text untouched", () => {
    const retimed = retimeSubtitleText(B99_SRT, "srt", FILM_TO_PAL);
    console.info("[subtitle-retime.test] srt", JSON.stringify(retimed));
    expect(retimed?.cues).toBe(3);
    expect(retimed?.lastEndSeconds).toBeCloseTo(1200.623, 3);
    expect(retimed?.content).toBe(
      B99_SRT.replace("00:00:10,000 --> 00:00:12,500", "00:00:09,590 --> 00:00:11,988")
        .replace("00:10:00,000 --> 00:10:02,000", "00:09:35,425 --> 00:09:37,343")
        .replace("00:20:49,400 --> 00:20:51,900", "00:19:58,226 --> 00:20:00,623")
    );
  });

  it("SRT there and back lands on the same times", () => {
    const there = retimeSubtitleText(B99_SRT, "srt", FILM_TO_PAL)!.content;
    expect(retimeSubtitleText(there, "srt", PAL_TO_FILM)?.content).toBe(B99_SRT);
  });

  it("WebVTT: short and long timestamps, cue settings and inline karaoke times; an hour is added when crossed", () => {
    const vtt = ["WEBVTT", "", "00:10.000 --> 00:12.500 align:start line:0", "<00:11.000>Hello", "", "59:59.000 --> 01:00:01.000", "Bye", ""].join(
      "\n"
    );
    const retimed = retimeSubtitleText(vtt, "vtt", PAL_TO_FILM);
    console.info("[subtitle-retime.test] vtt", JSON.stringify(retimed));
    expect(retimed?.content).toBe(
      ["WEBVTT", "", "00:10.427 --> 00:13.034 align:start line:0", "<00:11.470>Hello", "", "01:02:32.707 --> 01:02:34.793", "Bye", ""].join("\n")
    );
    expect(retimed?.cues).toBe(2);
  });

  it("ASS/SSA: Dialogue and Comment start and end, header and text untouched", () => {
    const ass = [
      "[Script Info]",
      "ScriptType: v4.00+",
      "",
      "[Events]",
      "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
      "Dialogue: 0,0:00:10.00,0:00:12.50,Default,,0,0,0,,Hello, 0:00:01.00 world",
      "Comment: 0,0:01:00.00,0:01:02.00,Default,,0,0,0,,note",
      "",
    ].join("\n");
    const retimed = retimeSubtitleText(ass, "ass", FILM_TO_PAL);
    console.info("[subtitle-retime.test] ass", JSON.stringify(retimed));
    expect(retimed?.content).toBe(
      ass
        .replace("0:00:10.00,0:00:12.50", "0:00:09.59,0:00:11.99")
        .replace("0:01:00.00,0:01:02.00", "0:00:57.54,0:00:59.46")
    );
    expect(retimeSubtitleText(ass.replace("ScriptType: v4.00+", "ScriptType: v4.00"), "SSA", FILM_TO_PAL)?.cues).toBe(2);
  });

  it("a format it cannot read: null", () => {
    expect(retimeSubtitleText("<tt/>", "ttml", FILM_TO_PAL)).toBeNull();
  });
});

describe("retimeFetchedSubtitle decides", () => {
  const file = { format: "srt", content: B99_SRT };

  it("Nadège's case: a 23.976 subtitle on a 25 fps episode ends inside the episode once retimed", () => {
    const stored = retimeFetchedSubtitle(file, PAL_EPISODE, 23.976);
    expect(stored.format).toBe("srt");
    expect(stored.content).toContain("00:19:58,226 --> 00:20:00,623");
    expect(stored.content).not.toContain("00:20:51,900");
  });

  it("same speed, unknown rates, an unreadable format or a file without cues: stored as downloaded", () => {
    expect(retimeFetchedSubtitle(file, { frameRate: 23.976, durationSeconds: 1300 }, 29.97)).toBe(file);
    expect(retimeFetchedSubtitle(file, { frameRate: null, durationSeconds: 1206 }, 23.976)).toBe(file);
    expect(retimeFetchedSubtitle(file, PAL_EPISODE, null)).toBe(file);
    expect(retimeFetchedSubtitle(file, null, 23.976)).toBe(file);
    const ttml = { format: "ttml", content: "<tt/>" };
    expect(retimeFetchedSubtitle(ttml, PAL_EPISODE, 23.976)).toBe(ttml);
    const empty = { format: "srt", content: "" };
    expect(retimeFetchedSubtitle(empty, PAL_EPISODE, 23.976)).toBe(empty);
  });

  it("a frame-rate tag that cannot be right: kept when the retimed last cue would end past the video's end", () => {
    // A 25 fps-tagged file on a 23.976 video: stretched by 4.3%, its 20:51.9 end lands at 21:45.37.
    expect(retimeFetchedSubtitle(file, { frameRate: 23.976, durationSeconds: 1252 }, 25)).toBe(file);
    // A few seconds past the end is credits slack, not a wrong tag.
    expect(retimeFetchedSubtitle(file, { frameRate: 23.976, durationSeconds: 1302 }, 25).content).toContain("00:21:45,367");
    // Length unknown: the tag is believed.
    expect(retimeFetchedSubtitle(file, { frameRate: 23.976, durationSeconds: null }, 25)).not.toBe(file);
  });
});

describe("the stored file is the retimed one (fetch and Try another version)", () => {
  const labels = subtitleFetchLabels(subtitleFetchCopy("en"));
  const candidate = (fileId: number, fps: number): SubtitleFetchCandidate => ({
    fileId,
    language: "en",
    hearingImpaired: false,
    foreignPartsOnly: false,
    release: "Brooklyn.Nine-Nine.S04E03.720p.HDTV",
    fileName: "Brooklyn.Nine-Nine.S04E03.srt",
    downloadCount: 100,
    ready: true,
    fps,
  });
  // Nadège's episode as the library holds it: 25 fps, its source format 20:06 long.
  const show = {
    type: "tv",
    catalogId: 48891,
    episodes: [{ id: "ep-s4e3", seasonNumber: 4, episodeNumber: 3 }],
    files: [{ id: "f-s4e3", filename: "b99.s04e03.mkv", season: 4, episode: 3, frameRate: 25 }],
    formats: [
      { fileId: "f-s4e3", durationSeconds: 1205.9, isSource: false },
      { fileId: "f-s4e3", durationSeconds: 1206, isSource: true },
    ],
    subtitleTracks: [],
  };
  const video = subtitleFetchVideo(subtitleFetchTarget(show, "ep-s4e3"));

  it("reads the episode's frame rate and its source format's length", () => {
    expect(video).toEqual(PAL_EPISODE);
    const noSource = { ...show, formats: [{ fileId: "f-s4e3", durationSeconds: 1205.9 }, { fileId: "f-s4e3", durationSeconds: 1100 }] };
    expect(subtitleFetchVideo(subtitleFetchTarget(noSource, "ep-s4e3"))?.durationSeconds).toBe(1205.9);
    expect(subtitleFetchVideo(subtitleFetchTarget({ ...show, formats: [] }, "ep-s4e3"))?.durationSeconds).toBeNull();
  });

  const recording = () => {
    const uploads: Array<{ content: string; format: string }> = [];
    const deps = {
      download: async () => ({ format: "srt", content: B99_SRT }),
      upload: async (content: string, format: string) => (uploads.push({ content, format }), "obj/new"),
      addTrack: async () => {},
      rememberChoice: async () => {},
      writeTiming: async () => {},
      removeTrack: async () => {},
      objectInUse: async () => false,
      deleteObject: async () => {},
      video,
    };
    return { uploads, deps };
  };

  it("Get subtitles stores the 23.976 file retimed to 25 fps", async () => {
    const [entry] = buildSubtitleEntries({ candidates: [candidate(7, 23.976)], libraryFrameRate: 25, uiLanguage: "en", labels });
    const { uploads, deps } = recording();
    await storeFetchedSubtitle(entry!, () => {}, deps);
    console.info("[subtitle-retime.test] stored", JSON.stringify(uploads));
    // The whole file first, then its pieces, cut from the retimed text.
    expect(uploads).toHaveLength(5);
    expect(uploads[0]?.content).toBe(retimeSubtitleText(B99_SRT, "srt", FILM_TO_PAL)?.content);
  });

  it("Try another version stores the 29.97 file retimed to 25 fps", async () => {
    const { uploads, deps } = recording();
    await replaceFetchedSubtitle({ id: "t1", language: "en", label: "English", source: "fetched:7", objectKey: "obj/old" }, candidate(8, 29.97), () => {}, deps);
    console.info("[subtitle-retime.test] replaced", JSON.stringify(uploads));
    expect(uploads[0]?.content).toContain("00:19:58,226 --> 00:20:00,623");
  });
});

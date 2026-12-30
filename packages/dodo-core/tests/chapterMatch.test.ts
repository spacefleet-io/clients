/**
 * @test-id DODO-CORE-CHAPTER-MATCH-001
 * @level unit
 * @req DODO-SYNC-03[dodo]
 * @req DODO-SYNC-07[dodo]
 * @why Switching between the ebook and its audiobook must land in the same chapter, though the two rarely list the same chapters.
 * @covers packages/dodo-core/src/chapterMatch.ts, packages/dodo-core/src/chapters.ts
 */
import { describe, expect, it } from "bun:test";
import { type ChapterMatch, matchChapters, msOfShare, shareOfMs } from "../src/chapterMatch";
import { chapterListOf, MAX_CHAPTERS } from "../src/chapters";

/** Chapters of these lengths, starting one after the other, as shares of the whole. */
const textOf = (chapters: readonly (readonly [title: string, length: number])[]) => {
  const total = chapters.reduce((sum, [, length]) => sum + length, 0);
  let start = 0;
  return chapters.map(([title, length]) => {
    const chapter = { title, start: start / total };
    start += length;
    return chapter;
  });
};
const recordingOf = (chapters: readonly (readonly [title: string, seconds: number])[]) => {
  let startMs = 0;
  const list = chapters.map(([title, seconds]) => {
    const chapter = { title, startMs };
    startMs += Math.round(seconds * 1000);
    return chapter;
  });
  return { chapters: list, durationMs: startMs };
};
const matched = (match: ChapterMatch | null): ChapterMatch => {
  expect(match).not.toBeNull();
  return match!;
};

// "The Time Machine": the ebook of Project Gutenberg, in bytes, and the recording of LibriVox, in seconds.
const TIME_MACHINE_TEXT = textOf([
  ["The Time Machine", 5152], ["I Introduction", 11336], ["II The Machine", 8633], ["III The Time Traveller Returns", 12331],
  ["IV Time Travelling", 12557], ["V In the Golden Age", 10180], ["VI The Sunset of Mankind", 13537], ["VII A Sudden Shock", 13414],
  ["VIII Explanation", 24431], ["IX The Morlocks", 12666], ["X When Night Came", 14661], ["XI The Palace of Green Porcelain", 14616],
  ["XII In the Darkness", 14879], ["XIII The Trap of the White Sphinx", 6831], ["XIV The Further Vision", 11268],
  ["XV The Time Traveller’s Return", 3438], ["XVI After the Story", 8587], ["Epilogue", 2247], ["THE FULL PROJECT GUTENBERG LICENSE", 20161],
]);
const TIME_MACHINE_STARTS = [0, 1280.4, 2109.2, 3002.8, 4552.2, 7108.3, 7968.9, 8978.8, 9993.1, 11008.2, 11473.5, 12287.2, 13186.5];
const TIME_MACHINE_SOUND = recordingOf(TIME_MACHINE_STARTS.slice(0, -1).map((start, index) => [`Chapter ${index + 1}`, TIME_MACHINE_STARTS[index + 1]! - start]));

describe("chapters of an ebook and its audiobook", () => {
  it("finds the chapters a recording joins under other numbers, past the title page and the licence", () => {
    const match = matched(matchChapters(TIME_MACHINE_TEXT, TIME_MACHINE_SOUND));
    const startOf = (roman: string) => TIME_MACHINE_TEXT.find(({ title }) => title.startsWith(`${roman} `))!.start;
    const pairs = [["I", 0], ["III", 1], ["IV", 2], ["V", 3], ["VII", 4], ["IX", 5], ["X", 6], ["XI", 7], ["XII", 8], ["XIII", 9], ["XIV", 10], ["XV", 11]] as const;
    for (const [roman, index] of pairs) {
      const { startMs } = TIME_MACHINE_SOUND.chapters[index]!;
      expect(msOfShare(match, startOf(roman))).toBe(startMs);
      expect(shareOfMs(match, startMs)).toBeCloseTo(startOf(roman), 9);
    }
    // The licence is not read aloud.
    expect(msOfShare(match, 0.99)).toBe(TIME_MACHINE_SOUND.durationMs);
  });

  it("follows the names where the reader took another pace", () => {
    const text = textOf([["Preface", 10], ["The Storm", 40], ["The Island", 30], ["The Return", 20]]);
    const sound = recordingOf([["Opening credits", 20], ["The storm", 700], ["The island", 380], ["The return", 260]]);
    const match = matched(matchChapters(text, sound));
    expect(msOfShare(match, text[2]!.start)).toBe(sound.chapters[2]!.startMs);
    expect(msOfShare(match, text[3]!.start)).toBe(sound.chapters[3]!.startMs);
    // Halfway through a chapter in one is halfway through it in the other.
    expect(msOfShare(match, (text[2]!.start + text[3]!.start) / 2)).toBe((sound.chapters[2]!.startMs + sound.chapters[3]!.startMs) / 2);
  });

  it("finds a chapter the recording cuts in several tracks", () => {
    const text = textOf([["One", 60], ["Two", 30], ["Three", 45]]);
    const sound = recordingOf([["Track 1", 310], ["Track 2", 290], ["Track 3", 300], ["Track 4", 240], ["Track 5", 215]]);
    const match = matched(matchChapters(text, sound));
    expect(msOfShare(match, text[1]!.start)).toBe(sound.chapters[2]!.startMs);
    expect(msOfShare(match, text[2]!.start)).toBe(sound.chapters[3]!.startMs);
  });

  it("goes and comes back to the same place", () => {
    const match = matched(matchChapters(TIME_MACHINE_TEXT, TIME_MACHINE_SOUND));
    for (const share of [0.1, 0.33, 0.5, 0.72, 0.85]) expect(shareOfMs(match, msOfShare(match, share))).toBeCloseTo(share, 5);
  });

  it("matches nothing when a recording lists no chapters, or those of another book", () => {
    expect(matchChapters(TIME_MACHINE_TEXT, recordingOf([["The Time Machine", 13186]]))).toBeNull();
    expect(matchChapters([], TIME_MACHINE_SOUND)).toBeNull();
    expect(matchChapters(textOf([["a", 5], ["b", 80], ["c", 15]]), recordingOf([["d", 450], ["e", 60], ["f", 490]]))).toBeNull();
  });
});

describe("the chapters kept of a contents page", () => {
  it("keeps the finest title of a place, and drops the finest levels of a list too long", () => {
    expect(chapterListOf([{ title: "Later", start: 0.5, level: 0 }, { title: "Part One", start: 0, level: 0 }, { title: "Chapter 1", start: 0, level: 1 }])).toEqual([
      { title: "Chapter 1", start: 0 },
      { title: "Later", start: 0.5 },
    ]);
    const verses = Array.from({ length: MAX_CHAPTERS }, (_, index) => ({ title: `verse ${index}`, start: (index + 0.5) / 500, level: 1 }));
    expect(chapterListOf([{ title: "Genesis", start: 0, level: 0 }, ...verses])).toEqual([{ title: "Genesis", start: 0 }]);
  });
});

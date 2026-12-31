/**
 * @req DODO-SYNC-02[dodo]
 * @req DODO-SYNC-11[dodo]
 */
import { describe, expect, test } from "bun:test";
import { findTime, findWord, firstPiece, foldWords, indexText, withoutLoops, type HeardWord, type Sound } from "../src/findPlace";

/** The same numbers at every run. */
const numbers = (seed: number) => () => {
  seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
  return seed / 2_147_483_648;
};

/** A text where few words come back often and most seldom do, as in a language. */
const textOf = (count: number, seed = 1): string[] => {
  const next = numbers(seed);
  const letter = (from: string) => from[Math.floor(next() * from.length)]!;
  const vocabulary = Array.from({ length: 3_000 }, () =>
    Array.from({ length: 2 + Math.floor(next() * 3) }, () => letter("bcdfghlmnprtv") + letter("aeiou")).join("")
  );
  return Array.from({ length: count }, () => vocabulary[Math.floor(next() ** 3 * vocabulary.length)]!);
};

const SPEED = 2.5;
type Read = string | null;

/** A recording that reads `read`, one entry each 0.4 s; null is a moment without words. Every eighth word is misheard. */
const recordingOf = (read: readonly Read[], fileStarts = [0]) => {
  const pieces: { start: number; length: number }[] = [];
  const sound: Sound = {
    duration: read.length / SPEED,
    fileStarts,
    listen: (start, length) => {
      pieces.push({ start, length });
      const heard: HeardWord[] = [];
      for (let at = Math.ceil(start * SPEED); at < Math.min(read.length, (start + length) * SPEED); at += 1) {
        const word = read[at];
        if (word) heard.push({ word: at % 8 === 0 ? "zzzz" : word, start: at / SPEED, end: (at + 1) / SPEED });
      }
      return Promise.resolve(heard);
    },
  };
  return { sound, pieces };
};

const words = textOf(30_000);
const text = indexText(words);
const silence = (seconds: number) => Array.from({ length: seconds * SPEED }, () => null);

describe("finding the same place in an ebook and its recording", () => {
  test("words are compared without case, accents and punctuation", () => {
    expect(foldWords("L’Œuvre — déjà vue, Straße; ¿Mañana? één 24")).toEqual(["l", "oeuvre", "deja", "vue", "strasse", "manana", "een", "24"]);
  });

  test("a moment of the recording gives the word being read", async () => {
    // The recording starts with a minute that is not in the book.
    const { sound, pieces } = recordingOf([...textOf(60 * SPEED, 9), ...words]);
    const found = await findWord(text, sound, { time: 60 + 20_000 / SPEED, guess: 19_000 });
    expect(Math.abs(found!.word - 20_000)).toBeLessThanOrEqual(2);
    expect(pieces).toHaveLength(1);
  });

  test("a word gives the moment it is read, from a guess minutes away", async () => {
    const { sound } = recordingOf([...textOf(60 * SPEED, 9), ...words]);
    const found = await findTime(text, sound, { target: 12_345, guess: 12_345 / SPEED - 400 });
    expect(Math.abs(found!.time - (60 + 12_345 / SPEED))).toBeLessThan(1);
  });

  test("music at the expected place is listened past", async () => {
    const at = 10_000;
    const { sound } = recordingOf([...words.slice(0, at), ...silence(15), ...words.slice(at)]);
    const word = await findWord(text, sound, { time: at / SPEED + 14, guess: at });
    expect(word === null || Math.abs(word.word - at) <= 5 * SPEED).toBe(true);
    const time = await findTime(text, sound, { target: at + 5, guess: at / SPEED + 5 });
    expect(Math.abs(time!.time - ((at + 5) / SPEED + 15))).toBeLessThan(1);
  });

  test("a passage the recording leaves out has no moment", async () => {
    const { sound } = recordingOf([...words.slice(0, 10_000), ...words.slice(12_000)]);
    expect(await findTime(text, sound, { target: 11_000, guess: 11_000 / SPEED })).toBeNull();
  });

  test("a passage the ebook does not hold has no word", async () => {
    const { sound } = recordingOf([...words.slice(0, 10_000), ...textOf(300 * SPEED, 5), ...words.slice(10_000)]);
    expect(await findWord(text, sound, { time: 10_000 / SPEED + 150, guess: 10_000 })).toBeNull();
  });

  test("another book is never matched", async () => {
    const { sound } = recordingOf(textOf(30_000, 3));
    expect(await findWord(text, sound, { time: 5_000, guess: 12_500 })).toBeNull();
    expect(await findTime(text, sound, { target: 12_500, guess: 5_000 })).toBeNull();
  });

  test("a part of the book is enough, and the first piece is known before the text", async () => {
    const [from, to] = [8_000, 14_000];
    const part = indexText(words.slice(from, to), words.length);
    const { sound, pieces } = recordingOf(words);
    const at = 10_000;
    expect(Math.abs((await findWord(part, sound, { time: at / SPEED, guess: 1_500 }))!.word + from - at)).toBeLessThan(SPEED * 2);
    expect(pieces[0]).toEqual(firstPiece(sound, { time: at / SPEED }));
    pieces.length = 0;
    expect(Math.abs((await findTime(part, sound, { target: at - from, guess: 3_700 }))!.time - at / SPEED)).toBeLessThan(1);
    expect(pieces[0]).toEqual(firstPiece(sound, { guess: 3_700 }));
  });

  test("a piece never lies in two files of the recording", async () => {
    const edge = 4_000;
    const { sound, pieces } = recordingOf(words, [0, edge]);
    const found = await findTime(text, sound, { target: (edge + 2) * SPEED, guess: edge + 2 });
    expect(Math.abs(found!.time - (edge + 2))).toBeLessThan(1);
    expect((await findWord(text, sound, { time: edge + 4, guess: null }))!.word / SPEED).toBeCloseTo(edge + 4, 0);
    for (const { start, length } of pieces) expect(start >= edge || start + length <= edge).toBe(true);
  });

  test("a recogniser repeating itself says nothing", () => {
    const heard = ["once", "and", "so", "and", "so", "and", "so", "and", "so", "more"].map((word, at) => ({ word, start: at, end: at + 1 }));
    expect(withoutLoops(heard).map(({ word }) => word)).toEqual(["once", "more"]);
  });
});

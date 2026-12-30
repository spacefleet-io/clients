/**
 * @test-id DODO-CORE-RECORDING-PLAYER-001
 * @level unit
 * @req DODO-LISTEN-01[dodo]
 * @why A recorded audiobook plays from the profile's place, moves by seconds and by chapters across its files, keeps its
 *   place, and falls asleep faintly at the chosen time, a little before which the next listen resumes.
 * @covers packages/dodo-core/src/recordingPlayer.ts, packages/dodo-core/src/player.ts
 */
import { expect, test } from "bun:test";
import type { ReadingPlace } from "../src/positions";
import { createRecordingPlayer, type RecordingEvent, type RecordingPlayerOptions } from "../src/recordingPlayer";

/** Two files of 100 s; the second chapter runs from one into the other. */
const PARTS = [100, 100].map((seconds, index) => ({ name: `${index}.mp3`, sizeBytes: 1, durationMs: seconds * 1000 }));
const CHAPTERS = [
  { title: "One", startMs: 0 },
  { title: "", startMs: 60_000 },
  { title: "Three", startMs: 150_000 },
];

const setUp = (options: Partial<RecordingPlayerOptions> = {}) => {
  const calls: unknown[][] = [];
  const places: ReadingPlace[] = [];
  let heard: (event: RecordingEvent) => void = () => {};
  const w = {
    now: 1_000_000,
    may: true,
    calls,
    places,
    /** What the engine was asked since the last time. */
    asked: () => calls.splice(0),
    tell: (status: RecordingEvent["status"], seconds: number) =>
      heard({ status, part: seconds >= 100 ? 1 : 0, positionMs: (seconds % 100) * 1000 }),
    /** The engine plays on, a word each second. */
    listenOn: (from: number, to: number) => {
      for (let at = from; at <= to; at++) {
        w.now += 1000 / player.state().rate;
        w.tell("playing", at);
        if (player.state().status !== "playing") return;
      }
    },
    /** Lets the answer of `mayPlay` through. */
    settle: () => Promise.resolve(),
  };
  const ask = (name: string) => (...given: unknown[]) => void calls.push([name, ...given]);
  const player = createRecordingPlayer({
    parts: PARTS,
    chapters: CHAPTERS,
    engine: {
      load: ask("load"),
      play: ask("play"),
      pause: ask("pause"),
      seek: ask("seek"),
      setRate: ask("rate"),
      setVolume: ask("volume"),
      stop: ask("stop"),
      listen: (listener) => {
        heard = listener;
        return () => {
          heard = () => {};
        };
      },
    },
    place: null,
    keepPlace: (place) => void places.push(place),
    rate: 1,
    keepRate: () => {},
    mayPlay: async () => w.may,
    now: () => w.now,
    ...options,
  });
  return { w, player };
};
const place = (seconds: number): ReadingPlace => ({ cfi: `t:${seconds * 1000}`, fraction: seconds / 200 });

test("opens paused at the profile's place and plays from there, in the right file", async () => {
  const { w, player } = setUp({ place: place(120), rate: 1.5 });
  expect(player.state()).toMatchObject({ status: "paused", chapters: ["One", "", "Three"], chapter: 1, positionS: 60, durationS: 90, hasNextChapter: true });
  expect(w.asked()).toEqual([]);
  player.play();
  expect(player.state().status).toBe("loading");
  await w.settle();
  expect(w.asked()).toEqual([["load", { part: 1, positionMs: 20_000 }, { rate: 1.5, volume: 1 }]]);
  w.tell("playing", 121);
  expect(player.state()).toMatchObject({ status: "playing", positionS: 61 });
});

test("a place left in the book's text opens at the same share of the recording", () => {
  expect(setUp({ place: { cfi: "", fraction: 0.5 } }).player.state()).toMatchObject({ chapter: 1, positionS: 40 });
});

test("a refused start leaves it paused, and a pause wins over a late answer", async () => {
  const { w, player } = setUp();
  w.may = false;
  player.play();
  await w.settle();
  expect(player.state().status).toBe("paused");
  w.may = true;
  player.play();
  player.pause();
  await w.settle();
  expect(player.state().status).toBe("paused");
  expect(w.asked()).toEqual([]);
});

test("moves by seconds and by chapters, across files, before and after it plays", async () => {
  const { w, player } = setUp({ place: place(95) });
  player.skip(10);
  expect(player.state()).toMatchObject({ chapter: 1, positionS: 45 });
  player.play();
  await w.settle();
  expect(w.asked()).toEqual([["load", { part: 1, positionMs: 5_000 }, { rate: 1, volume: 1 }]]);
  w.tell("playing", 105);
  player.skip(-10);
  player.previousChapter();
  player.previousChapter();
  expect(player.state().chapter).toBe(0);
  player.previousChapter();
  player.goToChapter(2);
  player.nextChapter();
  player.seek(20);
  player.skip(1000);
  expect(w.asked()).toEqual([[0, 95_000], [0, 60_000], [0, 0], [0, 0], [1, 50_000], [1, 70_000], [1, 100_000]].map(([part, positionMs]) => ["seek", { part, positionMs }]));
});

test("the place left behind, told once more after a jump, is not shown", async () => {
  const { w, player } = setUp();
  player.play();
  await w.settle();
  w.tell("playing", 10);
  player.goToChapter(2);
  w.now += 500;
  w.tell("playing", 10.5);
  expect(player.state().chapter).toBe(2);
  w.tell("playing", 150);
  w.now += 5000;
  w.tell("playing", 40);
  expect(player.state()).toMatchObject({ chapter: 0, positionS: 40 });
});

test("keeps the place while it plays, and exactly where it is paused", async () => {
  const { w, player } = setUp();
  player.play();
  await w.settle();
  w.listenOn(1, 11);
  expect(w.places).toEqual([place(5), place(10)]);
  w.now += 500;
  player.pause();
  expect(w.places.at(-1)).toEqual(place(11.5));
  w.tell("paused", 11.5);
  expect(w.places).toHaveLength(3);
  player.close();
  expect(w.asked().slice(-2)).toEqual([["pause"], ["stop"]]);
});

test("the end is kept, and playing again starts the book anew", async () => {
  const { w, player } = setUp({ place: place(190) });
  player.play();
  await w.settle();
  w.tell("ended", 199);
  expect(player.state()).toMatchObject({ status: "ended", chapter: 2, positionS: 50 });
  expect(w.places).toEqual([place(200)]);
  w.asked();
  player.play();
  await w.settle();
  expect(w.asked()).toEqual([["seek", { part: 0, positionMs: 0 }], ["play"]]);
});

test("a failure keeps the place, and playing again loads it anew", async () => {
  const { w, player } = setUp();
  player.play();
  await w.settle();
  w.tell("playing", 30);
  w.tell("failed", 0);
  expect(player.state()).toMatchObject({ status: "failed", positionS: 30 });
  w.asked();
  player.play();
  await w.settle();
  expect(w.asked()).toEqual([["load", { part: 0, positionMs: 30_000 }, { rate: 1, volume: 1 }]]);
});

test("the sleep timer fades the sound, pauses, and goes back a little; the next listen has its full sound", async () => {
  const { w, player } = setUp({ place: place(60) });
  player.play();
  await w.settle();
  w.tell("playing", 60);
  player.setSleep({ minutes: 1 });
  w.asked();
  w.listenOn(61, 90);
  expect(w.asked()).toEqual([]);
  w.listenOn(91, 105);
  expect(w.asked().at(-1)).toEqual(["volume", 0.5]);
  w.listenOn(106, 130);
  expect(player.state()).toMatchObject({ status: "paused", sleep: null, chapter: 1, positionS: 30 });
  expect(w.asked().slice(-3)).toEqual([["pause"], ["seek", { part: 0, positionMs: 90_000 }], ["volume", 1]]);
  expect(w.places.at(-1)).toEqual(place(90));
  player.play();
  await w.settle();
  w.tell("playing", 90);
  expect(player.state()).toMatchObject({ status: "playing", sleep: null });
});

test("the timer at the end of the chapter stays in that chapter, follows a jump, and works at the end of the book", async () => {
  const { w, player } = setUp({ place: place(10), rate: 2 });
  player.play();
  await w.settle();
  w.tell("playing", 10);
  player.setSleep("chapter");
  player.goToChapter(1);
  w.listenOn(61, 170);
  expect(player.state()).toMatchObject({ status: "paused", sleep: null, chapter: 1, positionS: 30 });
  player.goToChapter(2);
  player.play();
  await w.settle();
  w.tell("playing", 150);
  player.setSleep("chapter");
  w.now += 25_000;
  w.tell("ended", 200);
  // Sixty seconds of the book are thirty of listening, but the chapter starts later.
  expect(player.state()).toMatchObject({ status: "paused", chapter: 2, positionS: 0 });
});

test("a start the listener did not ask for here asks first, and drops a timer that is over", async () => {
  const { w, player } = setUp();
  player.play();
  await w.settle();
  w.tell("playing", 10);
  player.setSleep({ minutes: 1 });
  w.tell("paused", 20);
  w.now += 3_600_000;
  w.asked();
  w.tell("playing", 25);
  expect(w.asked()).toEqual([["pause"]]);
  await w.settle();
  expect(w.asked()).toEqual([["play"]]);
  w.tell("playing", 26);
  expect(player.state()).toMatchObject({ status: "playing", positionS: 26, sleep: null });

  w.tell("paused", 30);
  w.may = false;
  w.asked();
  w.tell("loading", 30);
  await w.settle();
  expect(w.asked()).toEqual([["pause"]]);
  expect(player.state()).toMatchObject({ status: "paused", positionS: 30 });
});

test("an engine that comes back by itself after a failure is loaded anew, from where the listener went meanwhile", async () => {
  const { w, player } = setUp();
  player.play();
  await w.settle();
  w.tell("playing", 30);
  w.tell("failed", 0);
  w.asked();
  player.goToChapter(2);
  player.setRate(1.5);
  expect(w.asked()).toEqual([]);
  w.tell("loading", 30);
  await w.settle();
  expect(w.asked()).toEqual([["pause"], ["load", { part: 1, positionMs: 50_000 }, { rate: 1.5, volume: 1 }]]);
  w.tell("failed", 0);
  w.asked();
  player.close();
  expect(w.asked()).toEqual([["stop"]]);
});

test("a recording with one chapter has no chapter list; its bar covers the whole of it", () => {
  const { player } = setUp({ chapters: [{ title: "All", startMs: 0 }], place: place(110) });
  expect(player.state()).toMatchObject({ chapters: [], chapter: null, positionS: 110, durationS: 200, hasNextChapter: false });
});

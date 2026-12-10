/**
 * @test-id INGEST-REENCODE-SCHED-001
 * @req INGS-SOURCE-04
 * @level unit
 * @why The "damaged timestamps" modal told a user 6-10 min per file and ~1 h in total for 8 episodes; the import
 *      really took 15-21 min per file (3 encodes sharing the CPU, then the audio pass) and 55.6 min of wall time
 *      (3 lanes, not one after the other). The per-file and total times must come from the lane schedule.
 * @covers packages/ingest-core/src/reencodeSchedule.ts: scheduleReencodes
 */

import { describe, expect, it } from "vitest";
import { scheduleReencodes, type ReencodeWork } from "../src/reencodeSchedule";

const SUITE = "INGEST-REENCODE-SCHED-001";

const work = (id: string, overrides: Partial<ReencodeWork> = {}): ReencodeWork => ({
  id,
  durationSeconds: 3300,
  videoSpeeds: [6.2, 3.9, 3.2],
  audioSpeed: 20,
  ...overrides,
});

describe("scheduleReencodes", () => {
  it("one file runs alone: its video at the solo speed, then its audio pass", () => {
    const schedule = scheduleReencodes([work("a")], 3);
    console.info(`[${SUITE}:solo] ${JSON.stringify(schedule)}`);
    expect(schedule.files[0]!.seconds).toBeCloseTo(3300 / 6.2 + 3300 / 20, 6);
    expect(schedule.totalSeconds).toBeCloseTo(3300 / 6.2 + 3300 / 20, 6);
  });

  it("a file without audio to encode is its video alone", () => {
    const schedule = scheduleReencodes([work("a", { audioSpeed: null })], 1);
    expect(schedule.totalSeconds).toBeCloseTo(3300 / 6.2, 6);
  });

  it("files running together each go at the speed measured for that many encodes", () => {
    const schedule = scheduleReencodes([work("a"), work("b"), work("c")], 3);
    console.info(`[${SUITE}:three] ${JSON.stringify(schedule)}`);
    for (const file of schedule.files) expect(file.seconds).toBeCloseTo(3300 / 3.2 + 3300 / 20, 6);
    // Wall time is one file's time, not three.
    expect(schedule.totalSeconds).toBeCloseTo(3300 / 3.2 + 3300 / 20, 6);
  });

  it("one lane runs the files one after the other", () => {
    const schedule = scheduleReencodes([work("a"), work("b")], 1);
    expect(schedule.files[1]!.startSeconds).toBeCloseTo(schedule.files[0]!.finishSeconds, 6);
    expect(schedule.totalSeconds).toBeCloseTo(2 * (3300 / 6.2 + 3300 / 20), 6);
  });

  it("a file left running alone speeds up when the others finish", () => {
    // b is half as long: once it is done, a runs on alone at the solo speed.
    const schedule = scheduleReencodes([work("a", { audioSpeed: null }), work("b", { durationSeconds: 1650, audioSpeed: null })], 2);
    const together = 1650 / 3.9;
    const alone = (3300 - together * 3.9) / 6.2;
    expect(schedule.files[1]!.seconds).toBeCloseTo(together, 6);
    expect(schedule.files[0]!.seconds).toBeCloseTo(together + alone, 6);
  });

  it("uses the highest measured level when more encodes run than were measured", () => {
    const schedule = scheduleReencodes([work("a", { videoSpeeds: [5], audioSpeed: null }), work("b", { videoSpeeds: [5], audioSpeed: null })], 2);
    expect(schedule.totalSeconds).toBeCloseTo(3300 / 5, 6);
  });

  it("replays the live run: 8 episodes on 3 lanes take about 56 min, 15-21 min each", () => {
    // Speeds of that run (32-thread host, source lane cap 3, runtime log + job DB): libx264 ~6.2x alone (what the old
    // sample implied), ~3.9x two at a time, ~3.2x three at a time; the AAC pass ~20x. Real: extract steps 15.3-21.1 min,
    // last extract done 54.3 min after the first started.
    const schedule = scheduleReencodes(Array.from({ length: 8 }, (_, index) => work(`e${index}`)), 3);
    const minutes = schedule.files.map((file) => file.seconds / 60);
    console.info(`[${SUITE}:replay] perFileMin=${minutes.map((m) => m.toFixed(1)).join(",")} totalMin=${(schedule.totalSeconds / 60).toFixed(1)}`);
    for (const value of minutes) {
      expect(value).toBeGreaterThan(15);
      expect(value).toBeLessThan(22);
    }
    expect(schedule.totalSeconds / 60).toBeGreaterThan(50);
    expect(schedule.totalSeconds / 60).toBeLessThan(60);
  });
});

/**
 * @level unit
 * PAR-FIELD-04: the `parrot-main.log` line of a batch of measured tempos put the songs that change first and the
 * songs measured after, as "keeping the measured tempo of 7 song(s) (8 with a beat, 2 without)": 8 + 2 is not 7.
 * The measured songs now come first, with their split, then how many of them change.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bpmKeepLine } from "../src/main/bpmLog";

const SUITE = "parrot-bpm-keep-line";
const mainSource = readFileSync(join(__dirname, "../src/main/index.ts"), "utf8");

describe(`[${SUITE}]`, () => {
  it("@req PAR-FIELD-04 counts the measured songs, then the ones whose tempo changes", () => {
    const measured = [
      ...Array.from({ length: 8 }, (_, i) => ({ trackId: `beat-${i}`, bpm: 120 + i })),
      { trackId: "speech", bpm: null },
      { trackId: "rain", bpm: null },
    ];
    const line = bpmKeepLine(measured, 7);
    console.info(`[${SUITE}] line=${line}`);
    expect(line).toBe("[bpm] measured 10 song(s) (8 with a beat, 2 without); keeping the 7 whose tempo changes");
  });

  it("@req PAR-FIELD-04 the main process writes the kept batch's line through it", () => {
    const save = mainSource.slice(mainSource.indexOf("const saveBpm = "), mainSource.indexOf("const bpmGate = "));
    expect(save).toContain("log(bpmKeepLine(measured, ops.length));");
    expect(save).not.toContain("keeping the measured tempo of");
  });
});

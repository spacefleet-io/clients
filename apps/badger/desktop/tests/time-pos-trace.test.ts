// @bugfix @regression-proof Bugsink BADGER-DESKTOP-5: a seek back was logged as a warning, and with error reports on
// every warning line becomes a Bugsink issue and an alert (REL-LOG-06). A backward jump needs nobody (REL-LOG-41).
import { describe, expect, it } from "vitest";
import { createTimePosTrace } from "@/lib/timePosTrace";

type Line = { level: "info" | "warn" | "debug"; fields: unknown; msg: string | undefined };

const recordingLog = () => {
  const lines: Line[] = [];
  const at = (level: Line["level"]) => (fields: unknown, msg?: string) => {
    lines.push({ level, fields, msg });
  };
  return { lines, log: { info: at("info"), warn: at("warn"), debug: at("debug") } };
};

const trace = (windowHidden: boolean) => {
  const { lines, log } = recordingLog();
  let clock = 0;
  const push = createTimePosTrace({ log, lifecycleKind: () => "playing", windowHidden: () => windowHidden, now: () => clock });
  const feed = (values: number[]) => {
    for (const value of values) {
      clock += 100;
      push(value);
      console.info(`[time-pos-trace.test] t=${clock}ms time-pos=${value} lines=${lines.length}`);
    }
  };
  const dump = () => console.info(`[time-pos-trace.test] lines: ${JSON.stringify(lines)}`);
  return { lines, feed, dump };
};

describe("createTimePosTrace", () => {
  it.each([false, true])("logs a seek back as info, never as a warning (window hidden: %s)", (hidden) => {
    const { lines, feed, dump } = trace(hidden);
    feed([600, 600.1, 600.2, 590.2, 590.3]);
    dump();
    expect(lines.filter((line) => line.level === "warn")).toEqual([]);
    const jump = lines.find((line) => line.msg === "time-pos RETROGRADE jump (segment reset or seek)");
    expect(jump?.level).toBe("info");
    expect(jump?.fields).toEqual({ from: 600.2, to: 590.2, jumpSec: 10, lifecycleKind: "playing" });
  });

  it.each([
    { hidden: false, level: "info", msg: "time-pos sample" },
    { hidden: true, level: "debug", msg: "time-pos sample (hidden)" },
  ])("logs the 1 Hz sample at $level (window hidden: $hidden)", ({ hidden, level, msg }) => {
    const { lines, feed, dump } = trace(hidden);
    feed(Array.from({ length: 25 }, (_, i) => 10 + i / 10));
    dump();
    expect(lines.map((line) => ({ level: line.level, msg: line.msg }))).toEqual([
      { level, msg },
      { level, msg },
    ]);
  });

  it("does not report steady playback or a step back of 1 s or less as a jump", () => {
    const { lines, feed, dump } = trace(false);
    feed([10, 10.1, 10.2, 9.3, 9.4]);
    dump();
    expect(lines.some((line) => line.msg?.includes("RETROGRADE"))).toBe(false);
  });
});

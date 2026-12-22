// @bugfix @regression-proof mpv-picture-budget-reported-as-fault (Bugsink BADGER-DESKTOP-52, 2026-12-22): on a slow
// connection the first picture came after the ready gate's 5 s budget, and the gate warned, which files an alert.
// Drives the gate with the real `pollVoConfigured` against a fake mpv and a fake clock.
import { describe, expect, it } from "vitest";
import { pollVoConfigured } from "@space/mpv-protocol";
import { PICTURE_BUDGET_MS, PICTURE_FAULT_MS, waitForPicture } from "../src/renderer/src/lib/pictureGate";

const run = async (options: { pictureAtMs: number; inactiveAtMs?: number }) => {
  let clock = 0;
  const now = () => clock;
  const sleep = async (ms: number) => {
    clock += ms;
  };
  const lines: Array<{ level: "info" | "warn"; message: string; atMs: number }> = [];
  const line = (level: "info" | "warn") => (fields: Record<string, unknown>, message: string) => {
    console.info(`[picture-gate] t=${clock} ${level} ${message} ${JSON.stringify(fields)}`);
    lines.push({ level, message, atMs: clock });
  };
  const send = async (command: unknown) =>
    JSON.stringify(command).includes("vo-configured") ? { data: clock >= options.pictureAtMs } : { data: null };
  const { shown, late } = await waitForPicture({
    wait: (budgetMs) => pollVoConfigured(budgetMs, send as never, sleep, now),
    active: () => clock < (options.inactiveAtMs ?? Number.POSITIVE_INFINITY),
    log: { info: line("info"), warn: line("warn") },
    path: "launch",
    startedAtMs: 0,
    now,
  });
  const outcome = late === null ? null : await late;
  return { shown, outcome, warnings: lines.filter((l) => l.level === "warn") };
};

describe("waitForPicture", () => {
  it("a picture within the budget opens the gate with no watch left behind", async () => {
    expect(await run({ pictureAtMs: 800 })).toEqual({ shown: true, outcome: null, warnings: [] });
  });

  it("a picture that comes after the budget (slow connection) is not reported", async () => {
    expect(await run({ pictureAtMs: 14_000 })).toEqual({ shown: false, outcome: "shown-late", warnings: [] });
  });

  it("a picture that never comes is reported once, only after the fault time", async () => {
    const result = await run({ pictureAtMs: Number.POSITIVE_INFINITY });
    expect(result.outcome).toBe("not-shown");
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]?.atMs).toBeGreaterThanOrEqual(PICTURE_FAULT_MS);
  });

  it("a player closed while the gate waits is not reported", async () => {
    const result = await run({ pictureAtMs: Number.POSITIVE_INFINITY, inactiveAtMs: PICTURE_BUDGET_MS - 1_000 });
    expect(result).toEqual({ shown: false, outcome: "superseded", warnings: [] });
  });

  it("a newer load's picture does not count for the load it replaced", async () => {
    const result = await run({ pictureAtMs: 12_000, inactiveAtMs: 9_000 });
    expect(result).toEqual({ shown: false, outcome: "superseded", warnings: [] });
  });
});

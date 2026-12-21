import { describe, expect, it } from "vitest";

import {
  METADATA_APPLIED_BUDGET_MS,
  METADATA_APPLIED_FAULT_MS,
  type MetadataCounts,
  type MetadataExpectation,
  watchMetadataApplied,
} from "../src/renderer/src/lib/metadataAppliedWatch";

/**
 * @bugfix @regression-proof mpv-metadata-budget-reported-as-fault (alert run z0ijd9, Bugsink badger-desktop issue
 * 7be43076, Badger 0.1.200): a quality-switch reload on a busy host warned "loadfile metadata not fully applied
 * within budget (best-effort)" 5 s after the gate, while sf.lua was still adding 19 subtitles one by one. Every
 * warning is a Bugsink issue and an alert (REL-LOG-06), so metadata that lands late must log at info; only metadata
 * still missing at the fault ceiling warns, with the counts sent and the counts mpv lists.
 *
 * These tests run the real `watchMetadataApplied` the engine's launch and reload ready gates call, on a fake clock.
 */

const TAG = "[metadata-applied-watch]";
const EXPECTED: MetadataExpectation = { expectedExternalSubtitles: 19, expectedChapters: 3 };

type LogCall = { level: "info" | "warn"; fields: Record<string, unknown>; message: string };

/** A fake mpv whose metadata lands `landsAtMs` after the gate (null: never), polled on a fake clock. */
const fakeMpv = (landsAtMs: number | null) => {
  let clock = 0;
  const calls: LogCall[] = [];
  const counts = (): MetadataCounts =>
    landsAtMs !== null && clock >= landsAtMs ? { externalSubtitles: 19, chapters: 3 } : { externalSubtitles: 3, chapters: 3 };
  return {
    calls,
    now: () => clock,
    wait: async (_expected: MetadataExpectation, budgetMs: number) => {
      const end = clock + budgetMs;
      while (clock < end) {
        if (counts().externalSubtitles >= 19) return true;
        clock += 100;
      }
      return counts().externalSubtitles >= 19;
    },
    readCounts: async () => counts(),
    log: {
      info: (fields: Record<string, unknown>, message: string) => calls.push({ level: "info", fields, message }),
      warn: (fields: Record<string, unknown>, message: string) => calls.push({ level: "warn", fields, message }),
    },
  };
};

const run = (mpv: ReturnType<typeof fakeMpv>, active: () => boolean = () => true) =>
  watchMetadataApplied({
    expected: EXPECTED,
    wait: mpv.wait,
    active,
    readCounts: mpv.readCounts,
    log: mpv.log,
    path: "loadfile",
    startedAtMs: 0,
    now: mpv.now,
  });

describe("watchMetadataApplied (MPV ready gate metadata, REL-LOG-06)", () => {
  it("metadata applied within the budget logs nothing", async () => {
    const mpv = fakeMpv(1_000);
    const outcome = await run(mpv);
    console.info(`${TAG} in-budget outcome=${outcome} calls=${JSON.stringify(mpv.calls)}`);
    expect(outcome).toBe("applied");
    expect(mpv.calls).toEqual([]);
  });

  it("metadata landing after the 5 s budget logs at info and never warns", async () => {
    const mpv = fakeMpv(METADATA_APPLIED_BUDGET_MS + 2_000);
    const outcome = await run(mpv);
    console.info(`${TAG} late outcome=${outcome} calls=${JSON.stringify(mpv.calls)}`);
    expect(outcome).toBe("applied-late");
    expect(mpv.calls.filter((call) => call.level === "warn")).toEqual([]);
    expect(mpv.calls.at(-1)?.message).toBe("loadfile metadata applied late");
    expect(mpv.calls[0]?.fields.live).toEqual({ externalSubtitles: 3, chapters: 3 });
  });

  it("metadata still missing at the fault ceiling warns once, with what was sent and what mpv lists", async () => {
    const mpv = fakeMpv(null);
    const outcome = await run(mpv);
    console.info(`${TAG} never outcome=${outcome} calls=${JSON.stringify(mpv.calls)}`);
    expect(outcome).toBe("not-applied");
    const warns = mpv.calls.filter((call) => call.level === "warn");
    expect(warns).toHaveLength(1);
    expect(warns[0]?.fields).toMatchObject({
      expectedExternalSubtitles: 19,
      expectedChapters: 3,
      live: { externalSubtitles: 3, chapters: 3 },
    });
    expect(warns[0]?.fields.elapsedMs).toBeGreaterThanOrEqual(METADATA_APPLIED_FAULT_MS);
  });

  it("a player closed or a newer load during the watch ends it at info", async () => {
    const mpv = fakeMpv(null);
    let active = true;
    const outcome = await watchMetadataApplied({
      expected: EXPECTED,
      wait: async (expected, budgetMs) => {
        const applied = await mpv.wait(expected, budgetMs);
        active = false;
        return applied;
      },
      active: () => active,
      readCounts: mpv.readCounts,
      log: mpv.log,
      path: "launch",
      startedAtMs: 0,
      now: mpv.now,
    });
    console.info(`${TAG} superseded outcome=${outcome} calls=${JSON.stringify(mpv.calls)}`);
    expect(outcome).toBe("superseded");
    expect(mpv.calls.filter((call) => call.level === "warn")).toEqual([]);
  });
});

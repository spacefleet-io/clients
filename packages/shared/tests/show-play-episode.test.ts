// @req LIB-DETAIL-01
import { describe, expect, it } from "vitest";
import { pickShowPlayEpisode, SHOW_PLAY_RULE, type ShowEpisodeSave } from "../src/showPlayEpisode";

type Ep = { id: string; file: boolean };
const ep = (id: string, file = true): Ep => ({ id, file });
const hasFile = (episode: Ep) => episode.file;
const at = (iso: string) => Date.parse(iso);
const saves =
  (map: Record<string, ShowEpisodeSave>) =>
  (episode: Ep): ShowEpisodeSave | undefined =>
    map[episode.id];

describe("a show's main Play episode (LIB-DETAIL-01)", () => {
  const eps = [ep("s1e1"), ep("s1e2", false), ep("s1e3"), ep("s1e4")];

  it("nothing started: the first episode with a file, under either rule", () => {
    for (const rule of ["earliest-unfinished", "latest-part-watched"] as const) {
      expect(pickShowPlayEpisode(eps, { hasFile, saveOf: () => undefined, rule })?.id).toBe("s1e1");
    }
  });

  it("everything watched: back to the first episode with a file, under either rule", () => {
    const watched = saves({ s1e1: { progressPct: 99, savedAtMs: 1 }, s1e3: { progressPct: 96, savedAtMs: 2 }, s1e4: { progressPct: 100, savedAtMs: 3 } });
    for (const rule of ["earliest-unfinished", "latest-part-watched"] as const) {
      expect(pickShowPlayEpisode(eps, { hasFile, saveOf: watched, rule })?.id).toBe("s1e1");
    }
  });

  it("watched is credits-aware: past the credits counts as watched even under 95 %", () => {
    const saveOf = saves({ s1e1: { progressPct: 90, positionSeconds: 2700, durationSeconds: 3000, creditsStartSeconds: 2650, savedAtMs: 1 } });
    for (const rule of ["earliest-unfinished", "latest-part-watched"] as const) {
      expect(pickShowPlayEpisode(eps, { hasFile, saveOf, rule })?.id).toBe("s1e3");
    }
  });

  it("nothing when no episode has a file", () => {
    expect(pickShowPlayEpisode(eps, { hasFile: () => false, saveOf: () => undefined })).toBeNull();
  });
});

describe("earliest-unfinished: the first episode with a file not yet watched, recency ignored (66d80ac5a)", () => {
  it("[@bugfix][@regression-proof] 1% ghost touches on ep-3/ep-4 and 34% on ep-6: ep-3 wins", () => {
    const eps = ["ep-1", "ep-2", "ep-3", "ep-4", "ep-5", "ep-6"].map((id) => ep(id));
    const saveOf = saves({
      "ep-1": { progressPct: 99, savedAtMs: at("2026-05-25T08:00:00Z") },
      "ep-2": { progressPct: 99, savedAtMs: at("2026-05-25T08:30:00Z") },
      "ep-3": { progressPct: 1, savedAtMs: at("2026-05-25T09:00:00Z") },
      "ep-4": { progressPct: 1, savedAtMs: at("2026-05-25T09:05:00Z") },
      "ep-5": { progressPct: 99, savedAtMs: at("2026-05-25T09:30:00Z") },
      "ep-6": { progressPct: 34, savedAtMs: at("2026-05-25T10:00:00Z") },
    });
    expect(pickShowPlayEpisode(eps, { hasFile, saveOf, rule: "earliest-unfinished" })?.id).toBe("ep-3");
  });
});

/**
 * @bugfix @regression-proof
 * @req PLAY-RESUME-03
 * Chris, 2026-12-04: "Resume isn't device specific". The phone and TV resumed the episode last played on that device
 * (a hint kept on the device). The pick now reads only the synced resume points, so a save on the computer counts.
 */
describe("latest-part-watched: the newest synced part-watched save, from any device", () => {
  const eps = [ep("s1e1"), ep("s1e2"), ep("s1e3"), ep("s1e4", false)];

  it("the computer's later save wins over the phone's earlier one", () => {
    const saveOf = saves({
      s1e1: { progressPct: 40, savedAtMs: at("2026-12-03T21:00:00Z") }, // phone, last night
      s1e3: { progressPct: 20, savedAtMs: at("2026-12-04T09:30:00Z") }, // computer, this morning
    });
    const picked = pickShowPlayEpisode(eps, { hasFile, saveOf, rule: "latest-part-watched" });
    console.log("[show-play] latest part-watched ->", picked?.id);
    expect(picked?.id).toBe("s1e3");
  });

  it("[@bugfix][@regression-proof] a ghost touch under 2 % or a finished episode never counts as part-watched", () => {
    const saveOf = saves({
      s1e1: { progressPct: 40, savedAtMs: at("2026-12-03T21:00:00Z") },
      s1e2: { progressPct: 1, savedAtMs: at("2026-12-04T09:00:00Z") },
      s1e3: { progressPct: 99, savedAtMs: at("2026-12-04T10:00:00Z") },
    });
    expect(pickShowPlayEpisode(eps, { hasFile, saveOf, rule: "latest-part-watched" })?.id).toBe("s1e1");
  });

  it("[@bugfix][@regression-proof] a save with no time or a zero time loses to a dated one; a tie keeps show order", () => {
    const stale = saves({
      s1e1: { progressPct: 30, savedAtMs: at("2026-12-01T20:00:00Z") },
      s1e2: { progressPct: 30, savedAtMs: null },
      s1e3: { progressPct: 30, savedAtMs: 0 },
    });
    expect(pickShowPlayEpisode(eps, { hasFile, saveOf: stale, rule: "latest-part-watched" })?.id).toBe("s1e1");
    const tie = saves({ s1e2: { progressPct: 30, savedAtMs: 5 }, s1e3: { progressPct: 30, savedAtMs: 5 } });
    expect(pickShowPlayEpisode(eps, { hasFile, saveOf: tie, rule: "latest-part-watched" })?.id).toBe("s1e2");
  });

  it("continues a part-watched episode even without a file here (the app says why it cannot play)", () => {
    const saveOf = saves({ s1e4: { progressPct: 50, savedAtMs: 10 } });
    expect(pickShowPlayEpisode(eps, { hasFile, saveOf, rule: "latest-part-watched" })?.id).toBe("s1e4");
  });
});

describe("one rule for every Badger app", () => {
  it("[@bugfix][@regression-proof] apps use the in-order rule (Chris, 66d80ac5a), fed by the synced saves of any device", () => {
    expect(SHOW_PLAY_RULE).toBe("earliest-unfinished");
    // E1 finished and E2 half watched on the computer: a phone that never played the show picks E2 from the synced saves.
    const saveOf = saves({ s1e1: { progressPct: 99, savedAtMs: 1 }, s1e3: { progressPct: 40, savedAtMs: 2 } });
    expect(pickShowPlayEpisode(eps4(), { hasFile, saveOf })?.id).toBe("s1e3");
  });
});

function eps4(): Ep[] {
  return [ep("s1e1"), ep("s1e2", false), ep("s1e3"), ep("s1e4")];
}

// @req LIB-DETAIL-01
// @req PLAY-RESUME-03
import { describe, expect, it } from "vitest";
import {
  buildEpisodeResumeValue,
  nextEpisodeSaveSeq,
  parseEpisodeResumeValue,
  EPISODE_SAVE_WRITER,
} from "../src/playbackResume";
import {
  compareShowEpisodeSaves,
  DEFAULT_SHOW_PLAY_RULE,
  isShowPlayRule,
  pickShowPlayEpisode,
  SHOW_PLAY_RULES,
  type ShowEpisodeSave,
  type ShowPlayRule,
} from "../src/showPlayEpisode";

type Ep = { id: string; file: boolean };
const ep = (id: string, file = true): Ep => ({ id, file });
const hasFile = (episode: Ep) => episode.file;
const at = (iso: string) => Date.parse(iso);
const saves =
  (map: Record<string, ShowEpisodeSave>) =>
  (episode: Ep): ShowEpisodeSave | undefined =>
    map[episode.id];
const pick = (episodes: Ep[], map: Record<string, ShowEpisodeSave>, rule: ShowPlayRule, fileCheck = hasFile) =>
  pickShowPlayEpisode(episodes, { hasFile: fileCheck, saveOf: saves(map), rule })?.id ?? null;

const tenEpisodes = Array.from({ length: 10 }, (_, i) => ep(`s1e${i + 1}`));
const partWatched = (seq: number, savedAt = "2026-12-04T08:00:00Z", writer = "a"): ShowEpisodeSave => ({
  progressPct: 40,
  positionSeconds: 1200,
  durationSeconds: 3000,
  seq,
  savedAtMs: at(savedAt),
  writer,
});
const finished = (seq: number, savedAt = "2026-12-04T08:00:00Z", writer = "a"): ShowEpisodeSave => ({
  progressPct: 99,
  positionSeconds: 2970,
  durationSeconds: 3000,
  seq,
  savedAtMs: at(savedAt),
  writer,
});

describe("the Play button setting", () => {
  it("has two values and defaults to continue where I left off", () => {
    expect(SHOW_PLAY_RULES).toEqual(["continue", "show-order"]);
    expect(DEFAULT_SHOW_PLAY_RULE).toBe("continue");
    expect(isShowPlayRule("show-order")).toBe(true);
    expect(isShowPlayRule("latest")).toBe(false);
    expect(isShowPlayRule(undefined)).toBe(false);
  });
});

describe("a show's main Play episode, under either setting (LIB-DETAIL-01)", () => {
  const eps = [ep("s1e1"), ep("s1e2", false), ep("s1e3"), ep("s1e4")];

  it.each(SHOW_PLAY_RULES)("%s: nothing played → the first episode with a file", (rule) => {
    expect(pick(eps, {}, rule)).toBe("s1e1");
  });

  it.each(SHOW_PLAY_RULES)("%s: a ghost touch (< 2 %%) is not played", (rule) => {
    expect(pick(eps, { s1e3: { progressPct: 1, seq: 9, savedAtMs: 1 } }, rule)).toBe("s1e1");
  });

  it.each(SHOW_PLAY_RULES)("%s: nothing when no episode has a file", (rule) => {
    expect(pick(eps, {}, rule, () => false)).toBeNull();
  });

  it.each(SHOW_PLAY_RULES)("%s: watched is credits-aware (past the credits under 95 %%)", (rule) => {
    const map = { s1e1: { progressPct: 90, positionSeconds: 2700, durationSeconds: 3000, creditsStartSeconds: 2650, seq: 1, savedAtMs: 1 } };
    expect(pick(eps, map, rule)).toBe("s1e3");
  });
});

describe("continue where I left off (the default)", () => {
  it("eps 1–5 untouched, ep 6 part-watched → ep 6", () => {
    expect(pick(tenEpisodes, { s1e6: partWatched(1) }, "continue")).toBe("s1e6");
  });

  it("ep 6 finished → ep 7", () => {
    expect(pick(tenEpisodes, { s1e6: finished(1) }, "continue")).toBe("s1e7");
  });

  it("the latest save wins over an earlier part-watched episode", () => {
    expect(pick(tenEpisodes, { s1e2: partWatched(1), s1e5: partWatched(2) }, "continue")).toBe("s1e5");
    expect(pick(tenEpisodes, { s1e5: partWatched(1), s1e2: partWatched(2) }, "continue")).toBe("s1e2");
  });

  it("finished episode: the next one with a file, even if watched before", () => {
    const eps = [ep("s1e1"), ep("s1e2", false), ep("s1e3"), ep("s1e4")];
    expect(pick(eps, { s1e3: finished(1), s1e1: finished(2) }, "continue")).toBe("s1e3");
  });

  it("finished the last episode → the first unwatched episode with a file", () => {
    const eps = [ep("s1e1"), ep("s1e2"), ep("s1e3")];
    expect(pick(eps, { s1e3: finished(2), s1e1: finished(1) }, "continue")).toBe("s1e2");
  });

  it("latest episode part-watched but without a file here → the fallback", () => {
    const eps = [ep("s1e1"), ep("s1e2"), ep("s1e3", false)];
    expect(pick(eps, { s1e1: finished(1), s1e3: partWatched(2) }, "continue")).toBe("s1e2");
  });

  it("latest episode watched elsewhere without a file here still moves Play on", () => {
    const eps = [ep("s1e1"), ep("s1e2", false), ep("s1e3")];
    expect(pick(eps, { s1e2: finished(1) }, "continue")).toBe("s1e3");
  });

  it("clock skew: device B's clock is hours behind but it saved after syncing A → B's save wins", () => {
    // A (clock right) part-watches ep 2 at 20:00; B syncs it, then plays ep 5 with its clock reading 14:00.
    const map = {
      s1e2: partWatched(4, "2026-12-04T20:00:00Z", "device-a"),
      s1e5: partWatched(5, "2026-12-04T14:00:00Z", "device-b"),
    };
    expect(pick(tenEpisodes, map, "continue")).toBe("s1e5");
  });

  it("clock skew the other way: a fast clock does not win over a later save", () => {
    const map = {
      s1e2: partWatched(4, "2027-06-01T00:00:00Z", "device-a"),
      s1e5: partWatched(5, "2026-12-04T09:00:00Z", "device-b"),
    };
    expect(pick(tenEpisodes, map, "continue")).toBe("s1e5");
  });

  it("concurrent offline saves with the same seq → the later updatedAt, then the larger writer", () => {
    expect(
      pick(tenEpisodes, { s1e3: partWatched(7, "2026-12-04T09:00:00Z", "zz"), s1e8: partWatched(7, "2026-12-04T09:05:00Z", "aa") }, "continue")
    ).toBe("s1e8");
    expect(
      pick(tenEpisodes, { s1e3: partWatched(7, "2026-12-04T09:00:00Z", "zz"), s1e8: partWatched(7, "2026-12-04T09:00:00Z", "aa") }, "continue")
    ).toBe("s1e3");
    // Same answer whatever order the saves are listed in.
    const reversed = [...tenEpisodes].reverse();
    const map = { s1e3: partWatched(7, "2026-12-04T09:00:00Z", "zz"), s1e8: partWatched(7, "2026-12-04T09:00:00Z", "aa") };
    expect(pickShowPlayEpisode(reversed, { hasFile, saveOf: saves(map), rule: "continue" })?.id).toBe("s1e3");
  });

  it("a legacy save without seq loses to any save with one, whatever its time", () => {
    const legacy: ShowEpisodeSave = { progressPct: 40, savedAtMs: at("2030-01-01T00:00:00Z") };
    expect(pick(tenEpisodes, { s1e9: legacy, s1e4: partWatched(1) }, "continue")).toBe("s1e4");
  });

  it("legacy saves only: the later updatedAt wins", () => {
    const map = {
      s1e2: { progressPct: 40, savedAtMs: at("2026-12-01T00:00:00Z") },
      s1e7: { progressPct: 40, savedAtMs: at("2026-12-02T00:00:00Z") },
    };
    expect(pick(tenEpisodes, map, "continue")).toBe("s1e7");
  });
});

describe("in show order", () => {
  it("eps 1–5 untouched, ep 6 part-watched → ep 1", () => {
    expect(pick(tenEpisodes, { s1e6: partWatched(1) }, "show-order")).toBe("s1e1");
  });

  it("the first episode with a file not yet watched, recency ignored", () => {
    const map = { s1e1: finished(1), s1e2: partWatched(2), s1e3: partWatched(3) };
    expect(pick(tenEpisodes, map, "show-order")).toBe("s1e2");
  });

  it("everything watched → back to the first episode with a file", () => {
    const eps = [ep("s1e1", false), ep("s1e2"), ep("s1e3")];
    expect(pick(eps, { s1e2: finished(1), s1e3: finished(2) }, "show-order")).toBe("s1e2");
  });
});

describe("save order on disk (PLAY-RESUME-03)", () => {
  it("compares seq, then updatedAt, then writer", () => {
    const base: ShowEpisodeSave = { progressPct: 40, seq: 3, savedAtMs: 100, writer: "m" };
    expect(compareShowEpisodeSaves({ ...base, seq: 4, savedAtMs: 1 }, base)).toBeGreaterThan(0);
    expect(compareShowEpisodeSaves({ ...base, savedAtMs: 101, writer: "a" }, base)).toBeGreaterThan(0);
    expect(compareShowEpisodeSaves({ ...base, writer: "n" }, base)).toBeGreaterThan(0);
    expect(compareShowEpisodeSaves(base, { ...base })).toBe(0);
  });

  it("the next seq is one more than the show's highest, 1 when none has one", () => {
    expect(nextEpisodeSaveSeq([])).toBe(1);
    expect(nextEpisodeSaveSeq(['{"progressPct":40,"updatedAt":"x"}', null, undefined, "not json"])).toBe(1);
    expect(nextEpisodeSaveSeq(['{"progressPct":40,"seq":4}', { progressPct: 1, positionSeconds: null, durationSeconds: null, updatedAt: null, seq: 9 }])).toBe(10);
  });

  it("build and parse round-trip seq and writer; invalid ones are dropped", () => {
    const raw = buildEpisodeResumeValue({ progressPct: 40, updatedAt: "2026-12-04T09:00:00.000Z", positionSeconds: 1200, durationSeconds: 3000, seq: 5, writer: EPISODE_SAVE_WRITER });
    expect(parseEpisodeResumeValue(raw)).toEqual({
      progressPct: 40,
      positionSeconds: 1200,
      durationSeconds: 3000,
      updatedAt: "2026-12-04T09:00:00.000Z",
      seq: 5,
      writer: EPISODE_SAVE_WRITER,
    });
    expect(JSON.parse(buildEpisodeResumeValue({ progressPct: 40, updatedAt: "x", seq: 0, writer: "" }))).toEqual({ progressPct: 40, updatedAt: "x" });
    expect(parseEpisodeResumeValue('{"progressPct":40,"seq":-1,"writer":3}')).toMatchObject({ seq: null, writer: null });
    expect(EPISODE_SAVE_WRITER).toMatch(/^[a-z0-9]{8,}$/);
  });
});

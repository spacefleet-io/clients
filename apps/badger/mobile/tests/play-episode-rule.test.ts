// PLAY-RESUME-03: a show's Play follows the profile's "Play button" setting on the phone and the TV.
// @req PLAY-RESUME-03[badger-mobile]: the last-played episode is the save with the highest seq, never the device clock.
import { describe, expect, it } from "vitest";
import type { MediaDetails, MediaEpisode } from "@space/shared/libraryTypes";
import type { EpisodeResume } from "@space/shared/playbackResume";
import { playEpisode, uploadedEpisodeKeys } from "../src/lib/playback/episodeSelection";

const episode = (n: number): MediaEpisode =>
  ({ id: `ep${n}`, seasonNumber: 1, episodeNumber: n, name: `Episode ${n}`, uploaded: true }) as unknown as MediaEpisode;

// Listed out of order on purpose: the pick follows show order, not the server's list order. Episode 4 has no file.
const details = {
  id: "show",
  type: "tv",
  episodes: [episode(3), episode(1), episode(5), episode(4), episode(2)],
  files: [1, 2, 3, 5].map((n) => ({ season: 1, episode: n })),
} as unknown as MediaDetails;

const save = (pct: number, seq: number | undefined, updatedAt: string, writer?: string): EpisodeResume =>
  ({ progressPct: pct, positionSeconds: pct * 10, durationSeconds: 1000, updatedAt, seq, writer }) as EpisodeResume;

const pick = (resume: Record<string, EpisodeResume>, rule: "continue" | "show-order") =>
  playEpisode(details, resume, uploadedEpisodeKeys(details), rule)?.id ?? null;

describe("playEpisode under the profile's Play setting", () => {
  it("nothing played: both rules start the first episode with a file", () => {
    expect(pick({}, "continue")).toBe("ep1");
    expect(pick({}, "show-order")).toBe("ep1");
  });

  it("last-played unfinished: continue resumes it, show order plays the first episode not yet watched", () => {
    const resume = { ep1: save(100, 1, "2026-12-04T09:00:00Z"), ep2: save(30, 1, "2026-12-04T10:00:00Z"), ep3: save(50, 2, "2026-12-04T09:00:00Z") };
    expect(pick(resume, "continue")).toBe("ep3");
    expect(pick(resume, "show-order")).toBe("ep2");
  });

  it("last-played watched: continue plays the next episode with a file, skipping one without", () => {
    const resume = { ep1: save(100, 1, "2026-12-04T09:00:00Z"), ep2: save(30, 1, "2026-12-04T10:00:00Z"), ep3: save(100, 2, "2026-12-04T10:05:00Z") };
    expect(pick(resume, "continue")).toBe("ep5");
    expect(pick(resume, "show-order")).toBe("ep2");
  });

  it("clock skew: a later save from a device whose clock runs behind still wins by seq", () => {
    const resume = { ep2: save(40, 3, "2026-12-03T08:00:00Z"), ep3: save(40, 2, "2026-12-04T12:00:00Z") };
    expect(pick(resume, "continue")).toBe("ep2");
  });

  it("concurrent offline saves with equal seq: the later updatedAt wins, then the writer id", () => {
    expect(pick({ ep2: save(40, 2, "2026-12-04T10:00:00Z", "a"), ep3: save(40, 2, "2026-12-04T10:01:00Z", "b") }, "continue")).toBe("ep3");
    expect(pick({ ep2: save(40, 2, "2026-12-04T10:00:00Z", "b"), ep3: save(40, 2, "2026-12-04T10:00:00Z", "a") }, "continue")).toBe("ep2");
  });
});

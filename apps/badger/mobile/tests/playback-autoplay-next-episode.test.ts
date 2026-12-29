/**
 * @test-id MOBILE-PLAYBACK-AUTOPLAY-NEXT-EPISODE-001
 * @level unit
 *
 * PLAY-NEXT-01: when an episode ends the next one starts automatically; `getNextPlayableEpisode` says WHICH.
 * PLAY-SKIP-02: nothing starts it before the end: in the credits and in the last 15 s the pill
 * (`selectPillAction` / `stepAutoSkip`) waits for a press. The end-of-file card in `PlayerScreen`
 * (`countdown: settings.autoplayNextEpisode ? N : null`) starts it and is not covered here.
 */
import { describe, expect, it } from "vitest";
import { getNextPlayableEpisode } from "@space/shared/playableEpisodes";
import {
  createAutoSkipState,
  selectPillAction,
  stepAutoSkip,
  type PillConfig,
} from "../src/lib/playback/skipMarkers";

type Media = Parameters<typeof getNextPlayableEpisode>[0];

const DURATION = 1400;

/** A tv show with `count` playable episodes of season 1 (every episode has a file, format and audio track). */
const show = (count: number): Media => {
  const numbers = Array.from({ length: count }, (_, i) => i + 1);
  return {
    type: "tv",
    episodes: numbers.map((n) => ({ id: `ep-${n}`, seasonNumber: 1, episodeNumber: n, name: `Episode ${n}` })),
    files: numbers.map((n) => ({ id: `file-${n}`, season: 1, episode: n })),
    formats: numbers.map((n) => ({ id: `fmt-${n}`, fileId: `file-${n}`, initKey: "init", chunks: [{ key: "c" }] })),
    audioTracks: numbers.map((n) => ({ id: `aud-${n}`, episodeId: `ep-${n}`, initKey: "init", chunks: [{ key: "c" }] })),
  } as unknown as Media;
};

/** No credits marker, so the end-of-media fallback is the only next-episode trigger. */
const config = (over: Partial<PillConfig> = {}): PillConfig => ({
  markers: [],
  hasNextEpisode: true,
  autoplayNextEpisode: true,
  autoSkipIntro: false,
  ...over,
});

/** Plays one media-second per step from `from` to `to`; returns how many times the auto-start fired. */
const playThrough = (cfg: PillConfig, from: number, to: number) => {
  const state = createAutoSkipState();
  let fired = 0;
  for (let t = from; t <= to; t += 1) {
    const step = stepAutoSkip(state, { timePos: t, duration: DURATION, paused: false }, cfg);
    if (step.fire) fired += 1;
  }
  return { fired };
};

describe("which episode autoplay starts", () => {
  // @req PLAY-NEXT-01[badger-mobile,badger-tv]
  it("is the next playable episode of the one that ended, crossing no gaps and stopping after the last", () => {
    const media = show(3);
    expect(getNextPlayableEpisode(media, "ep-1")?.id).toBe("ep-2");
    expect(getNextPlayableEpisode(media, "ep-2")?.id).toBe("ep-3");
    expect(getNextPlayableEpisode(media, "ep-3"), "the last episode has nothing to autoplay").toBeNull();
  });
});

describe("the next-episode pill in the last 15 s of an episode without credits times", () => {
  /**
   * @bugfix mobile-next-episode-starts-before-the-end
   * @regression-proof
   * The pill started the next episode 5 s into the last 15 s, cutting the final ten seconds.
   * @req PLAY-NEXT-01[badger-mobile,badger-tv]
   */
  it("autoplay on: the pill is offered to tap and never starts the next episode before the end", () => {
    const cfg = config({ autoplayNextEpisode: true });
    const pill = selectPillAction(DURATION - 10, DURATION, cfg);
    const { fired } = playThrough(cfg, DURATION - 20, DURATION - 1);
    console.log("end of media, autoplay on", { pill, fired });
    expect(pill).toMatchObject({ kind: "next_episode", endOfMediaFallback: true, autoSkip: false });
    expect(fired).toBe(0);
  });

  // @req PLAY-NEXT-01[badger-mobile,badger-tv]
  it("autoplay off: the pill is still offered to tap but has no countdown and never starts the next episode by itself", () => {
    const cfg = config({ autoplayNextEpisode: false });
    const pill = selectPillAction(DURATION - 10, DURATION, cfg);
    expect(pill).toMatchObject({ kind: "next_episode", endOfMediaFallback: true, autoSkip: false, countdown: null });
    expect(playThrough(cfg, DURATION - 20, DURATION).fired).toBe(0);
  });

  // @req PLAY-NEXT-01[badger-mobile,badger-tv]
  it("the last episode (no next episode) never autostarts anything, autoplay on or off", () => {
    for (const autoplayNextEpisode of [true, false]) {
      const cfg = config({ autoplayNextEpisode, hasNextEpisode: false });
      expect(selectPillAction(DURATION - 10, DURATION, cfg)).toBeNull();
      expect(playThrough(cfg, DURATION - 20, DURATION).fired).toBe(0);
    }
  });

  // @req PLAY-NEXT-01[badger-mobile,badger-tv]
  it("nothing is offered before the final 15 s, so the next episode never starts mid-episode", () => {
    const cfg = config();
    expect(selectPillAction(DURATION - 16, DURATION, cfg)).toBeNull();
    expect(playThrough(cfg, 100, DURATION - 16).fired).toBe(0);
  });
});

describe("the credits pill waits for a press", () => {
  const credits = [{ type: "credits" as const, startSeconds: 1300, endSeconds: 1400 }];

  /**
   * @bugfix mobile-credits-skip-by-themselves
   * @regression-proof
   * @req PLAY-SKIP-02[badger-mobile,badger-tv]
   */
  it("autoplay on: the credits pill never starts the next episode by itself", () => {
    const cfg = config({ markers: credits, autoplayNextEpisode: true });
    const pill = selectPillAction(1310, DURATION, cfg);
    const { fired } = playThrough(cfg, 1295, 1399);
    console.log("credits marker, autoplay on", { pill, fired });
    expect(pill).toMatchObject({ kind: "next_episode", autoSkip: false });
    expect(fired).toBe(0);
  });

  // @req PLAY-NEXT-01[badger-mobile,badger-tv]
  it("autoplay off: the credits pill is still offered to tap but never starts the next episode by itself", () => {
    const cfg = config({ markers: credits, autoplayNextEpisode: false });
    const pill = selectPillAction(1310, DURATION, cfg);
    const { fired } = playThrough(cfg, 1295, 1399);
    console.log("credits marker, autoplay off", { pill, fired });
    expect(pill).toMatchObject({ kind: "next_episode", autoSkip: false, countdown: null });
    expect(fired, "autoplay off must stop the credits pill from auto-starting the next episode").toBe(0);
  });

  // @req PLAY-SKIP-02[badger-mobile,badger-tv]
  it("on the last episode Skip credits never fires by itself either", () => {
    const cfg = config({ markers: credits, hasNextEpisode: false });
    expect(selectPillAction(1310, DURATION, cfg)).toMatchObject({ kind: "skip_credits", autoSkip: false });
    expect(playThrough(cfg, 1295, 1399).fired).toBe(0);
  });
});

// @bugfix @regression-proof mpv-play-stream-ask-undoes-user-pause
//
// @req MPV-PAUSE-01[badger-desktop] @req ACCT-STREAM-08[badger-desktop]
//
// desktop-e2e 0.1.228 (run 104244): playback-subtitle-switch "picking French ..." timed out waiting for pause=true.
// mpv's log: Space pauses (the stream place is given back), Space plays, then the app's pause=true (to ask for the
// place) and the user's Space in the same millisecond, which toggled the app's pause into play, then the app's
// pause=false after the answer. The user's pause was lost and the film played on.
//
// Fix pinned here: a press on mpv's play / pause while the place is asked for takes the play back.
import { describe, expect, it } from "vitest";
import { createStreamAskAfterMpvPlay } from "../src/renderer/src/lib/mpvPlaybackResilience";

const TAG = "[mpv-stream-ask-pause]";

type FakeMpv = { paused: boolean; lastSent: boolean | null; userPauseAt: number | null };

/** An mpv whose Space key toggles `pause`, already playing after the user's press, and a stream place on hold. */
const harness = ({ paused = false } = {}) => {
  const state: FakeMpv = { paused, lastSent: null, userPauseAt: 1 };
  const events: string[] = [];
  const slot = Promise.withResolvers<"play" | "cancel">();
  const ask = createStreamAskAfterMpvPlay({
    readPause: async () => state.paused,
    sendPause: async (value) => {
      state.paused = value;
      state.lastSent = value;
      events.push(`app pause=${value}`);
      return true;
    },
    appPlayed: () => state.lastSent === false,
    lastUserPauseAt: () => state.userPauseAt,
    resumeStreamSlot: () => {
      events.push("place asked");
      return slot.promise;
    },
  });
  return {
    ask,
    state,
    events,
    space: () => {
      state.paused = !state.paused;
      events.push(`Space -> pause=${state.paused}`);
    },
    answer: (value: "play" | "cancel") => {
      events.push(`answer ${value}`);
      slot.resolve(value);
    },
  };
};

const settle = async () => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
};

const finish = async (h: { state: FakeMpv; events: string[] }, run: Promise<string>, name: string) => {
  const outcome = await run;
  console.info(`${TAG} ${name}: outcome=${outcome} paused=${h.state.paused} ${JSON.stringify(h.events)}`);
  return outcome;
};

describe("play pressed in mpv asks for the stream place and keeps a pause made meanwhile (MPV-PAUSE-01)", () => {
  it("plays on once the place is given", async () => {
    const h = harness();
    const run = h.ask.run();
    await settle();
    expect(h.state.paused).toBe(true);
    h.answer("play");
    expect(await finish(h, run, "plain play")).toBe("play");
    expect(h.state.paused).toBe(false);
    expect(h.ask.asking()).toBe(false);
  });

  it("a Space pressed while the place is asked for leaves mpv paused", async () => {
    const h = harness();
    const run = h.ask.run();
    await settle();
    h.space();
    h.answer("play");
    expect(await finish(h, run, "Space during the ask")).toBe("user-paused");
    expect(h.state.paused).toBe(true);
  });

  it("a Space during a long question is paused at once, and counts once", async () => {
    const h = harness();
    const run = h.ask.run();
    await settle();
    h.space();
    await Promise.all([h.ask.mpvPlayed(), h.ask.mpvPlayed()]);
    expect(h.state.paused).toBe(true);
    h.answer("play");
    expect(await finish(h, run, "Space reported before the answer")).toBe("user-paused");
    expect(h.state.paused).toBe(true);
  });

  it("the report of a Space and the answer arriving together count it once", async () => {
    const h = harness();
    const run = h.ask.run();
    await settle();
    h.space();
    const reported = h.ask.mpvPlayed();
    h.answer("play");
    await reported;
    expect(await finish(h, run, "report and answer together")).toBe("user-paused");
    expect(h.state.paused).toBe(true);
  });

  it("a second Space asks for play again", async () => {
    const h = harness();
    const run = h.ask.run();
    await settle();
    h.space();
    await h.ask.mpvPlayed();
    h.space();
    await h.ask.mpvPlayed();
    expect(h.state.paused).toBe(true);
    h.answer("play");
    expect(await finish(h, run, "Space twice")).toBe("play");
    expect(h.state.paused).toBe(false);
  });

  it("a stale play report while mpv is paused changes nothing", async () => {
    const h = harness();
    const run = h.ask.run();
    await settle();
    await h.ask.mpvPlayed();
    h.answer("play");
    expect(await finish(h, run, "stale report")).toBe("play");
    expect(h.state.paused).toBe(false);
  });

  it("Cancel at the limit stays paused, also after a Space", async () => {
    const h = harness();
    const run = h.ask.run();
    await settle();
    h.space();
    h.answer("cancel");
    expect(await finish(h, run, "Cancel after a Space")).toBe("cancel");
    expect(h.state.paused).toBe(true);
  });

  it("already paused again before the ask: no place is asked for", async () => {
    const h = harness({ paused: true });
    expect(await finish(h, h.ask.run(), "paused before the ask")).toBe("user-paused");
    expect(h.events).toEqual([]);
  });

  it("a pause made with the app's own button while the place is asked for is kept", async () => {
    const h = harness();
    const run = h.ask.run();
    await settle();
    h.state.userPauseAt = 2;
    h.answer("play");
    expect(await finish(h, run, "app pause during the ask")).toBe("user-paused");
    expect(h.state.paused).toBe(true);
  });

  it("the app's own play during the ask is not taken for a press in mpv", async () => {
    const h = harness();
    const run = h.ask.run();
    await settle();
    h.state.paused = false;
    h.state.lastSent = false;
    h.answer("play");
    expect(await finish(h, run, "app play during the ask")).toBe("play");
    expect(h.state.paused).toBe(false);
  });
});

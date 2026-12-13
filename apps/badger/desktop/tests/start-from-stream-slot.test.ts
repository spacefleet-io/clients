// @bugfix @regression-proof start-from-play-skips-stream-slot
//
// @req MPV-PAUSE-01[badger-desktop] @req ACCT-STREAM-08[badger-desktop]
//
// desktop-e2e 0.1.184 (run 79737, reproduced locally with mpv's log): movie-playback "a pause clicked right after play
// holds 10 times" failed in round 3 or 5. The app's own start on a live mpv (`startFrom`: detail page Play, Start over)
// sent pause:false without asking for the stream place a user pause had given back. The 1 s status poll then read
// mpv going paused→playing as play pressed in mpv itself, paused mpv (pause=true at 8.969 s) to ask for the place, the
// user's click on the picture 90 ms later cycled that pause into play, and the answer's pause:false (9.066 s) kept it
// playing: the user's pause was lost.
//
// Fix pinned here: `startPlayAfterStreamSlot` asks for the place first (like the player's play button), then plays;
// Cancel at the limit keeps mpv paused. Both alive-mpv paths of `startFrom` go through it.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { startPlayAfterStreamSlot } from "../src/renderer/src/lib/mpvPlaybackResilience";

const TAG = "[start-from-stream-slot]";

const harness = (answer: "play" | "cancel") => {
  const events: string[] = [];
  const slot = Promise.withResolvers<"play" | "cancel">();
  return {
    events,
    answer: () => {
      events.push(`slot.resume answered ${answer}`);
      slot.resolve(answer);
    },
    deps: {
      resumeStreamSlot: () => {
        events.push("slot.resume asked");
        return slot.promise;
      },
      sendPause: async (paused: boolean) => {
        events.push(`mpv pause=${paused}`);
        return true;
      },
    },
  };
};

// Lets the helper run every continuation it can without the slot's answer.
const drainMicrotasks = async () => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
};

describe("startFrom on a live mpv asks for the stream place before it plays (MPV-PAUSE-01, ACCT-STREAM-08)", () => {
  it("sends play only after the stream place is answered", async () => {
    const h = harness("play");
    const outcome = startPlayAfterStreamSlot({ autoplay: true, ...h.deps });
    await drainMicrotasks();
    console.info(`${TAG} before the answer: ${JSON.stringify(h.events)}`);
    expect(h.events).toEqual(["slot.resume asked"]);
    h.answer();
    expect(await outcome).toBe("play");
    console.info(`${TAG} after the answer: ${JSON.stringify(h.events)}`);
    expect(h.events).toEqual(["slot.resume asked", "slot.resume answered play", "mpv pause=false"]);
  });

  it("Cancel at the stream limit keeps mpv paused and never sends play", async () => {
    const h = harness("cancel");
    const outcome = startPlayAfterStreamSlot({ autoplay: true, ...h.deps });
    await drainMicrotasks();
    h.answer();
    expect(await outcome).toBe("cancel");
    console.info(`${TAG} cancel: ${JSON.stringify(h.events)}`);
    expect(h.events).toEqual(["slot.resume asked", "slot.resume answered cancel", "mpv pause=true"]);
  });

  it("a paused start asks nothing and pauses", async () => {
    const h = harness("play");
    expect(await startPlayAfterStreamSlot({ autoplay: false, ...h.deps })).toBe("paused");
    console.info(`${TAG} paused start: ${JSON.stringify(h.events)}`);
    expect(h.events).toEqual(["mpv pause=true"]);
  });

  it("both alive-mpv paths of startFrom go through it, never a bare pause command", () => {
    const source = readFileSync(resolve(process.cwd(), "src/renderer/src/lib/useMpvPlaybackEngine.ts"), "utf8");
    const start = source.indexOf("const startFrom = useCallback(");
    const end = source.indexOf("const prepareEpisodeStart = useCallback(", start);
    const body = start >= 0 && end > start ? source.slice(start, end) : "";
    const helperStart = source.indexOf("const playStartOnAliveMpv = useCallback(");
    const helper = helperStart >= 0 ? source.slice(helperStart, source.indexOf("}, [", helperStart)) : "";
    const uses = (body.match(/playStartOnAliveMpv\(autoplay\)/g) ?? []).length;
    const bare = (body.match(/sendPauseCommand\(/g) ?? []).length;
    console.info(`${TAG} startFrom body ${body.length} chars; playStartOnAliveMpv calls=${uses} bare pause commands=${bare}`);
    console.info(`${TAG} playStartOnAliveMpv body:\n${helper}`);
    expect(body.length).toBeGreaterThan(0);
    expect(uses).toBe(2);
    expect(bare).toBe(0);
    expect(helper).toMatch(/startPlayAfterStreamSlot\(\{[\s\S]*resumeStreamSlot: resumeDesktopStreamSlot/);
  });
});

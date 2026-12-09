/**
 * @level unit
 * `userPause`: the user's own pause and play on every mobile player (ACCT-STREAM-08). Pause pauses the player first,
 * then gives the place back; play asks the gate first and only then plays, staying paused on Cancel; a playback that
 * holds no place (played from disk) never touches the gate. The gate is a recording fake so the order of player and
 * gate calls is what the test sees.
 */
import { describe, expect, it } from "vitest";
import { userPause } from "../src/index";

const SUITE = "stream-slots.userPause";

const setup = (resumeAnswer: "play" | "cancel", streamed = true) => {
  const calls: string[] = [];
  const control = userPause({
    owner: "music",
    streamed: () => streamed,
    setPaused: async (paused) => {
      calls.push(paused ? "player.pause" : "player.play");
    },
    gate: {
      pause: async (owner) => {
        calls.push(`gate.pause:${owner}`);
      },
      resume: async () => {
        calls.push("gate.resume");
        return resumeAnswer;
      },
    },
    log: (event, fields) => console.info(`[${SUITE}] ${event} ${JSON.stringify(fields)}`),
  });
  return { calls, control };
};

describe("userPause", () => {
  it("@req ACCT-STREAM-08[badger-mobile,badger-tv,parrot] pause pauses the player, then gives the place back", async () => {
    const { calls, control } = setup("play");
    await control.pause();
    expect(calls).toEqual(["player.pause", "gate.pause:music"]);
  });

  it("@req ACCT-STREAM-08[badger-mobile,badger-tv,parrot] play asks for a place first, then plays", async () => {
    const { calls, control } = setup("play");
    expect(await control.play()).toBe("play");
    expect(calls).toEqual(["gate.resume", "player.play"]);
  });

  it("@req ACCT-STREAM-08[badger-mobile,badger-tv,parrot] Cancel at the limit leaves the player paused", async () => {
    const { calls, control } = setup("cancel");
    expect(await control.play()).toBe("cancel");
    console.info(`[${SUITE}] cancel calls ${JSON.stringify(calls)}`);
    expect(calls).toEqual(["gate.resume"]);
  });

  it("@req ACCT-STREAM-08[badger-mobile,badger-tv,parrot] toggle follows what the player shows: paused plays, playing pauses", async () => {
    const { calls, control } = setup("play");
    expect(await control.toggle(false)).toBe("paused");
    expect(await control.toggle(true)).toBe("play");
    expect(calls).toEqual(["player.pause", "gate.pause:music", "gate.resume", "player.play"]);
  });

  it("@req ACCT-STREAM-08[badger-mobile,badger-tv,parrot] a playback holding no place pauses and plays without the gate", async () => {
    const { calls, control } = setup("cancel", false);
    await control.pause();
    expect(await control.play()).toBe("play");
    expect(calls).toEqual(["player.pause", "player.play"]);
  });
});

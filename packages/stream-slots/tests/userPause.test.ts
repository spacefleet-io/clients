/**
 * @level unit
 * `userPause`: the user's own pause and play on every mobile player (ACCT-STREAM-08). Pause pauses the player first,
 * then gives the place back; play asks the gate first and only then plays, staying paused on Cancel; a playback that
 * holds no place (played from disk) never touches the gate. The gate is a recording fake so the order of player and
 * gate calls is what the test sees.
 */
import { setImmediate } from "node:timers/promises";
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

  /** A gate and a player whose answers the test releases one by one, to press again while the first press is under way. */
  const slowSetup = () => {
    const calls: string[] = [];
    const player = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const resume = Promise.withResolvers<"play" | "cancel">();
    const stop = Promise.withResolvers<void>();
    let sets = 0;
    const control = userPause({
      owner: "player",
      streamed: () => true,
      setPaused: (paused) => {
        calls.push(paused ? "player.pause" : "player.play");
        return player[sets++]?.promise ?? Promise.resolve();
      },
      gate: {
        pause: (owner) => {
          calls.push(`gate.pause:${owner}`);
          return stop.promise;
        },
        resume: () => {
          calls.push("gate.resume");
          return resume.promise;
        },
      },
      log: (event, fields) => console.info(`[${SUITE}] ${event} ${JSON.stringify(fields)}`),
    });
    return { calls, control, player, resume, stop };
  };

  it("@bugfix @regression-proof @req ACCT-STREAM-08[badger-mobile,badger-tv,parrot] a second press while the pause is under way plays, though the screen still shows playing", async () => {
    const { calls, control, player, resume, stop } = slowSetup();
    const first = control.toggle(false);
    player[0]!.resolve();
    await setImmediate();
    const second = control.toggle(false);
    player[1]!.resolve();
    stop.resolve();
    resume.resolve("play");
    expect(await first).toBe("paused");
    expect(await second).toBe("play");
    expect(calls).toEqual(["player.pause", "gate.pause:player", "gate.resume", "player.play"]);
    // Settled: the next press follows what the player shows again.
    expect(await control.toggle(true)).toBe("play");
  });

  it("@bugfix @regression-proof @req ACCT-STREAM-08[badger-mobile,badger-tv,parrot] play pressed before the player has paused keeps the place", async () => {
    const { calls, control, player, resume } = slowSetup();
    const first = control.toggle(false);
    const second = control.toggle(false);
    resume.resolve("play");
    player[0]!.resolve();
    player[1]!.resolve();
    await Promise.all([first, second]);
    console.info(`[${SUITE}] calls ${JSON.stringify(calls)}`);
    expect(calls).toEqual(["player.pause", "gate.resume", "player.play"]);
  });

  it("@bugfix @regression-proof @req ACCT-STREAM-08[badger-mobile,badger-tv,parrot] pause pressed while play waits for a place stays paused", async () => {
    const { calls, control, player, resume, stop } = slowSetup();
    const first = control.toggle(true);
    const second = control.toggle(true);
    resume.resolve("play");
    await setImmediate();
    player[0]!.resolve();
    stop.resolve();
    expect(await first).toBe("cancel");
    expect(await second).toBe("paused");
    expect(calls).toEqual(["gate.resume", "player.pause", "gate.pause:player"]);
  });

  it("@bugfix @req ACCT-STREAM-08[badger-mobile,badger-tv,parrot] a press that failed is forgotten", async () => {
    const { calls, control, player, stop } = slowSetup();
    const first = control.toggle(false);
    player[0]!.reject(new Error("mpv core is not live"));
    await expect(first).rejects.toThrow("mpv core is not live");
    player[1]!.resolve();
    stop.resolve();
    expect(await control.toggle(false)).toBe("paused");
    expect(calls).toEqual(["player.pause", "player.pause", "gate.pause:player"]);
  });

  it("@req ACCT-STREAM-08[badger-mobile,badger-tv,parrot] a playback holding no place pauses and plays without the gate", async () => {
    const { calls, control } = setup("cancel", false);
    await control.pause();
    expect(await control.play()).toBe("play");
    expect(calls).toEqual(["player.pause", "player.play"]);
  });
});

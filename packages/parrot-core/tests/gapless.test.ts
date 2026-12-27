import { describe, expect, it } from "bun:test";
import { GaplessEngine, type GaplessBuffer, type GaplessContext, type GaplessElement, type GaplessLimiter } from "../src/gapless";

// A fake audio clock: every source start is recorded, so the test reads exactly where each song was placed.
const SUITE = "[gapless]";
type Started = { url: string; at: number; offset: number; stopped: boolean };

const setup = (
  durations: Record<string, number>,
  options: { slowDecode?: Set<string>; limiter?: Promise<GaplessLimiter>; network?: { offline: boolean } } = {}
) => {
  const started: Started[] = [];
  const timers: { at: number; callback: () => void }[] = [];
  const pendingDecodes: (() => void)[] = [];
  let wall = 0;
  // Every change of a gain, in order: the gain node's number (0 = the player's level), how, and the value.
  const paramCalls: string[] = [];
  let gains = 0;
  const param = (id: number) => ({
    value: 1,
    setValueAtTime: (value: number, at: number) => paramCalls.push(`${id} set ${value.toFixed(4)} @${at}`),
    linearRampToValueAtTime: (value: number, at: number) => paramCalls.push(`${id} ramp ${value.toFixed(4)} @${at}`),
    setTargetAtTime: (value: number, at: number) => paramCalls.push(`${id} target ${value.toFixed(4)} @${at}`),
    cancelScheduledValues: (at: number) => paramCalls.push(`${id} cancel @${at}`),
  });
  const connections: string[] = [];
  const node = (name = "node") => ({ name, connect: (to: { name?: string }) => connections.push(`${name}->${to.name ?? "?"}`), disconnect: () => connections.push(`${name} disconnect`) });
  const ctx = {
    currentTime: 0,
    state: "running",
    destination: node("destination"),
    createGain: () => {
      const id = gains++;
      return { ...node(id === 0 ? "master" : `gain${id}`), gain: param(id) };
    },
    createBufferSource: () => {
      const source = {
        ...node(),
        buffer: null as (GaplessBuffer & { url: string }) | null,
        onended: null,
        record: null as Started | null,
        start(at: number, offset = 0) {
          source.record = { url: source.buffer!.url, at, offset, stopped: false };
          started.push(source.record);
        },
        stop() {
          if (source.record) source.record.stopped = true;
        },
      };
      return source;
    },
    createMediaElementSource: () => node(),
    decodeAudioData: async (bytes: ArrayBuffer) => {
      const url = new TextDecoder().decode(bytes);
      if (options.slowDecode?.has(url)) await new Promise<void>((resolve) => pendingDecodes.push(resolve));
      return { duration: durations[url]!, url };
    },
    resume: async () => {},
    suspend: async () => {},
  };
  // With the network gone (`options.network.offline`) the song's bytes cannot be fetched and the element cannot load
  // it: it reports an error, as Chromium's <audio> does. `breakStream` is a stream that fails mid-song (the storage
  // stopped answering): the element reports an error and stops, and refuses to play until it is given its source again.
  const listeners: Record<string, (() => void)[]> = {};
  const fire = (type: string) => {
    for (const listener of listeners[type] ?? []) listener();
  };
  let source = "";
  let broken = false;
  const element: GaplessElement & { played: string[] } = {
    get src() {
      return source;
    },
    set src(url: string) {
      source = url;
      broken = false;
    },
    crossOrigin: null,
    currentTime: 0,
    duration: NaN,
    paused: true,
    readyState: 4,
    played: [],
    play: async () => {
      if (options.network?.offline) {
        fire("error");
        throw new Error("NotSupportedError: offline");
      }
      if (broken) throw new Error("NotSupportedError: the source failed");
      element.paused = false;
      element.played.push(element.src);
    },
    pause: () => {
      element.paused = true;
    },
    removeAttribute: () => {},
    load: () => {},
    addEventListener: (type: string, listener: () => void) => {
      (listeners[type] ??= []).push(listener);
    },
  };
  const breakStream = () => {
    broken = true;
    element.paused = true;
    fire("error");
  };
  const endElement = () => {
    element.paused = true;
    fire("ended");
  };
  const events: string[] = [];
  const fetches: string[] = [];
  const engine = new GaplessEngine({
    createContext: () => ctx as unknown as GaplessContext,
    ...(options.limiter ? { createLimiter: () => options.limiter! } : {}),
    createElement: () => element,
    fetchBytes: async (url) => {
      fetches.push(url);
      if (options.network?.offline) throw new Error("Failed to fetch");
      return new TextEncoder().encode(url).buffer as ArrayBuffer;
    },
    setTimer: (callback, ms) => timers.push({ at: wall + ms, callback }),
    clearTimer: () => {},
    setRepeating: () => 0,
    clearRepeating: () => {},
    events: {
      onPlaying: (playing) => events.push(`playing ${playing}`),
      onTime: () => {},
      onDuration: () => {},
      onAdvance: (key) => events.push(`advance ${key}`),
      onEnd: () => events.push("end"),
      onError: (error) => events.push(`error ${String(error)}`),
      onStarted: () => events.push("started"),
      onBuffering: (waiting) => events.push(`buffering ${waiting ? "on" : "off"}`),
      onSeek: () => events.push("seek"),
      onFilling: (filling) => events.push(`filling ${filling ? "on" : "off"}`),
      log: (line) => console.info(SUITE, line),
    },
  });
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  const runTimers = (ms: number) => {
    wall += ms;
    for (const timer of timers.splice(0)) if (timer.at <= wall) timer.callback();
  };
  return { engine, ctx, started, events, element, breakStream, endElement, fetches, flush, runTimers, pendingDecodes, paramCalls, connections, fire };
};

describe("GaplessEngine (PAR-PLAY-03 item 1)", () => {
  // @req PAR-PLAY-03
  it("starts the next song on the audio clock at the exact sample the current one ends", async () => {
    const t = setup({ a: 200.123, b: 180 });
    t.engine.load({ key: 1, url: "a", durationMs: 200_123, gainDb: 0 });
    await t.flush();
    t.engine.setNext({ key: 2, url: "b", durationMs: 180_000, gainDb: 0 });
    await t.flush();
    const [a, b] = t.started;
    console.info(SUITE, "started", t.started);
    expect(a?.url).toBe("a");
    expect(b?.url).toBe("b");
    expect(b!.at - (a!.at - a!.offset + 200.123)).toBe(0);
    t.ctx.currentTime = b!.at;
    t.engine.tick();
    expect(t.events).toContain("advance 2");
    expect(t.engine.currentKey).toBe(2);
  });

  // @req PAR-PLAY-03
  it("re-joins the next song after a seek and after the next song changes", async () => {
    const t = setup({ a: 100, b: 50, c: 60 });
    t.engine.load({ key: 1, url: "a", durationMs: 100_000, gainDb: 0 });
    await t.flush();
    t.engine.setNext({ key: 2, url: "b", durationMs: 50_000, gainDb: 0 });
    await t.flush();
    t.ctx.currentTime = 10;
    t.engine.seek(90);
    const live = t.started.filter((s) => !s.stopped);
    console.info(SUITE, "after seek", live);
    expect(live.map((s) => s.url)).toEqual(["a", "b"]);
    expect(live[1]!.at).toBeCloseTo(live[0]!.at + 10, 9);
    t.engine.setNext({ key: 3, url: "c", durationMs: 60_000, gainDb: 0 });
    await t.flush();
    const now = t.started.filter((s) => !s.stopped);
    expect(now.map((s) => s.url)).toEqual(["a", "c"]);
    expect(now[1]!.at).toBeCloseTo(now[0]!.at + 10, 9);
  });

  // @req PAR-PLAY-03
  it("starts from the element when decoding is slow, then hands over and still joins the next song", async () => {
    const t = setup({ a: 100, b: 50 }, { slowDecode: new Set(["a"]) });
    t.engine.load({ key: 1, url: "a", durationMs: 100_000, gainDb: 0 });
    await t.flush();
    t.runTimers(1000);
    expect(t.element.played).toEqual(["a"]);
    t.engine.setNext({ key: 2, url: "b", durationMs: 50_000, gainDb: 0 });
    await t.flush();
    expect(t.started).toHaveLength(0);
    t.element.currentTime = 12;
    t.pendingDecodes.splice(0).forEach((resolve) => resolve());
    await t.flush();
    await t.flush();
    console.info(SUITE, "handed over", t.started);
    const [a, b] = t.started;
    expect(a?.url).toBe("a");
    expect(a!.offset).toBeCloseTo(12.05, 9);
    expect(b!.at).toBeCloseTo(a!.at - a!.offset + 100, 9);
  });

  // A seek that lands while the song is still decoding (an OS media control, the seek bar) is where the song starts
  // once its samples arrive; it used to start at the load's offset, so Previous saw 0 s and played the song before.
  // @req PAR-PLAY-09
  it("@bugfix @regression-proof a seek made while the song decodes is where its samples start", async () => {
    const t = setup({ a: 100 }, { slowDecode: new Set(["a"]) });
    t.engine.load({ key: 1, url: "a", durationMs: 100_000, gainDb: 0 });
    await t.flush();
    t.engine.seek(10);
    console.info(SUITE, "seek while decoding: position", t.engine.position());
    expect(t.engine.position()).toBe(10);
    t.pendingDecodes.splice(0).forEach((resolve) => resolve());
    await t.flush();
    await t.flush();
    console.info(SUITE, "seek while decoding: started", t.started, "position", t.engine.position());
    expect(t.started.map((s) => [s.url, s.offset])).toEqual([["a", 10]]);
    expect(t.engine.position()).toBeGreaterThanOrEqual(10 - 0.1);
  });

  // @req PAR-PLAY-09
  it("@bugfix @regression-proof a seek made before slow samples fall back to the element is where the element starts", async () => {
    const t = setup({ a: 100 }, { slowDecode: new Set(["a"]) });
    t.engine.load({ key: 1, url: "a", durationMs: 100_000, gainDb: 0 });
    await t.flush();
    t.engine.seek(10);
    t.runTimers(1000);
    expect(t.element.played).toEqual(["a"]);
    t.fire("loadedmetadata");
    console.info(SUITE, "seek before the element: element at", t.element.currentTime, "position", t.engine.position());
    expect(t.element.currentTime).toBe(10);
    expect(t.engine.position()).toBe(10);
  });

  // @req PAR-PLAY-03
  it("repeat one joins the song to itself without decoding it again", async () => {
    const t = setup({ a: 30 });
    t.engine.load({ key: 1, url: "a", durationMs: 30_000, gainDb: 0 });
    await t.flush();
    t.engine.setNext({ key: 1, url: "a", durationMs: 30_000, gainDb: 0 });
    await t.flush();
    expect(t.started.map((s) => s.url)).toEqual(["a", "a"]);
    expect(t.started[1]!.at).toBeCloseTo(t.started[0]!.at + 30, 9);
  });

  // @req PAR-PLAY-03
  it("reports the end when nothing follows", async () => {
    const t = setup({ a: 30 });
    t.engine.load({ key: 1, url: "a", durationMs: 30_000, gainDb: 0 });
    await t.flush();
    t.ctx.currentTime = 31;
    t.engine.tick();
    expect(t.events).toContain("end");
  });

  // @req PAR-PLAY-03
  // @bugfix @regression-proof: a song played by hand loads after the queue already handed the engine the song that
  // follows it (the player asks for its place to stream first); the load dropped that next song, so the first two
  // songs of every album started by hand met with a gap (the next song only started once the first had ended).
  it("keeps the next song set before the current one loads, and joins it with no gap", async () => {
    const t = setup({ a: 4, b: 4 });
    t.engine.setNext({ key: 2, url: "b", durationMs: 4_000, gainDb: 0 });
    await t.flush();
    t.engine.load({ key: 1, url: "a", durationMs: 4_000, gainDb: 0 });
    await t.flush();
    await t.flush();
    console.info(SUITE, "next set first", t.started);
    const [a, b] = t.started;
    expect(a?.url).toBe("a");
    expect(b?.url).toBe("b");
    expect(b!.at).toBeCloseTo(a!.at - a!.offset + 4, 9);
    t.ctx.currentTime = b!.at;
    t.engine.tick();
    expect(t.events).toContain("advance 2");
    expect(t.events).not.toContain("end");
  });

  // @req PAR-PLAY-03
  it("a song loaded while another was joined to the old one keeps that next song, rejoined to the new one", async () => {
    const t = setup({ a: 100, b: 50, c: 60 });
    t.engine.load({ key: 1, url: "a", durationMs: 100_000, gainDb: 0 });
    await t.flush();
    t.engine.setNext({ key: 3, url: "c", durationMs: 60_000, gainDb: 0 });
    await t.flush();
    t.ctx.currentTime = 5;
    t.engine.load({ key: 2, url: "b", durationMs: 50_000, gainDb: 0 });
    await t.flush();
    await t.flush();
    const live = t.started.filter((s) => !s.stopped);
    console.info(SUITE, "reloaded", live);
    expect(live.map((s) => s.url)).toEqual(["b", "c"]);
    expect(live[1]!.at).toBeCloseTo(live[0]!.at - live[0]!.offset + 50, 9);
  });

  // @req PAR-PLAY-16
  // A one-song queue started with repeat all (or repeat one) already on: the player sets the song to follow itself
  // again once it has loaded, while its samples may still be on their way. They are fetched once, and the song joins
  // itself with no gap.
  it("a song set to follow itself while it is still decoding joins itself with no gap, fetched once", async () => {
    const t = setup({ a: 30 }, { slowDecode: new Set(["a"]) });
    t.engine.setNext({ key: 1, url: "a", durationMs: 30_000, gainDb: 0 });
    t.engine.load({ key: 1, url: "a", durationMs: 30_000, gainDb: 0 });
    t.engine.setNext({ key: 1, url: "a", durationMs: 30_000, gainDb: 0 });
    await t.flush();
    t.pendingDecodes.splice(0).forEach((resolve) => resolve());
    await t.flush();
    await t.flush();
    console.info(SUITE, "self set again after its load", t.started, "fetches", t.fetches);
    expect(t.fetches).toEqual(["a"]);
    expect(t.started.map((s) => s.url)).toEqual(["a", "a"]);
    expect(t.started[1]!.at).toBeCloseTo(t.started[0]!.at - t.started[0]!.offset + 30, 9);
    t.ctx.currentTime = t.started[1]!.at;
    t.engine.tick();
    expect(t.events).toContain("advance 1");
    expect(t.events).not.toContain("end");
  });
});

// Chris 2026-12-08 (PAR-PLAY-16): one song, repeat all. The player plays the same song again by seeking it to its start
// and playing; that has to work whether the song played from its samples or from the element. A song whose stream
// broke (the storage stopped answering mid-song) showed "This song couldn't be played." under a Pause button, and
// Play pressed on it asked the broken element again, so it never played again.
describe("GaplessEngine playing the same song again (PAR-PLAY-16)", () => {
  // @req PAR-PLAY-16
  it("a song that ended plays again from its start, from its samples and from the element, with no error", async () => {
    const t = setup({ a: 30, b: 30 }, { slowDecode: new Set(["b"]) });
    console.info(SUITE, "[again] phase: from the samples");
    t.engine.load({ key: 1, url: "a", durationMs: 30_000, gainDb: 0 });
    await t.flush();
    t.ctx.currentTime = 31;
    t.engine.tick();
    expect(t.events).toContain("end");
    t.engine.seek(0);
    t.engine.play();
    const live = t.started.filter((s) => !s.stopped);
    console.info(SUITE, "[again] samples after the replay", live);
    expect(live.map((s) => [s.url, s.offset])).toEqual([["a", 0]]);
    expect(live[0]!.at).toBeGreaterThan(31);
    console.info(SUITE, "[again] phase: from the element");
    t.engine.load({ key: 2, url: "b", durationMs: 30_000, gainDb: 0 });
    await t.flush();
    t.runTimers(1000);
    expect(t.element.played).toEqual(["b"]);
    t.element.currentTime = 30;
    t.endElement();
    expect(t.events.filter((event) => event === "end")).toHaveLength(2);
    t.engine.seek(0);
    t.engine.play();
    await t.flush();
    console.info(SUITE, "[again] events", t.events);
    expect(t.element.currentTime).toBe(0);
    expect(t.element.played).toEqual(["b", "b"]);
    expect(t.engine.playing).toBe(true);
    expect(t.events.some((event) => event.startsWith("error"))).toBe(false);
  });

  // @req PAR-PLAY-16
  // @bugfix @regression-proof
  it("a song whose stream broke shows Play, and Play loads it again where it stopped, with no new error", async () => {
    const t = setup({ a: 163 }, { slowDecode: new Set(["a"]) });
    t.engine.load({ key: 1, url: "a", durationMs: 163_000, gainDb: 0 });
    await t.flush();
    t.runTimers(1000);
    expect(t.element.played).toEqual(["a"]);
    console.info(SUITE, "[broken] phase: the stream breaks at 150 s");
    t.element.currentTime = 150;
    t.breakStream();
    console.info(SUITE, "[broken] events after the break", t.events);
    expect(t.events.filter((event) => event.startsWith("error"))).toHaveLength(1);
    expect(t.events.at(-1)).toBe("playing false");
    console.info(SUITE, "[broken] phase: Play");
    t.engine.play();
    await t.flush();
    t.runTimers(1000);
    await t.flush();
    console.info(SUITE, "[broken] events after Play", t.events);
    expect(t.element.played).toEqual(["a", "a"]);
    expect(t.engine.position()).toBe(150);
    expect(t.engine.playing).toBe(true);
    expect(t.events.at(-1)).toBe("playing true");
    expect(t.events.filter((event) => event.startsWith("error"))).toHaveLength(1);
  });

  // @req PAR-PLAY-16
  // A song whose stream broke stays silent under its Play button: its samples arriving after the break do not start
  // it behind the user's back (only Play, or the network coming back, does), and Play then plays from those samples
  // instead of fetching the song again from the storage that just failed.
  it("a song whose stream broke stays silent when its samples arrive, and Play plays from them", async () => {
    const t = setup({ a: 163 }, { slowDecode: new Set(["a"]) });
    t.engine.load({ key: 1, url: "a", durationMs: 163_000, gainDb: 0 });
    await t.flush();
    t.runTimers(1000);
    t.element.currentTime = 150;
    t.breakStream();
    console.info(SUITE, "[late samples] phase: the samples arrive after the break");
    t.pendingDecodes.splice(0).forEach((resolve) => resolve());
    await t.flush();
    await t.flush();
    console.info(SUITE, "[late samples] started", t.started, "events", t.events);
    expect(t.started).toEqual([]);
    expect(t.events.at(-1)).toBe("playing false");
    console.info(SUITE, "[late samples] phase: Play");
    t.engine.play();
    await t.flush();
    console.info(SUITE, "[late samples] after Play", t.started, "fetches", t.fetches);
    expect(t.fetches).toEqual(["a"]);
    expect(t.started.map((s) => s.url)).toEqual(["a"]);
    expect(t.started[0]!.offset).toBeCloseTo(150, 9);
  });

  // @req PAR-PLAY-16
  // The song's samples could not be had (the storage dropped): the loop set to follow it fetches them itself once the
  // storage is back, rather than reusing the failure, so Play then plays from them and the next loop joins.
  it("a song set to follow itself after its samples could not be had fetches them again", async () => {
    const network = { offline: true };
    const t = setup({ a: 30 }, { network });
    t.engine.load({ key: 1, url: "a", durationMs: 30_000, gainDb: 0 });
    await t.flush();
    await t.flush();
    console.info(SUITE, "[failed samples] phase: the storage is back, the song is set to follow itself");
    network.offline = false;
    t.engine.setNext({ key: 1, url: "a", durationMs: 30_000, gainDb: 0 });
    await t.flush();
    await t.flush();
    t.engine.load({ key: 1, url: "a", durationMs: 30_000, gainDb: 0 });
    await t.flush();
    console.info(SUITE, "[failed samples] fetches", t.fetches, "started", t.started);
    expect(t.fetches).toEqual(["a", "a"]);
    expect(t.started.map((s) => s.url)).toEqual(["a"]);
  });
});

// Chris 2026-12-04 (PAR-PLAY-12): with the network gone the next song of the album could not load, and nothing
// played it once the network came back. `retry()` is what the desktop calls when it does.
describe("GaplessEngine network return (PAR-PLAY-12)", () => {
  // @req PAR-PLAY-12
  // @bugfix @regression-proof
  it("loads the song that could not play offline again when the network is back, where it stopped", async () => {
    const network = { offline: true };
    const t = setup({ a: 100 }, { network });
    console.info(SUITE, "[retry] phase: the song loads with the network gone");
    t.engine.load({ key: 1, url: "a", durationMs: 100_000, gainDb: 0 });
    await t.flush();
    await t.flush();
    console.info(SUITE, "[retry] events offline", t.events);
    expect(t.events.some((event) => event.startsWith("error"))).toBe(true);
    expect(t.engine.currentKey).toBe(1);
    console.info(SUITE, "[retry] phase: the network is back");
    network.offline = false;
    expect(t.engine.retry()).toBe(true);
    await t.flush();
    await t.flush();
    console.info(SUITE, "[retry] started after the network came back", t.started);
    expect(t.started.map((s) => s.url)).toEqual(["a"]);
    expect(t.engine.currentKey).toBe(1);
    expect(t.engine.playing).toBe(true);
    console.info(SUITE, "[retry] phase: a second return does nothing, the song plays");
    expect(t.engine.retry()).toBe(false);
  });

  // @req PAR-PLAY-12
  // @bugfix @regression-proof
  it("leaves a paused song paused, and a song that played fine alone, when the network comes back", async () => {
    const network = { offline: true };
    const t = setup({ a: 100 }, { network });
    t.engine.load({ key: 1, url: "a", durationMs: 100_000, gainDb: 0 });
    await t.flush();
    await t.flush();
    console.info(SUITE, "[paused] phase: the user pauses after the error");
    t.engine.pause();
    network.offline = false;
    expect(t.engine.retry()).toBe(false);
    await t.flush();
    expect(t.started).toHaveLength(0);
    console.info(SUITE, "[paused] phase: a song that played fine is not reloaded");
    const fine = setup({ b: 100 });
    fine.engine.load({ key: 2, url: "b", durationMs: 100_000, gainDb: 0 });
    await fine.flush();
    expect(fine.engine.retry()).toBe(false);
    expect(fine.started).toHaveLength(1);
  });
});

describe("GaplessEngine volume (PAR-PLAY-03 item 2, PAR-PLAY-05)", () => {
  // @req PAR-PLAY-03
  // @req PAR-PLAY-05
  it("plays a song as recorded and changes the volume at once, with no fade", async () => {
    const t = setup({ a: 30 });
    console.info(SUITE, "[instant] phase: load with the setting off (gain 0 dB)");
    t.engine.load({ key: 1, url: "a", durationMs: 30_000, gainDb: 0 });
    await t.flush();
    t.ctx.currentTime = 5;
    t.paramCalls.length = 0;
    console.info(SUITE, "[instant] phase: volume to 0.25 at 5 s");
    t.engine.setVolume(0.25);
    console.info(SUITE, "[instant] calls", t.paramCalls);
    expect(t.paramCalls).toEqual(["0 cancel @5", "0 set 0.2500 @5"]);
    expect(t.engine.outputVolume).toBe(0.25);
    t.paramCalls.length = 0;
    console.info(SUITE, "[instant] phase: the setting turned on, song gain to −6 dB");
    t.engine.setCurrentGain(-6);
    console.info(SUITE, "[instant] calls", t.paramCalls);
    expect(t.paramCalls).toEqual(["1 cancel @5", `1 set ${(10 ** (-6 / 20)).toFixed(4)} @5`]);
  });

  // @req PAR-PLAY-03
  it("routes the output through the limiter once it is ready and passes the Loud switch to it", async () => {
    const switched: boolean[] = [];
    const { promise: limiter, resolve: ready } = Promise.withResolvers<GaplessLimiter>();
    const t = setup({ a: 30 }, { limiter });
    console.info(SUITE, "[limiter] phase: Loud chosen before the limiter is ready");
    t.engine.setLimiting(true);
    t.engine.load({ key: 1, url: "a", durationMs: 30_000, gainDb: 3 });
    await t.flush();
    expect(t.connections).toContain("master->destination");
    ready({ name: "limiter", connect: (to: { name?: string }) => t.connections.push(`limiter->${to.name}`), disconnect() {}, setLimiting: (on: boolean) => switched.push(on) } as GaplessLimiter);
    await t.flush();
    console.info(SUITE, "[limiter] connections", t.connections, "switched", switched);
    expect(t.connections.slice(-3)).toEqual(["limiter->destination", "master disconnect", "master->limiter"]);
    expect(switched).toEqual([true]);
    console.info(SUITE, "[limiter] phase: back to Normal");
    t.engine.setLimiting(false);
    expect(switched).toEqual([true, false]);
  });
});

describe("GaplessEngine start and buffering events (PLAY-LAG-01)", () => {
  // @req PLAY-LAG-01[parrot]
  it("tells once when a song first sounds from its samples, and again for the joined next song", async () => {
    const t = setup({ a: 100, b: 50 });
    t.engine.load({ key: 1, url: "a", durationMs: 100_000, gainDb: 0 });
    await t.flush();
    t.engine.pause();
    t.engine.play();
    t.engine.setNext({ key: 2, url: "b", durationMs: 50_000, gainDb: 0 });
    await t.flush();
    t.ctx.currentTime = t.started[1]!.at;
    t.engine.tick();
    console.info(SUITE, "events", t.events);
    expect(t.events.filter((e) => e === "started" || e.startsWith("advance"))).toEqual(["started", "advance 2", "started"]);
  });

  // @req PLAY-LAG-01[parrot]
  it("a song loaded paused sounds only when Play starts it", async () => {
    const t = setup({ a: 100 });
    t.engine.load({ key: 1, url: "a", durationMs: 100_000, gainDb: 0 }, 0, false);
    await t.flush();
    expect(t.events).not.toContain("started");
    t.engine.play();
    expect(t.events.filter((e) => e === "started")).toHaveLength(1);
  });

  // @req PLAY-LAG-01[parrot]
  it("with slow decoding, the song sounds when the element starts playing, and a wait for data is told both ways", async () => {
    const t = setup({ a: 100 }, { slowDecode: new Set(["a"]) });
    t.engine.load({ key: 1, url: "a", durationMs: 100_000, gainDb: 0 });
    await t.flush();
    t.runTimers(1000);
    expect(t.events).not.toContain("started");
    t.fire("playing");
    t.fire("waiting");
    t.fire("waiting");
    t.fire("playing");
    console.info(SUITE, "events", t.events);
    expect(t.events.filter((e) => e === "started" || e.startsWith("buffering"))).toEqual(["started", "buffering on", "buffering off"]);
    t.engine.seek(40);
    expect(t.events.at(-1)).toBe("seek");
  });

  // @req PAR-PLAY-18[parrot]
  it("a song needs the connection from its load until its samples are here, except while paused", async () => {
    const t = setup({ a: 100, b: 50 }, { slowDecode: new Set(["a"]) });
    const filling = () => t.events.filter((e) => e.startsWith("filling"));
    t.engine.load({ key: 1, url: "a", durationMs: 100_000, gainDb: 0 });
    await t.flush();
    t.runTimers(1000);
    t.fire("playing");
    expect(filling()).toEqual(["filling on"]);
    t.engine.pause();
    t.engine.play();
    expect(filling()).toEqual(["filling on", "filling off", "filling on"]);
    t.pendingDecodes.splice(0).forEach((resolve) => resolve());
    await t.flush();
    await t.flush();
    console.info(SUITE, "events", t.events);
    expect(filling()).toEqual(["filling on", "filling off", "filling on", "filling off"]);
    t.engine.setNext({ key: 2, url: "b", durationMs: 50_000, gainDb: 0 });
    await t.flush();
    t.ctx.currentTime = t.started.at(-1)!.at;
    t.engine.tick();
    expect(t.events).toContain("advance 2");
    expect(filling()).toHaveLength(4);
  });

  // @req PAR-PLAY-18[parrot]
  it("a song that fails or is stopped while it loads needs the connection no more", async () => {
    const t = setup({ a: 100 }, { slowDecode: new Set(["a"]) });
    const filling = () => t.events.filter((e) => e.startsWith("filling"));
    t.engine.load({ key: 1, url: "a", durationMs: 100_000, gainDb: 0 });
    await t.flush();
    t.runTimers(1000);
    t.breakStream();
    expect(filling()).toEqual(["filling on", "filling off"]);
    t.engine.play();
    t.engine.stop();
    expect(filling()).toEqual(["filling on", "filling off", "filling on", "filling off"]);
  });

  // @req PLAY-LAG-01[parrot]
  it("the hand-over to the samples ends a wait, and a wait while paused is not told", async () => {
    const t = setup({ a: 100 }, { slowDecode: new Set(["a"]) });
    t.engine.load({ key: 1, url: "a", durationMs: 100_000, gainDb: 0 });
    await t.flush();
    t.runTimers(1000);
    t.fire("playing");
    t.fire("waiting");
    t.element.currentTime = 12;
    t.pendingDecodes.splice(0).forEach((resolve) => resolve());
    await t.flush();
    await t.flush();
    expect(t.events.filter((e) => e.startsWith("buffering"))).toEqual(["buffering on", "buffering off"]);
    t.engine.pause();
    t.fire("waiting");
    expect(t.events.filter((e) => e.startsWith("buffering"))).toEqual(["buffering on", "buffering off"]);
  });
});

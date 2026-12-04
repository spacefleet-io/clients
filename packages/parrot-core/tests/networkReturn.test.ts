import { describe, expect, it } from "bun:test";
import { GaplessEngine, type GaplessContext, type GaplessElement } from "../src/gapless";
import { NETWORK_RETURN_BOUND_MS, ParrotNetworkReturn } from "../src/networkReturn";

// Chris 2026-12-04 (PAR-PLAY-12): the album must go on by itself once the network is back. On the desktop the window's
// `online` event fires as soon as a link is up, often before traffic flows (Wi-Fi associated, no route or DNS yet):
// the song retried then failed again, and nothing retried it once the network really worked (proof on Parrot 0.1.125,
// 2026-12-04: link up 8 s before the route, the song stayed on its error for 40 s+ with the network fine).
const SUITE = "[network-return]";

type Timer = { at: number; callback: () => void };
type World = {
  net: { link: boolean; route: boolean };
  probes: number[];
  now: () => number;
  advance: (ms: number) => Promise<void>;
  setTimer: (callback: () => void, ms: number) => Timer;
  clearTimer: (handle: unknown) => void;
  probe: () => Promise<boolean>;
};

// A fake wall clock with timers, a network whose link and route come back separately, and the API probe on it.
const world = (): World => {
  let wall = 0;
  const timers: Timer[] = [];
  const net = { link: false, route: false };
  const probes: number[] = [];
  const advance = async (ms: number) => {
    const end = wall + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const due = timers[0];
      if (!due || due.at > end) break;
      timers.shift();
      wall = due.at;
      due.callback();
      // Let the promise chains each timer starts (probe, fetch, decode, play) settle before the next timer: microtasks
      // only, so the test never waits on real time.
      for (let i = 0; i < 50; i++) await Promise.resolve();
    }
    wall = end;
  };
  return {
    net,
    probes,
    now: () => wall,
    advance,
    setTimer: (callback: () => void, ms: number) => {
      const timer = { at: wall + ms, callback };
      timers.push(timer);
      return timer;
    },
    clearTimer: (handle: unknown) => {
      const index = timers.indexOf(handle as Timer);
      if (index >= 0) timers.splice(index, 1);
    },
    probe: async () => {
      probes.push(wall);
      return net.link && net.route;
    },
  };
};

// The desktop's player: the shared gapless engine, whose song loads fail while traffic does not flow.
const player = (w: World) => {
  const listeners: Record<string, (() => void)[]> = {};
  const flows = () => w.net.link && w.net.route;
  const element: GaplessElement = {
    src: "",
    crossOrigin: null,
    currentTime: 0,
    duration: NaN,
    paused: true,
    readyState: 4,
    play: async () => {
      if (!flows()) {
        for (const listener of listeners.error ?? []) listener();
        throw new Error("NotSupportedError: offline");
      }
      element.paused = false;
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
  const node = () => ({ connect: () => {}, disconnect: () => {} });
  const started: string[] = [];
  const ctx = {
    currentTime: 0,
    state: "running",
    destination: node(),
    createGain: () => ({ ...node(), gain: { value: 1, setValueAtTime: () => {}, linearRampToValueAtTime: () => {}, setTargetAtTime: () => {}, cancelScheduledValues: () => {} } }),
    createBufferSource: () => {
      const source = { ...node(), buffer: null as { duration: number; url: string } | null, onended: null, start: () => started.push(source.buffer?.url ?? "?"), stop: () => {} };
      return source;
    },
    createMediaElementSource: () => node(),
    decodeAudioData: async (bytes: ArrayBuffer) => ({ duration: 150, url: new TextDecoder().decode(bytes) }),
    resume: async () => {},
    suspend: async () => {},
  };
  const errors: number[] = [];
  let watcher: ParrotNetworkReturn | null = null;
  const engine = new GaplessEngine({
    createContext: () => ctx as unknown as GaplessContext,
    createElement: () => element,
    fetchBytes: async (url) => {
      if (!flows()) throw new Error("Failed to fetch");
      return new TextEncoder().encode(url).buffer as ArrayBuffer;
    },
    setTimer: w.setTimer,
    clearTimer: w.clearTimer,
    setRepeating: () => 0,
    clearRepeating: () => {},
    events: {
      onPlaying: () => {},
      onTime: () => {},
      onDuration: () => {},
      onAdvance: () => {},
      onEnd: () => {},
      onError: () => {
        errors.push(w.now());
        watcher?.songFailed();
      },
      log: (line) => console.info(SUITE, line),
    },
  });
  const retries: number[] = [];
  watcher = new ParrotNetworkReturn({
    probe: w.probe,
    retry: () => {
      const retried = engine.retry();
      if (retried) retries.push(w.now());
      return retried;
    },
    setTimer: w.setTimer,
    clearTimer: w.clearTimer,
    now: w.now,
    log: (line) => console.info(SUITE, line),
  });
  return { engine, watcher, started, errors, retries };
};

// The network goes, the song cannot load and waits; the link comes back (the window's `online`), the route only
// `routeAfterMs` later.
const outage = async (routeAfterMs: number | null) => {
  const w = world();
  const p = player(w);
  p.engine.load({ key: 3, url: "long-three", durationMs: 150_000, gainDb: 0 });
  await w.advance(1_000);
  console.info(SUITE, "offline: errors", p.errors, "started", p.started);
  expect(p.errors.length).toBeGreaterThan(0);
  expect(p.started).toEqual([]);
  w.net.link = true;
  p.watcher.back();
  if (routeAfterMs !== null) {
    await w.advance(routeAfterMs);
    w.net.route = true;
    console.info(SUITE, `route back at +${routeAfterMs} ms`);
  }
  await w.advance(NETWORK_RETURN_BOUND_MS + 30_000);
  console.info(SUITE, "probes at", w.probes, "retries at", p.retries, "started", p.started);
  return { w, p };
};

describe("ParrotNetworkReturn (PAR-PLAY-12)", () => {
  // @req PAR-PLAY-12
  // @bugfix @regression-proof
  it("plays the song again once the network really works, when the route comes back 8 s after the link", async () => {
    const { w, p } = await outage(8_000);
    expect(p.retries).toHaveLength(1);
    expect(p.retries[0]!).toBeGreaterThanOrEqual(1_000 + 8_000);
    expect(p.retries[0]!).toBeLessThanOrEqual(1_000 + 8_000 + 8_000);
    expect(p.started).toEqual(["long-three"]);
    expect(p.engine.currentKey).toBe(3);
    expect(p.engine.playing).toBe(true);
    // The probing stops at the first success.
    expect(w.probes.filter((at) => at > p.retries[0]!)).toEqual([]);
  });

  // @req PAR-PLAY-12
  // @bugfix @regression-proof
  it("still plays the song again when the route comes back 45 s after the link, past the phone's 30 s window", async () => {
    const { p } = await outage(45_000);
    expect(p.retries).toHaveLength(1);
    expect(p.retries[0]!).toBeGreaterThanOrEqual(1_000 + 45_000);
    expect(p.retries[0]!).toBeLessThanOrEqual(1_000 + 45_000 + 15_000);
    expect(p.started).toEqual(["long-three"]);
    expect(p.engine.playing).toBe(true);
  });

  // @req PAR-PLAY-12
  it("gives up after the bound when the network never works, and leaves the song waiting where it stopped", async () => {
    const { w, p } = await outage(null);
    expect(p.retries).toEqual([]);
    expect(p.started).toEqual([]);
    expect(p.engine.currentKey).toBe(3);
    const last = w.probes.at(-1)!;
    expect(last - 1_000).toBeLessThanOrEqual(NETWORK_RETURN_BOUND_MS);
    // Backoff: far fewer probes than one a second.
    expect(w.probes.length).toBeLessThan(20);
  });

  // @req PAR-PLAY-12
  it("retries a song that fails after the network is found usable, once per return, so it never loops", async () => {
    const w = world();
    let retries = 0;
    let failedNow = false;
    const watcher = new ParrotNetworkReturn({
      probe: w.probe,
      retry: () => {
        if (!failedNow) return false;
        retries++;
        failedNow = false;
        return true;
      },
      setTimer: w.setTimer,
      clearTimer: w.clearTimer,
      now: w.now,
    });
    w.net.link = w.net.route = true;
    watcher.back();
    await w.advance(100);
    // The probe worked while the song's own load, started offline, had not failed yet: nothing to retry.
    expect(retries).toBe(0);
    failedNow = true;
    watcher.songFailed();
    await w.advance(100);
    expect(retries).toBe(1);
    // The retry failed too: no second retry in this return.
    failedNow = true;
    watcher.songFailed();
    await w.advance(100);
    expect(retries).toBe(1);
    // A new return gets its own retry.
    watcher.back();
    await w.advance(100);
    expect(retries).toBe(2);
  });

  // @req PAR-PLAY-12
  it("does not retry a song that fails while the network is not back yet, nor after stop", async () => {
    const w = world();
    let retries = 0;
    const watcher = new ParrotNetworkReturn({
      probe: w.probe,
      retry: () => (retries++, true),
      setTimer: w.setTimer,
      clearTimer: w.clearTimer,
      now: w.now,
    });
    watcher.songFailed();
    w.net.link = true;
    watcher.back();
    await w.advance(5_000);
    watcher.songFailed();
    await w.advance(100);
    expect(retries).toBe(0);
    watcher.stop();
    w.net.route = true;
    await w.advance(NETWORK_RETURN_BOUND_MS);
    expect(retries).toBe(0);
  });
});

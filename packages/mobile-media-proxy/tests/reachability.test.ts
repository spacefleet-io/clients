/**
 * @test-id MOBILE-REACHABILITY-001
 * @level unit
 * @bugfix @regression-proof
 * @req OFFL-NET-01
 *
 * @why Chris 2026-12-10 (Pixel 10 Pro, train / bad signal): Badger opened its offline library but never came back
 *   online when the signal returned (its only way back was a none -> connected edge a weak link never makes), and
 *   Parrot hung on launch. Both apps now read one tracker: it asks the API, moves offline <-> online by itself as often
 *   as the connection changes, and tells the apps once per settled recovery, never in a storm.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({
  NativeModules: {},
  AppState: { addEventListener: () => ({ remove: () => undefined }) },
  DeviceEventEmitter: { addListener: () => ({ remove: () => undefined }) },
}));

import { isReachFailure } from "@space/shared/api";
import type { DeviceNetwork } from "../src/downloads";
import {
  REACH_MIN_SPACING_MS,
  REACH_PROBE_DELAYS_MS,
  REACH_PROBE_TIMEOUT_MS,
  REACH_SETTLE_MS,
  createReachability,
  type Reach,
  type Reachability,
} from "../src/reachability";

const SUITE = "reachability";

const WIFI: DeviceNetwork = { attached: true, validated: true, type: "wifi" };
const WEAK: DeviceNetwork = { attached: true, validated: false, type: "cellular" };
const NONE: DeviceNetwork = { attached: false, validated: false, type: "none" };

/** A fake phone + server: the device signal and how the next probe goes. */
const harness = (initial: DeviceNetwork = WIFI) => {
  let device = initial;
  let deviceCb: ((network: DeviceNetwork) => void) | null = null;
  let foregroundCb: (() => void) | null = null;
  /** "ok": answers after `answerMs`; "fail": refused at once; "hang": never answers. */
  let server: "ok" | "fail" | "hang" = "ok";
  let answerMs = 50;
  const probes: number[] = [];
  const states: { at: number; reach: Reach }[] = [];
  const fires: number[] = [];
  const t0 = Date.now();
  const reach: Reachability = createReachability({
    probe: () => {
      probes.push(Date.now() - t0);
      const mode = server;
      const delay = answerMs;
      if (mode === "fail") return Promise.reject(new TypeError("Network request failed"));
      if (mode === "hang") return new Promise(() => undefined);
      return new Promise((resolve) => setTimeout(resolve, delay));
    },
    getDevice: () => device,
    watchDevice: (cb) => {
      deviceCb = cb;
      return () => (deviceCb = null);
    },
    watchForeground: (cb) => {
      foregroundCb = cb;
      return () => (foregroundCb = null);
    },
    isReachFailure,
    log: () => undefined,
  });
  // A phone with no network decides `offline` inside createReachability, before anyone can subscribe.
  if (reach.getReach() !== "checking") states.push({ at: 0, reach: reach.getReach() });
  reach.subscribeReach((r) => states.push({ at: Date.now() - t0, reach: r }));
  reach.onReachable(() => fires.push(Date.now() - t0));
  return {
    reach,
    probes,
    states,
    fires,
    elapsed: () => Date.now() - t0,
    setDevice: (next: DeviceNetwork) => {
      const changed = next.attached !== device.attached || next.validated !== device.validated || next.type !== device.type;
      device = next;
      if (changed) deviceCb?.(next);
    },
    setServer: (mode: "ok" | "fail" | "hang", ms = 50) => {
      server = mode;
      answerMs = ms;
    },
    foreground: () => foregroundCb?.(),
    dumpLine: (label: string) => {
      const { history, ...rest } = reach.dump();
      console.info(`[${SUITE}:${label}] ${JSON.stringify(rest)} last=${JSON.stringify(history.slice(-6))}`);
    },
  };
};

const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);

let live: Reachability[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  live = [];
});
afterEach(() => {
  for (const r of live) r.dispose();
  vi.useRealTimers();
});
const make = (initial?: DeviceNetwork) => {
  const h = harness(initial);
  live.push(h.reach);
  return h;
};

describe(`[${SUITE}] states @req OFFL-NET-01`, () => {
  it("starts checking, goes online when the API answers, and does not fire onReachable for the first start", async () => {
    const h = make();
    expect(h.reach.getReach()).toBe("checking");
    await tick(100);
    h.dumpLine("start-ok");
    expect(h.reach.getReach()).toBe("online");
    await tick(30_000);
    expect(h.fires).toEqual([]);
    // No polling while online.
    expect(h.probes).toHaveLength(1);
  });

  it("attached but unreachable (a hung link): offline at the probe bound, not later", async () => {
    const h = make(WEAK);
    h.setServer("hang");
    await tick(REACH_PROBE_TIMEOUT_MS - 1);
    expect(h.reach.getReach()).toBe("checking");
    await tick(2);
    h.dumpLine("hung");
    expect(h.reach.getReach()).toBe("offline");
  });

  it("not attached: offline at once, no probe", async () => {
    const h = make(NONE);
    await tick(0);
    expect(h.reach.getReach()).toBe("offline");
    await tick(60_000);
    expect(h.probes).toEqual([]);
  });

  it("while offline it probes after 2, 5, 10, 15 s, then every 15 s", async () => {
    const h = make(WEAK);
    h.setServer("fail");
    await tick(0);
    expect(h.reach.getReach()).toBe("offline");
    await tick(2_000 + 5_000 + 10_000 + 15_000 + 15_000 + 15_000);
    const gaps = h.probes.slice(1).map((at, i) => at - h.probes[i]!);
    console.info(`[${SUITE}:backoff] probes=${JSON.stringify(h.probes)} gaps=${JSON.stringify(gaps)}`);
    expect(gaps).toEqual([...REACH_PROBE_DELAYS_MS, 15_000, 15_000]);
  });

  it("comes back online by itself when the server answers again, with no device change (weak link recovers)", async () => {
    const h = make(WEAK);
    h.setServer("hang");
    await tick(REACH_PROBE_TIMEOUT_MS + 1);
    expect(h.reach.getReach()).toBe("offline");
    h.setServer("ok");
    await tick(2_000 + 100);
    h.dumpLine("recovered");
    expect(h.reach.getReach()).toBe("online");
    await tick(REACH_SETTLE_MS);
    expect(h.fires).toHaveLength(1);
  });

  it("a device change probes at once and resets the waits", async () => {
    const h = make(WEAK);
    h.setServer("fail");
    await tick(2_000 + 5_000 + 10_000 + 1);
    const before = h.probes.length;
    h.setServer("ok");
    h.setDevice(WIFI);
    await tick(100);
    expect(h.probes.length).toBe(before + 1);
    expect(h.reach.getReach()).toBe("online");
  });

  it("a probe in flight when the device changes is stale: its late answer is ignored", async () => {
    const h = make(WIFI);
    h.setServer("ok", 3_000);
    await tick(1_000);
    // The link drops mid-probe; the old probe's late "ok" must not put it back online.
    h.setDevice(NONE);
    await tick(5_000);
    h.dumpLine("stale");
    expect(h.reach.getReach()).toBe("offline");
  });

  it("only network-class request failures count; 401 never shows offline", async () => {
    const h = make();
    await tick(100);
    h.setServer("hang");
    h.reach.reportRequestFailed(Object.assign(new Error("unauthorized"), { status: 401 }));
    await tick(10_000);
    expect(h.reach.getReach()).toBe("online");
    h.reach.reportRequestFailed(new TypeError("Network request failed"));
    expect(h.reach.getReach()).toBe("checking");
    await tick(REACH_PROBE_TIMEOUT_MS + 1);
    expect(h.reach.getReach()).toBe("offline");
  });

  it("a request that succeeds brings it online at once (no wait for the next probe)", async () => {
    const h = make(WEAK);
    h.setServer("fail");
    await tick(0);
    expect(h.reach.getReach()).toBe("offline");
    h.reach.reportRequestOk();
    expect(h.reach.getReach()).toBe("online");
  });

  it("the OS dropping validation while online puts it in doubt and probes", async () => {
    const h = make(WIFI);
    await tick(100);
    h.setServer("hang");
    h.setDevice({ ...WIFI, validated: false });
    expect(h.reach.getReach()).toBe("checking");
    await tick(REACH_PROBE_TIMEOUT_MS + 1);
    expect(h.reach.getReach()).toBe("offline");
  });

  it("coming to the front probes in any state", async () => {
    const h = make(WIFI);
    await tick(100);
    h.setServer("fail");
    h.foreground();
    await tick(0);
    expect(h.reach.getReach()).toBe("offline");
  });
});

describe(`[${SUITE}] onReachable @req OFFL-NET-01`, () => {
  it("fires on every recovery, not once", async () => {
    const h = make(WIFI);
    await tick(100);
    for (let round = 0; round < 4; round++) {
      h.setDevice(NONE);
      await tick(20_000);
      h.setDevice(WIFI);
      await tick(20_000);
    }
    console.info(`[${SUITE}:every] fires=${JSON.stringify(h.fires)}`);
    expect(h.fires).toHaveLength(4);
  });

  it("a flapping link collapses into one callback once it holds, spaced by the minimum", async () => {
    const h = make(WIFI);
    await tick(100);
    h.setDevice(NONE);
    await tick(1_000);
    h.setDevice(WIFI);
    await tick(REACH_SETTLE_MS + 200);
    expect(h.fires).toHaveLength(1);
    // Then it flaps every 700 ms for 10 s.
    for (let i = 0; i < 14; i++) {
      h.setDevice(i % 2 === 0 ? NONE : WIFI);
      await tick(700);
    }
    h.setDevice(WIFI);
    await tick(30_000);
    console.info(`[${SUITE}:flap] fires=${JSON.stringify(h.fires)}`);
    expect(h.fires).toHaveLength(2);
    expect(h.fires[1]! - h.fires[0]!).toBeGreaterThanOrEqual(REACH_MIN_SPACING_MS);
  });

  it("a listener that throws does not stop the others", async () => {
    const h = make(WEAK);
    h.setServer("fail");
    await tick(0);
    let second = 0;
    h.reach.onReachable(() => {
      throw new Error("boom");
    });
    h.reach.onReachable(() => second++);
    h.setServer("ok");
    h.setDevice(WIFI);
    await tick(REACH_SETTLE_MS + 200);
    expect(second).toBe(1);
  });

  it("fires when the server answers again after one of the app's requests failed, though it never went offline", async () => {
    const h = make(WIFI);
    await tick(100);
    expect(h.reach.getReach()).toBe("online");
    // The library's read timed out on a link that recovers before the probe's bound: online -> checking -> online.
    h.setServer("ok", 2_000);
    h.reach.reportRequestFailed(new TypeError("Network request failed"));
    expect(h.reach.getReach()).toBe("checking");
    await tick(2_000 + REACH_SETTLE_MS + 200);
    expect(h.states.map((s) => s.reach)).not.toContain("offline");
    expect(h.reach.getReach()).toBe("online");
    expect(h.fires).toHaveLength(1);
  });

  it("fires when a request failed during the start probe and the server then answered", async () => {
    const h = make(WIFI);
    h.reach.reportRequestFailed(new TypeError("Network request failed"));
    await tick(100 + REACH_SETTLE_MS + 200);
    expect(h.reach.getReach()).toBe("online");
    expect(h.fires).toHaveLength(1);
  });

  it("an answer-class failure (401) while online never fires", async () => {
    const h = make(WIFI);
    await tick(100);
    h.reach.reportRequestFailed(Object.assign(new Error("unauthorized"), { status: 401 }));
    await tick(30_000);
    expect(h.fires).toHaveLength(0);
  });
});

describe(`[${SUITE}] Chris's Pixel, 2026-12-10 @req OFFL-NET-01`, () => {
  it("VPN with nothing under it, then unvalidated cellular, then validated but the server silent: follows the server every time", async () => {
    // 14:23:55: an always-on VPN is the default network with no underlying network; an engine without the VPN fix says `other`.
    const h = make({ attached: true, validated: false, type: "other" });
    h.setServer("hang");
    await tick(REACH_PROBE_TIMEOUT_MS + 1);
    h.dumpLine("pixel:vpn-empty");
    expect(h.reach.getReach()).toBe("offline");

    // 14:24:55: cellular attaches, not validated; the server still does not answer. Stays offline, no flicker.
    h.setDevice({ attached: true, validated: false, type: "cellular" });
    await tick(30_000);
    expect(h.states.filter((s) => s.reach === "online")).toEqual([]);
    expect(h.reach.getReach()).toBe("offline");

    // Validation flips (14:25:23 failed ... 14:26:35 passed) and the server starts answering, slowly.
    h.setServer("ok", 2_500);
    for (const validated of [true, false, true]) {
      h.setDevice({ attached: true, validated, type: "cellular" });
      await tick(800);
    }
    await tick(REACH_PROBE_TIMEOUT_MS + REACH_SETTLE_MS + REACH_MIN_SPACING_MS);
    h.dumpLine("pixel:recovered");
    expect(h.reach.getReach()).toBe("online");
    expect(h.fires).toHaveLength(1);

    // 14:41:23: cellular validated, yet api.spacefleet.io fails after 8.2 s. The app's failed request puts it in doubt,
    // the bounded probe (never the 421 s hang) settles it offline.
    h.setServer("hang");
    await tick(8_200);
    h.reach.reportRequestFailed(new TypeError("Network request failed"));
    expect(h.reach.getReach()).toBe("checking");
    await tick(REACH_PROBE_TIMEOUT_MS + 1);
    expect(h.reach.getReach()).toBe("offline");

    // And back again once the server answers, with no device change and no tap.
    h.setServer("ok");
    await tick(REACH_PROBE_DELAYS_MS[0]! + 200 + REACH_SETTLE_MS + REACH_MIN_SPACING_MS);
    h.dumpLine("pixel:second-recovery");
    expect(h.reach.getReach()).toBe("online");
    expect(h.fires).toHaveLength(2);
  });
});

/** mulberry32: a small seeded PRNG, so a failing chaos run replays exactly. */
const mulberry32 = (seed: number) => () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/**
 * The connections of a train ride, including the three Chris's Pixel logged on 2026-12-10:
 * - "vpn-empty": the always-on VPN is the default network with nothing under it (14:23:55); an old engine or iOS
 *   reports it attached as `other`, the fixed Android engine reports `none`. Unreachable.
 * - "unvalidated-flapping": cellular attached, Android's validation failing and passing over and over (14:24:55-14:38);
 *   the server answers, slowly. Reachable.
 * - "validated-unreachable": the OS validated the link but the server still does not answer (14:41:23, 8.2 s). Unreachable.
 */
type World = "none" | "unreachable" | "slow" | "reachable" | "vpn-empty" | "unvalidated-flapping" | "validated-unreachable";
const WORLDS: World[] = ["none", "unreachable", "slow", "reachable", "vpn-empty", "unvalidated-flapping", "validated-unreachable"];
/** Can the server be reached in this world? */
const reachable = (world: World) => world === "slow" || world === "reachable" || world === "unvalidated-flapping";

/** Longest time from a world change to the tracker agreeing, worst case: a full backoff wait plus a probe bound. */
const CONVERGE_MS = 15_000 + REACH_PROBE_TIMEOUT_MS + 1_000;
const FIRE_MS = CONVERGE_MS + REACH_MIN_SPACING_MS + 500;

describe(`[${SUITE}] chaos: a train ride @req OFFL-NET-01`, () => {
  for (const hints of [true, false]) {
    for (const seed of [1, 7, 42, 2026, 31337]) {
      it(`seed ${seed}, ${hints ? "with" : "without"} OS validation: decides fast, converges after each settle, no storm`, async () => {
        const rand = mulberry32(seed);
        const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)]!;
        const deviceFor = (world: World): DeviceNetwork => {
          switch (world) {
            case "none":
              return NONE;
            case "vpn-empty":
              return rand() < 0.5 ? NONE : { attached: true, validated: hints ? false : null, type: "other" };
            case "unvalidated-flapping":
              return { attached: true, validated: hints ? rand() < 0.5 : null, type: "cellular" };
            case "validated-unreachable":
              return { attached: true, validated: hints ? true : null, type: pick(["wifi", "cellular"] as const) };
            default:
              return { attached: true, validated: hints ? world !== "unreachable" : null, type: pick(["wifi", "cellular"] as const) };
          }
        };
        let world: World = pick(WORLDS);
        const h = make(deviceFor(world));
        const apply = () => {
          h.setDevice(deviceFor(world));
          if (world === "none") h.setServer("fail");
          else if (world === "validated-unreachable") h.setServer("hang");
          else if (world === "unreachable" || world === "vpn-empty") h.setServer(rand() < 0.5 ? "hang" : "fail");
          else if (world === "unvalidated-flapping") h.setServer("ok", 1_000 + Math.floor(rand() * 3_000));
          else h.setServer("ok", world === "slow" ? 500 + Math.floor(rand() * 3_000) : 30 + Math.floor(rand() * 200));
        };
        let flips = 0;
        /** Spend `ms` in the current world; a flapping link flips its OS validation every 0.5-3 s, settling CONVERGE_MS before the end of a long stretch. */
        const live = async (ms: number) => {
          if (world !== "unvalidated-flapping" || !hints) return tick(ms);
          const flipUntil = ms >= CONVERGE_MS ? ms - CONVERGE_MS : ms;
          let spent = 0;
          while (spent < flipUntil) {
            const step = Math.min(500 + Math.floor(rand() * 2_500), flipUntil - spent);
            await tick(step);
            spent += step;
            h.setDevice({ attached: true, validated: rand() < 0.5, type: "cellular" });
            flips++;
          }
          await tick(ms - spent);
        };
        apply();

        // "Library visible within a few seconds": the tracker decides (online or offline) within one probe bound.
        await tick(REACH_PROBE_TIMEOUT_MS + 50);
        console.info(`[${SUITE}:chaos:${seed}:${hints}] start world=${world} reach=${h.reach.getReach()}`);
        expect(h.reach.getReach()).not.toBe("checking");

        let lastOfflineAt: number | null = h.reach.getReach() === "offline" ? h.elapsed() : null;
        h.reach.subscribeReach((r) => {
          if (r === "offline") lastOfflineAt = h.elapsed();
        });
        // The app's own requests: every 4 s while it believes it is online, reported as they end. A failure reported
        // while not offline is a loss of its own (the next return is announced even if the probe never read offline).
        let failedWhileUp = 0;
        const appRequests = setInterval(() => {
          if (h.reach.getReach() !== "online") return;
          const ok = reachable(world);
          const settleIn = ok ? 100 : world === "none" ? 0 : 8_000;
          setTimeout(() => {
            if (ok) return h.reach.reportRequestOk();
            if (h.reach.getReach() !== "offline") failedWhileUp++;
            h.reach.reportRequestFailed(new TypeError("Network request failed"));
          }, settleIn);
        }, 4_000);

        let transitions = 0;
        for (let step = 0; step < 60; step++) {
          // Mostly short bursts (rapid flips, flips mid-probe and mid-request), sometimes a long calm stretch.
          const long = rand() < 0.25;
          const duration = long ? CONVERGE_MS + Math.floor(rand() * 30_000) : 100 + Math.floor(rand() * 6_000);
          const next = pick(WORLDS);
          if (reachable(next) !== reachable(world)) transitions++;
          world = next;
          apply();
          await live(duration);
          if (duration >= CONVERGE_MS) {
            const expected = reachable(world) ? "online" : "offline";
            if (h.reach.getReach() !== expected) h.dumpLine(`chaos:${seed}:${hints}:diverged`);
            expect(h.reach.getReach(), `seed ${seed} step ${step} world ${world}`).toBe(expected);
          }
          if (duration >= FIRE_MS && reachable(world) && lastOfflineAt !== null) {
            // A recovery that held this long has been announced, after the last time it was offline.
            expect(h.fires.at(-1) ?? -1, `seed ${seed} step ${step}: recovery not announced`).toBeGreaterThan(lastOfflineAt);
          }
        }
        clearInterval(appRequests);

        const spacing = h.fires.slice(1).map((at, i) => at - h.fires[i]!);
        const offlineEntries = h.states.filter((s) => s.reach === "offline").length;
        const minutes = h.elapsed() / 60_000;
        console.info(
          `[${SUITE}:chaos:${seed}:${hints}] minutes=${minutes.toFixed(1)} transitions=${transitions} validationFlips=${flips} offlineEntries=${offlineEntries} failedWhileUp=${failedWhileUp} fires=${h.fires.length} probes=${h.probes.length} minSpacing=${Math.min(...spacing)}`
        );
        // No reload storm: never closer than the minimum spacing, never more than one per loss (offline, or a request
        // that failed on the network while not offline).
        for (const gap of spacing) expect(gap).toBeGreaterThanOrEqual(REACH_MIN_SPACING_MS);
        expect(h.fires.length).toBeLessThanOrEqual(offlineEntries + failedWhileUp);
        // No probe storm: device changes (one per step, plus each validation flip) plus at most one every 2 s.
        expect(h.probes.length).toBeLessThanOrEqual(60 + flips + 1 + Math.ceil(h.elapsed() / 2_000));
      });
    }
  }
});

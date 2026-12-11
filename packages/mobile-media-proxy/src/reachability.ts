/**
 * Whether the SpaceFleet server can be reached from this phone, right now (OFFL-NET-01): the one online state Badger
 * and Parrot (phone, tablet, TV) show and act on. `@space/mobile-media-proxy/reachability`.
 *
 * Why not just the device network: on a train the phone is often attached to a link that passes nothing (weak signal,
 * a Wi-Fi login page, a half-dead cell), so "has a network" said online while every request hung (Chris 2026-12-10).
 * The device network (`downloads.ts`, attached + OS-validated) is a hint that tells this module WHEN to look again; the
 * answer comes from the API itself: a bounded `GET /health` probe, and the outcome of the app's own requests.
 *
 * States: `checking` (at start, or when an online phone sees a sign of trouble), `online`, `offline`.
 * - Start: `checking`, and a probe at once. Not attached: `offline` at once, no probe until the device attaches.
 * - Probe ok, or `reportRequestOk()`: `online`. Probe fails (no answer within REACH_PROBE_TIMEOUT_MS, a page that is
 *   not the API, no network): `offline`. From `offline` it stays `offline` until something succeeds (no flicker).
 * - While offline: probes again after REACH_PROBE_DELAYS_MS (2, 5, 10, 15 s), then every 15 s; at once on any device
 *   network change and when the app comes to the front (the waits start over).
 * - While online: no polling. A network-class failure (`reportRequestFailed`, see `isReachFailure`), the OS dropping
 *   validation, or the app coming to the front makes it look again (`checking` for the first two).
 * - A device network change makes any probe in flight stale: its result is ignored.
 *
 * `onReachable(cb)`: once per settled recovery, every time it happens: back online after `offline`, or after one of the
 * app's requests failed on the network (`reportRequestFailed`) even if the probe answered before it ever read
 * `offline` (a read that timed out on a link that recovered at once). Never at the first start without such a failure.
 * It fires REACH_SETTLE_MS after the recovery, and at least REACH_MIN_SPACING_MS after the previous one; a link that
 * drops again before then cancels it, so a flapping connection collapses into one callback once it holds (no reload
 * storm). Listeners reload what they could not load.
 */
import { useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { isReachFailure, probeApiHealth } from "@space/shared/api";
import { getDeviceNetwork, subscribeDeviceNetwork, type DeviceNetwork } from "./downloads";

export type Reach = "online" | "offline" | "checking";

/** One probe's bound: a link that has not answered `/health` by then counts as unreachable. */
export const REACH_PROBE_TIMEOUT_MS = 5_000;
/** Waits between probes while offline; the last one repeats. */
export const REACH_PROBE_DELAYS_MS: readonly number[] = [2_000, 5_000, 10_000, 15_000];
/** How long a recovery must hold before `onReachable` fires. */
export const REACH_SETTLE_MS = 1_500;
/** The least time between two `onReachable` callbacks. */
export const REACH_MIN_SPACING_MS = 10_000;

export type ReachDeps = {
  /** Resolves when the API answered; throws when it cannot be reached. Bounded by the tracker too. */
  probe: () => Promise<unknown>;
  getDevice: () => DeviceNetwork;
  watchDevice: (cb: (network: DeviceNetwork) => void) => () => void;
  /** Calls back each time the app comes to the front. */
  watchForeground: (cb: () => void) => () => void;
  /** Network-class failure (counts) vs an answer (does not). */
  isReachFailure: (err: unknown) => boolean;
  log?: (event: string, data: Record<string, unknown>) => void;
  probeTimeoutMs?: number;
  probeDelaysMs?: readonly number[];
  settleMs?: number;
  minSpacingMs?: number;
};

export type ReachDump = {
  reach: Reach;
  device: DeviceNetwork;
  probing: boolean;
  probeGeneration: number;
  backoffIndex: number;
  nextProbeInMs: number | null;
  recoveryPending: boolean;
  lastFireAt: number | null;
  history: { at: number; event: string; data: Record<string, unknown> }[];
};

export type Reachability = {
  getReach: () => Reach;
  subscribeReach: (cb: (reach: Reach) => void) => () => void;
  onReachable: (cb: () => void) => () => void;
  reportRequestOk: () => void;
  reportRequestFailed: (err: unknown) => void;
  /** Probe now (a Retry button, a pull-to-refresh), whatever the state. */
  recheck: (reason?: string) => void;
  dispose: () => void;
  dump: () => ReachDump;
};

const HISTORY_SIZE = 200;

const describe = (err: unknown) => (err instanceof Error ? `${err.name}: ${err.message}` : String(err));

export const createReachability = (deps: ReachDeps): Reachability => {
  const probeTimeoutMs = deps.probeTimeoutMs ?? REACH_PROBE_TIMEOUT_MS;
  const delays = deps.probeDelaysMs ?? REACH_PROBE_DELAYS_MS;
  const settleMs = deps.settleMs ?? REACH_SETTLE_MS;
  const minSpacingMs = deps.minSpacingMs ?? REACH_MIN_SPACING_MS;
  const history: ReachDump["history"] = [];

  let reach: Reach = "checking";
  let device = deps.getDevice();
  let generation = 0;
  let probing = false;
  let backoffIndex = 0;
  let probeTimer: ReturnType<typeof setTimeout> | null = null;
  let probeDueAt: number | null = null;
  // The server was lost since the last `online`: offline, or a network-class failure of one of the app's requests.
  let lost = false;
  let recoveryPending = false;
  let fireTimer: ReturnType<typeof setTimeout> | null = null;
  let lastFireAt: number | null = null;
  let disposed = false;
  const reachListeners = new Set<(reach: Reach) => void>();
  const reachableListeners = new Set<() => void>();

  const log = (event: string, data: Record<string, unknown> = {}) => {
    history.push({ at: Date.now(), event, data });
    if (history.length > HISTORY_SIZE) history.shift();
    if (deps.log) deps.log(event, data);
    else console.log(`[reach] ${event} ${JSON.stringify(data)}`);
  };

  const cancelScheduledProbe = () => {
    clearTimeout(probeTimer ?? undefined);
    probeTimer = null;
    probeDueAt = null;
  };

  const cancelFire = () => {
    clearTimeout(fireTimer ?? undefined);
    fireTimer = null;
  };

  const fire = () => {
    fireTimer = null;
    if (disposed || !recoveryPending) return;
    // Still in doubt (checking): wait; the next `online` schedules it again, `offline` cancels it.
    if (reach !== "online") {
      log("reachable.deferred", { reach });
      return;
    }
    recoveryPending = false;
    lastFireAt = Date.now();
    log("reachable.fire", { listeners: reachableListeners.size });
    for (const cb of [...reachableListeners]) {
      try {
        cb();
      } catch (error) {
        log("reachable.listener_failed", { error: describe(error) });
      }
    }
  };

  const scheduleFire = () => {
    cancelFire();
    const now = Date.now();
    const at = Math.max(now + settleMs, lastFireAt === null ? 0 : lastFireAt + minSpacingMs);
    log("reachable.scheduled", { inMs: at - now });
    fireTimer = setTimeout(fire, at - now);
  };

  const setReach = (next: Reach, why: string) => {
    if (next === reach) return;
    log("state", { from: reach, to: next, why });
    reach = next;
    if (next === "offline") {
      lost = true;
      if (recoveryPending) log("reachable.cancelled", { why });
      recoveryPending = false;
      cancelFire();
    } else if (next === "online") {
      if (lost) {
        lost = false;
        recoveryPending = true;
      }
      if (recoveryPending && !fireTimer) scheduleFire();
    }
    for (const cb of [...reachListeners]) {
      try {
        cb(next);
      } catch (error) {
        log("state.listener_failed", { error: describe(error) });
      }
    }
  };

  const scheduleProbe = () => {
    cancelScheduledProbe();
    if (disposed || !device.attached) return;
    const delay = delays[Math.min(backoffIndex, delays.length - 1)]!;
    backoffIndex++;
    probeDueAt = Date.now() + delay;
    probeTimer = setTimeout(() => {
      probeTimer = null;
      probeDueAt = null;
      probe("backoff");
    }, delay);
  };

  const probe = (reason: string) => {
    if (disposed) return;
    cancelScheduledProbe();
    if (!device.attached) {
      log("probe.skipped", { reason, why: "not_attached" });
      setReach("offline", "not_attached");
      return;
    }
    const mine = ++generation;
    probing = true;
    const startedAt = Date.now();
    log("probe.start", { reason, generation: mine, reach });
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Executor form on purpose: `Promise.withResolvers` is not guaranteed on the phones' Hermes engine.
    const bounded = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`reach probe timed out after ${probeTimeoutMs} ms`)), probeTimeoutMs);
    });
    Promise.race([Promise.resolve().then(deps.probe), bounded]).then(
      () => {
        clearTimeout(timer);
        if (mine !== generation || disposed) return log("probe.stale", { generation: mine, outcome: "ok" });
        probing = false;
        backoffIndex = 0;
        log("probe.ok", { generation: mine, durationMs: Date.now() - startedAt });
        setReach("online", "probe_ok");
      },
      (error: unknown) => {
        clearTimeout(timer);
        if (mine !== generation || disposed) return log("probe.stale", { generation: mine, outcome: "failed" });
        probing = false;
        log("probe.failed", { generation: mine, durationMs: Date.now() - startedAt, error: describe(error) });
        setReach("offline", "probe_failed");
        scheduleProbe();
      }
    );
  };

  /** Start over: any probe in flight is stale, the waits restart, and it looks now. */
  const restart = (reason: string) => {
    generation++;
    probing = false;
    backoffIndex = 0;
    probe(reason);
  };

  const onDevice = (next: DeviceNetwork) => {
    const prev = device;
    device = next;
    log("device", { from: prev, to: next, reach });
    if (!next.attached) {
      generation++;
      probing = false;
      cancelScheduledProbe();
      setReach("offline", "not_attached");
      return;
    }
    // The OS stopped trusting the link: in doubt until the probe says.
    if (reach === "online" && prev.validated === true && next.validated !== true) setReach("checking", "validation_lost");
    restart("device_change");
  };

  const stopDevice = deps.watchDevice(onDevice);
  const stopForeground = deps.watchForeground(() => {
    log("foreground", { reach });
    restart("foreground");
  });
  log("start", { device });
  probe("start");

  return {
    getReach: () => reach,
    subscribeReach: (cb) => {
      reachListeners.add(cb);
      return () => reachListeners.delete(cb);
    },
    onReachable: (cb) => {
      reachableListeners.add(cb);
      return () => reachableListeners.delete(cb);
    },
    reportRequestOk: () => {
      if (reach === "online") return;
      if (!device.attached) return log("request.ok_ignored", { why: "not_attached" });
      generation++;
      probing = false;
      backoffIndex = 0;
      cancelScheduledProbe();
      setReach("online", "request_ok");
    },
    reportRequestFailed: (err) => {
      if (!deps.isReachFailure(err)) return log("request.failed_ignored", { error: describe(err) });
      log("request.failed", { error: describe(err), reach, probing });
      // The app could not load something: whatever the probe says next, its return is a recovery to report.
      lost = true;
      // Offline already: the waits go on as they are.
      if (reach === "offline") return;
      if (reach === "online") setReach("checking", "request_failed");
      if (!probing) probe("request_failed");
    },
    recheck: (reason = "recheck") => restart(reason),
    dispose: () => {
      disposed = true;
      generation++;
      cancelScheduledProbe();
      cancelFire();
      stopDevice();
      stopForeground();
      reachListeners.clear();
      reachableListeners.clear();
      log("dispose");
    },
    dump: () => ({
      reach,
      device,
      probing,
      probeGeneration: generation,
      backoffIndex,
      nextProbeInMs: probeDueAt === null ? null : probeDueAt - Date.now(),
      recoveryPending,
      lastFireAt,
      history: [...history],
    }),
  };
};

const watchForeground = (cb: () => void) => {
  const sub = AppState.addEventListener("change", (state) => {
    if (state === "active") cb();
  });
  return () => sub.remove();
};

let shared: Reachability | null = null;

/** The app-wide tracker, started on first use. */
const tracker = (): Reachability =>
  (shared ??= createReachability({
    probe: () => probeApiHealth(REACH_PROBE_TIMEOUT_MS),
    getDevice: getDeviceNetwork,
    watchDevice: subscribeDeviceNetwork,
    watchForeground,
    isReachFailure,
  }));

export const getReach = (): Reach => tracker().getReach();
export const subscribeReach = (cb: (reach: Reach) => void): (() => void) => tracker().subscribeReach(cb);
export const useReach = (): Reach => useSyncExternalStore(subscribeReach, getReach);
export const onReachable = (cb: () => void): (() => void) => tracker().onReachable(cb);
export const reportRequestOk = (): void => tracker().reportRequestOk();
export const reportRequestFailed = (err: unknown): void => tracker().reportRequestFailed(err);
/** Probe now, whatever the state (a Retry button). */
export const recheckReach = (reason?: string): void => tracker().recheck(reason);
/** The tracker's state and recent history, for logs and bug reports. */
export const dumpReach = (): ReachDump => tracker().dump();

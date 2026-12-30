/**
 * The app-wide online state of a phone app (OFFL-NET-01), `@space/mobile-media-proxy/reachability`: the shared tracker
 * (`@space/shared/reachability`) on this phone's network (`downloads.ts`, attached + OS-validated) and app state.
 */
import { useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { isReachFailure, probeApiHealth } from "@space/shared/api";
import { REACH_PROBE_TIMEOUT_MS, createReachability, type Reach, type ReachDump, type Reachability } from "@space/shared/reachability";
import { getDeviceNetwork, subscribeDeviceNetwork } from "./downloads";

export type { Reach } from "@space/shared/reachability";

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

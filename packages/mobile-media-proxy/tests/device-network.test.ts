/**
 * @test-id MOBILE-DEVICE-NETWORK-001
 * @level unit
 * @bugfix @regression-proof
 * @req OFFL-NET-01
 *
 * @why Chris 2026-12-10 (Pixel 10 Pro, train): the apps' only online signal was "an interface is attached"
 *   (`networkType !== "none"`), so a weak link that passes nothing read as online. The device network now also carries
 *   whether the OS validated the link (Android NET_CAPABILITY_VALIDATED, iOS path satisfied), pushed by the engine's
 *   `SpaceDeviceNetworkChanged` event as soon as it changes, not only by the 3 s poll. `getDeviceOnline` keeps meaning
 *   "attached" for the download queue.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (payload: unknown) => void;
const rn = vi.hoisted(() => ({
  modules: {} as Record<string, unknown>,
  handlers: new Map<string, Set<(payload: unknown) => void>>(),
  appState: new Set<(state: string) => void>(),
}));

vi.mock("react-native", () => ({
  get NativeModules() {
    return rn.modules;
  },
  AppState: {
    addEventListener: (_: string, cb: (state: string) => void) => {
      rn.appState.add(cb);
      return { remove: () => rn.appState.delete(cb) };
    },
  },
  DeviceEventEmitter: {
    addListener: (name: string, cb: Handler) => {
      const set = rn.handlers.get(name) ?? new Set();
      set.add(cb);
      rn.handlers.set(name, set);
      return { remove: () => set.delete(cb) };
    },
  },
}));

const SUITE = "device-network";
const emit = (name: string, payload: unknown) => {
  for (const cb of rn.handlers.get(name) ?? []) cb(payload);
};

let status = { networkType: "wifi", freeBytes: 1, validated: true as boolean | undefined };

beforeEach(() => {
  vi.useFakeTimers();
  // The device network is module-level state: each test imports a fresh copy (after resetModules), so no static import.
  vi.resetModules();
  rn.handlers.clear();
  rn.appState.clear();
  status = { networkType: "wifi", freeBytes: 1, validated: true };
  rn.modules = { DownloadsBridge: { getStatus: vi.fn(async () => JSON.stringify(status)) } };
});

afterEach(() => {
  vi.useRealTimers();
});

describe(`[${SUITE}] attached vs validated @req OFFL-NET-01`, () => {
  it("reads validated from the engine and follows its change event at once", async () => {
    const downloads = await import("../src/downloads");
    const seen: unknown[] = [];
    const stop = downloads.subscribeDeviceNetwork((net) => seen.push(net));
    await vi.advanceTimersByTimeAsync(0);
    console.info(`[${SUITE}:start] ${JSON.stringify(downloads.getDeviceNetwork())}`);
    expect(downloads.getDeviceNetwork()).toEqual({ attached: true, validated: true, type: "wifi" });

    // Weak link: still attached, the OS no longer validates it. Pushed by the event, no poll needed.
    emit(downloads.DEVICE_NETWORK_EVENT, JSON.stringify({ networkType: "cellular", validated: false }));
    console.info(`[${SUITE}:weak] ${JSON.stringify(downloads.getDeviceNetwork())} online=${downloads.getDeviceOnline()}`);
    expect(downloads.getDeviceNetwork()).toEqual({ attached: true, validated: false, type: "cellular" });
    expect(downloads.getDeviceOnline()).toBe(true);

    emit(downloads.DEVICE_NETWORK_EVENT, JSON.stringify({ networkType: "none", validated: false }));
    expect(downloads.getDeviceNetwork()).toEqual({ attached: false, validated: false, type: "none" });
    expect(downloads.getDeviceOnline()).toBe(false);
    // The same state again does not notify.
    emit(downloads.DEVICE_NETWORK_EVENT, JSON.stringify({ networkType: "none", validated: false }));
    console.info(`[${SUITE}:seen] ${JSON.stringify(seen)}`);
    expect(seen).toHaveLength(3);
    stop();
    expect(rn.handlers.get(downloads.DEVICE_NETWORK_EVENT)?.size ?? 0).toBe(0);
  });

  it("the 3 s poll still catches a change the event missed, and the old online watch keeps working", async () => {
    const downloads = await import("../src/downloads");
    let flips = 0;
    const stop = downloads.subscribeDeviceOnline(() => flips++);
    await vi.advanceTimersByTimeAsync(0);
    status = { networkType: "none", freeBytes: 1, validated: false };
    await vi.advanceTimersByTimeAsync(3_000);
    console.info(`[${SUITE}:poll] online=${downloads.getDeviceOnline()} flips=${flips}`);
    expect(downloads.getDeviceOnline()).toBe(false);
    expect(flips).toBe(1);
    stop();
  });

  it("an engine that does not report validation says null, not false", async () => {
    status = { networkType: "wifi", freeBytes: 1, validated: undefined };
    const downloads = await import("../src/downloads");
    const stop = downloads.subscribeDeviceNetwork(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(downloads.getDeviceNetwork()).toEqual({ attached: true, validated: null, type: "wifi" });
    stop();
  });

  it("without the engine (TV, tests): attached, validation unknown", async () => {
    rn.modules = {};
    const downloads = await import("../src/downloads");
    const stop = downloads.subscribeDeviceNetwork(() => undefined);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(downloads.getDeviceNetwork()).toEqual({ attached: true, validated: null, type: "other" });
    stop();
  });
});

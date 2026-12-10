/**
 * @test-id MOBILE-LIB-OFFLINE-RECOVERY-001
 * @level unit
 * @req OFFL-PLAY-03
 * @why The phone's network state comes from the download engine (`subscribeDeviceOnline` / `getDeviceOnline` in
 *   `@space/mobile-media-proxy/downloads`), the same signal Parrot uses. `useNetworkOnline` follows it, so offline the
 *   Library greys what is not downloaded. Coming back online is the shared reachability state's job (OFFL-NET-01,
 *   covered by library-store-reach-recovery.test.ts).
 * @regression-proof
 *   Bug (phone test run, 2026-11-16): networkListener.ts loaded `@react-native-community/netinfo`, which the app never
 *   shipped ("networkListener.netinfo.unavailable ... Cannot find module"), so the phone always counted as online: in
 *   airplane mode nothing was greyed out. This test drives the engine's state and fails against the NetInfo source
 *   (no listener ever registers there).
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { getNetworkOnline, subscribeNetworkOnline } from "../src/lib/networkListener";

// ── Download engine network state mock ───────────────────────────────

const engine = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let online = true;
  const set = (next: boolean) => {
    online = next;
    listeners.forEach((listener) => listener());
  };
  const reset = () => {
    listeners.clear();
    online = true;
  };
  return {
    listeners,
    set,
    reset,
    getDeviceOnline: () => online,
    subscribeDeviceOnline: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
});

vi.mock("@space/mobile-media-proxy/downloads", () => ({
  getDeviceOnline: () => engine.getDeviceOnline(),
  subscribeDeviceOnline: (listener: () => void) => engine.subscribeDeviceOnline(listener),
}));

beforeEach(() => {
  console.info("[library-offline-recovery:setup] engine state online, no listeners");
  engine.reset();
});

afterEach(() => {
  console.info(`[library-offline-recovery:teardown] active listeners=${engine.listeners.size}`);
  vi.clearAllMocks();
});

// On assertion failure, dump the callback calls and the engine state. Wrapped in try/catch so a dump failure can never
// mask the original assertion error.
const dumpOfflineRecoverySnapshot = (label: string, cb: Mock) => {
  try {
    console.error(`=== [library-offline-recovery:${label}] snapshot ===`);
    console.error(`callback: calls=${cb.mock.calls.length} args=${JSON.stringify(cb.mock.calls)}`);
    console.error(`engine: online=${engine.getDeviceOnline()} activeListeners=${engine.listeners.size}`);
  } catch (err) {
    console.error(`(snapshot failed: ${err instanceof Error ? err.message : String(err)})`);
  }
};

const expectCalls = (label: string, cb: Mock, times: number) => {
  try {
    expect(cb).toHaveBeenCalledTimes(times);
  } catch (err) {
    dumpOfflineRecoverySnapshot(label, cb);
    throw err;
  }
};

// ── Tests ────────────────────────────────────────────────────────────

describe("useNetworkOnline source", () => {
  it("follows the download engine's network state", async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeNetworkOnline(listener);
    console.info(`[library-offline-recovery:source] subscribed, engine listeners=${engine.listeners.size}`);
    expect(getNetworkOnline()).toBe(true);
    engine.set(false);
    expectCalls("source-offline", listener, 1);
    expect(getNetworkOnline()).toBe(false);
    engine.set(true);
    expect(getNetworkOnline()).toBe(true);
    unsubscribe();
    expect(engine.listeners.size).toBe(0);
  });
});

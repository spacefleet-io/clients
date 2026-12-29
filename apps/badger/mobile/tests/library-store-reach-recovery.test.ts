/**
 * @test-id MOBILE-LIBRARY-STORE-REACH-RECOVERY-001
 * @level unit
 * @bugfix
 * @regression-proof
 * @req OFFL-PLAY-03
 * @req OFFL-NET-01[badger-mobile,badger-tv]
 * @req UX-TV-14[badger-tv]
 *
 * Why this exists: Chris, 2026-12-10, Pixel 10 Pro on a train. Badger opened its saved library offline on a bad
 * signal (right), but when the signal came back it never went back online; he had to force-close the app. The only
 * way out of offline was `onNetworkRecover`: it fires once, and only on a "no network" → "network" edge of the device
 * flag. A weak link never produces that edge (the phone stays attached while requests hang), so nothing ever retried.
 * The live stream's own way out ran only when its sync succeeded, and its error handler sat on the `onerror` property,
 * which react-native-sse never calls (it dispatches to `addEventListener` handlers only), so a dropped stream stayed
 * dead until the 75 s stale check.
 *
 * The fix drives recovery from the shared reachability state (`@space/mobile-media-proxy/reachability`), which is fed
 * by the device signal AND by real request outcomes, and fires `onReachable` on EVERY offline → online transition.
 * This file mounts the real LibraryProvider around a fake LibraryDb and a stand-in reachability module that follows
 * the shared contract, then drives the connection the way a train does.
 */
import React, { useSyncExternalStore } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import type * as SharedApi from "@space/shared/api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const TAG = "[library-store-reach-recovery]";
const log = (phase: string, data?: unknown) =>
  console.info(`${TAG} ${phase}${data === undefined ? "" : ` ${JSON.stringify(data)}`}`);

type Row = { id: string; title: string };
type Reach = "online" | "offline" | "checking";

const fakeDbState = {
  rows: [{ id: "m1", title: "Cached movie" }] as Row[],
  remoteRows: [] as Row[],
  opens: 0,
  syncs: 0,
  closed: 0,
  /** Syncs that throw before succeeding; `syncError` is what they throw. */
  failingSyncs: 0,
  syncError: "Network request failed",
  /** The meta request fails at the network (no connection, or attached but the API is unreachable). */
  metaDown: false,
  /** Every meta request that reached the fake API (counts recoveries: each one asks for meta first). */
  metaCalls: 0,
  /** When set, meta requests wait on this gate (a slow link) before answering with the state at that moment. */
  metaGate: null as Promise<void> | null,
};

const makeFakeDb = () => {
  fakeDbState.opens += 1;
  return {
    getDatasetStatus: () => ({ core: true, metadata: true, playback: true }),
    onDatasetStatus: (callback: (status: { core: boolean; metadata: boolean; playback: boolean }) => void) => {
      callback({ core: true, metadata: true, playback: true });
      return () => undefined;
    },
    onDataChanged: () => () => undefined,
    onSyncProgress: () => () => undefined,
    countLibraryContents: async () => ({ titles: fakeDbState.rows.length, episodes: 0 }),
    listMedia: async () => [...fakeDbState.rows],
    listPlaylists: async () => [],
    readTitleSettings: async () => ({ sets: new Map(), edits: new Map(), texts: new Map() }),
    countMediaItems: async () => fakeDbState.rows.length,
    flushPending: async () => undefined,
    getVersion: () => 1,
    getPendingOpsCount: () => 0,
    syncFromRemoteIfNewer: async () => {
      fakeDbState.syncs += 1;
      if (fakeDbState.failingSyncs > 0) {
        fakeDbState.failingSyncs -= 1;
        throw new Error(fakeDbState.syncError);
      }
      if (fakeDbState.remoteRows.length === 0) return false;
      fakeDbState.rows = [...fakeDbState.remoteRows];
      fakeDbState.remoteRows = [];
      return true;
    },
    close: async () => {
      fakeDbState.closed += 1;
    },
  };
};

// ── Stand-in for the shared reachability module (contract: packages/mobile-media-proxy/src/reachability.ts) ──────
// Network-class failures move it offline, a request that worked moves it online, and, as the real module does,
// `onReachable` fires on every return to online that followed an `offline` or a network-class request failure (never
// for a first start without one). The real module also probes on its own while offline; tests play the probe by
// calling `reach.set("online")`.
const reach = vi.hoisted(() => {
  let state: Reach = "online";
  let lost = false;
  const subscribers = new Set<(next: Reach) => void>();
  const reachables = new Set<() => void>();
  const counts = { ok: 0, failed: 0, ignoredFailures: 0, reachableFired: 0 };
  const grace = { on: false };
  const isNetworkClass = (err: unknown) =>
    err instanceof Error && /Network request failed|LIBRARY_SYNC_STALLED|timed out/.test(`${err.message}`);
  const set = (next: Reach) => {
    const previous = state;
    if (previous === next) return;
    state = next;
    console.info(`[library-store-reach-recovery] reach ${previous} -> ${next}`);
    if (next === "offline") lost = true;
    subscribers.forEach((cb) => cb(next));
    if (next === "online" && lost) {
      lost = false;
      counts.reachableFired += 1;
      reachables.forEach((cb) => cb());
    }
  };
  return {
    /**
     * Plays a probe that answers before the shared module ever reads offline: while on, a network-class failure leaves
     * the state where it is, but still counts as lost, so the next return to online fires `onReachable`.
     */
    grace,
    counts,
    subscribers,
    reachables,
    set,
    get: () => state,
    reset: () => {
      state = "online";
      lost = false;
      subscribers.clear();
      reachables.clear();
      counts.ok = 0;
      counts.failed = 0;
      counts.ignoredFailures = 0;
      counts.reachableFired = 0;
      grace.on = false;
    },
    reportRequestOk: () => {
      counts.ok += 1;
      set("online");
    },
    reportRequestFailed: (err: unknown) => {
      if (!isNetworkClass(err)) {
        counts.ignoredFailures += 1;
        return;
      }
      if (grace.on) {
        counts.ignoredFailures += 1;
        lost = true;
        return;
      }
      counts.failed += 1;
      set("offline");
    },
  };
});
vi.mock("@space/mobile-media-proxy/reachability", () => ({
  getReach: () => reach.get(),
  subscribeReach: (cb: (next: Reach) => void) => {
    reach.subscribers.add(cb);
    return () => {
      reach.subscribers.delete(cb);
    };
  },
  useReach: () =>
    useSyncExternalStore(
      (cb: () => void) => {
        reach.subscribers.add(cb);
        return () => {
          reach.subscribers.delete(cb);
        };
      },
      () => reach.get(),
      () => reach.get(),
    ),
  onReachable: (cb: () => void) => {
    reach.reachables.add(cb);
    return () => {
      reach.reachables.delete(cb);
    };
  },
  reportRequestOk: () => reach.reportRequestOk(),
  reportRequestFailed: (err: unknown) => reach.reportRequestFailed(err),
}));

/** AppState "change" listeners the store registered (the stream gate and the foreground sync). */
const appState = vi.hoisted(() => ({ listeners: new Set<(next: string) => void>() }));
vi.mock("react-native", async () => ({
  ...(await import("./setup/reactNativeMock")).reactNativeBase(),
  Platform: { OS: "android" },
  AppState: {
    currentState: "active",
    addEventListener: (_type: string, fn: (next: string) => void) => {
      appState.listeners.add(fn);
      return { remove: () => appState.listeners.delete(fn) };
    },
  },
}));
const setAppState = (next: string) => appState.listeners.forEach((fn) => fn(next));

/** Every live-stream connection the store opened, newest last; `emit` dispatches as react-native-sse does. */
type FakeStream = {
  closed: boolean;
  emit: (type: string, event?: Record<string, unknown>) => void;
  listenerTypes: () => string[];
};
const sse = vi.hoisted(() => ({ all: [] as FakeStream[] }));
vi.mock("react-native-sse", () => ({
  default: class {
    closed = false;
    private listeners = new Map<string, Set<(event: unknown) => void>>();
    constructor() {
      sse.all.push(this as never);
    }
    addEventListener(type: string, fn: (event: unknown) => void) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type)?.add(fn);
    }
    removeEventListener(type: string, fn: (event: unknown) => void) {
      this.listeners.get(type)?.delete(fn);
    }
    removeAllEventListeners() {
      this.listeners.clear();
    }
    listenerTypes() {
      return [...this.listeners.keys()];
    }
    // react-native-sse 1.2.1 `dispatch`: handlers registered with addEventListener only; never `onerror`/`onmessage`.
    emit(type: string, event: Record<string, unknown> = {}) {
      if (this.closed) return;
      this.listeners.get(type)?.forEach((fn) => fn({ type, ...event }));
    }
    close() {
      this.closed = true;
    }
  },
}));
vi.mock("../src/lib/library/homePartReader", () => ({ readLibraryHome: async () => null }));
vi.mock("../src/lib/libraryDb", () => ({
  LibraryDb: {
    open: async () => makeFakeDb(),
    openLocal: async () => makeFakeDb(),
    openCachedSplit: async () => makeFakeDb(),
    clearLocalCache: async () => undefined,
    claimLocalCache: async () => undefined,
  },
  QuotaExceededError: class extends Error {},
}));
vi.mock("../src/lib/onboarding", () => ({
  clearLibraryKey: async () => undefined,
  getStoredLibraryKey: async () => "key",
  isLibraryKeyAcknowledged: async () => true,
  setLibraryKeyAcknowledged: async () => undefined,
}));
vi.mock("../src/lib/mediaCrypto", () => ({ setMediaKeyFromBase64: () => undefined }));
vi.mock("../src/lib/crypto", () => ({ decryptBase64ToBytes: async () => new Uint8Array() }));
// The device flag says "attached" the whole time: the train's weak link never flips it.
vi.mock("../src/lib/networkListener", () => ({ useNetworkOnline: () => true }));
vi.mock("../src/lib/libraryArtworkCopy", () => ({ startLibraryArtworkCopy: () => ({ migrate: () => undefined, stop: () => undefined }) }));
vi.mock("../src/lib/libraryLeftoverCleanup", () => ({ startLibraryLeftoverCleanup: () => ({ stop: () => undefined }) }));
vi.mock("../src/lib/libraryShowChecks", () => ({ startLibraryShowChecks: () => ({ stop: () => undefined, idle: async () => undefined }) }));
vi.mock("../src/lib/libraryTitleSets", () => ({
  startLibraryTitleSets: () => ({ request: () => undefined, stop: () => undefined, idle: async () => undefined }),
}));
vi.mock("../src/lib/accountTitleLanguage", () => ({
  attachAccountTitleLanguage: () => () => undefined,
  useAccountTitleLanguage: () => "app",
}));
vi.mock("../src/native/pushHandler", () => ({
  getOrCreateDeviceId: async () => "device",
  initializePushNotifications: async () => undefined,
  unregisterPushNotifications: async () => undefined,
}));
vi.mock("@space/mobile-shell/i18n", () => {
  const value = { t: (key: string) => key, i18n: { language: "en" } };
  return { useTranslation: () => value };
});
vi.mock("../src/store/auth", () => {
  const auth = { token: "token", user: { id: "u1", isAdmin: false }, logout: async () => undefined, loading: false };
  return { useAuth: () => auth };
});
vi.mock("@space/shared/api", async (importOriginal) => {
  const actual = await importOriginal<typeof SharedApi>();
  return {
    ...actual,
    getApiBaseUrl: () => "http://api.test",
    getSystemContract: async () => ({ apiVersion: 1, apps: {} }),
    getSystemContractIssue: () => null,
    getLibraryMeta: async () => {
      fakeDbState.metaCalls += 1;
      if (fakeDbState.metaGate) await fakeDbState.metaGate;
      if (fakeDbState.metaDown) throw new TypeError("Network request failed");
      return { exists: true, bootstrapRequired: false, version: 5, snapshotVersion: 1, updatedAt: null, keyProbe: "probe" };
    },
  };
});

// Loaded after the vi.mock factories above are registered (same pattern as the other LibraryProvider tests).
const { LibraryProvider, useLibraryData, useLibraryStatus } = await import("../src/store/library");
const { useLibraryOnline } = await import("../src/lib/useLibraryOnline");
const { resolveNavigatorScreen } = await import("../src/navigation/resolveScreen");

const flush = async (ticks = 40) => {
  for (let i = 0; i < ticks; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
};

let renderer: ReactTestRenderer | null = null;
let loadStatusKind = "";
let loadStatusReason: string | null = null;
let libraryOnline = true;
let observedMedia: Row[] = [];
let screen = "";

const Probe = () => {
  const status = useLibraryStatus();
  loadStatusKind = status.loadStatus.kind;
  loadStatusReason = status.loadStatus.kind === "offline" ? status.loadStatus.reason : null;
  libraryOnline = useLibraryOnline();
  const { media } = useLibraryData();
  observedMedia = media.map((item) => ({ id: item.id, title: item.title }));
  screen = resolveNavigatorScreen({
    authLoading: false,
    user: { id: "u1" },
    contractIssue: status.contractIssue,
    formatTooNew: status.formatTooNew !== null,
    needsKey: status.needsKey,
    errorReportsAnswered: true,
    initializing: status.initializing,
    datasetStatus: status.datasetStatus,
  });
  return null;
};

const state = () => ({
  status: loadStatusKind,
  reason: loadStatusReason,
  libraryOnline,
  reach: reach.get(),
  screen,
  media: observedMedia.length,
  opens: fakeDbState.opens,
  closed: fakeDbState.closed,
  syncs: fakeDbState.syncs,
  metaCalls: fakeDbState.metaCalls,
  streams: sse.all.length,
  reachCounts: { ...reach.counts },
});

const mount = async () => {
  await act(async () => {
    renderer = create(React.createElement(LibraryProvider, null, React.createElement(Probe)));
  });
  await flush();
};

beforeEach(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  fakeDbState.rows = [{ id: "m1", title: "Cached movie" }];
  fakeDbState.remoteRows = [];
  fakeDbState.opens = 0;
  fakeDbState.syncs = 0;
  fakeDbState.closed = 0;
  fakeDbState.failingSyncs = 0;
  fakeDbState.syncError = "Network request failed";
  fakeDbState.metaDown = false;
  fakeDbState.metaCalls = 0;
  fakeDbState.metaGate = null;
  reach.reset();
  sse.all = [];
  appState.listeners.clear();
  loadStatusKind = "";
  loadStatusReason = null;
  libraryOnline = true;
  observedMedia = [];
  screen = "";
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.useRealTimers();
  await act(async () => {
    renderer?.unmount();
  });
  renderer = null;
});

describe("Badger leaves offline by itself, every time the connection comes back (OFFL-PLAY-03)", () => {
  // @req OFFL-PLAY-03 @req OFFL-NET-01
  it("@bugfix @regression-proof a weak link that comes back without a device-network edge recovers in place, three times running", async () => {
    fakeDbState.metaDown = true;
    await mount();
    log("cold start on a dead-but-attached link", state());
    expect(loadStatusKind).toBe("offline");
    expect(observedMedia, "the saved library is on screen").toEqual([{ id: "m1", title: "Cached movie" }]);
    expect(reach.get(), "the failed meta request is reported to the shared reachability state").toBe("offline");

    for (let round = 1; round <= 3; round += 1) {
      fakeDbState.metaDown = false;
      fakeDbState.remoteRows = [{ id: `r${round}`, title: `Added while away ${round}` }];
      await act(async () => {
        reach.set("online"); // the shared probe got an answer
      });
      await flush();
      log(`round ${round}: link back`, state());
      expect(loadStatusKind, `round ${round}: the library goes back online without a restart`).toBe("ready");
      expect(libraryOnline, `round ${round}: titles are no longer greyed`).toBe(true);
      expect(observedMedia).toEqual([{ id: `r${round}`, title: `Added while away ${round}` }]);

      // The tunnel: requests fail again while the phone stays attached.
      fakeDbState.metaDown = true;
      await act(async () => {
        reach.reportRequestFailed(new TypeError("Network request failed"));
      });
      await flush();
      log(`round ${round}: link lost mid-session`, state());
      expect(loadStatusKind, `round ${round}: losing the server mid-session reads as offline`).toBe("offline");
      expect(loadStatusReason).toBe("network");
      expect(libraryOnline, `round ${round}: what is not downloaded greys out`).toBe(false);
      expect(screen, "the library never leaves the main screen").toBe("main");
    }
    expect(fakeDbState.opens, "every recovery happens in place: the library db is opened once").toBe(1);
    expect(fakeDbState.closed, "the open db (and the player reading it) is never closed").toBe(0);
  });

  // @req OFFL-PLAY-03
  it("@bugfix @regression-proof a stream that reopens recovers even when the first sync on the way back stalls", async () => {
    fakeDbState.metaDown = true;
    await mount();
    expect(loadStatusKind).toBe("offline");
    const stream = sse.all.at(-1);
    expect(stream, "the live stream is opened on the saved library").toBeTruthy();

    // The server answers again: the stream opens and sends its meta, but the first sync stalls (LIB-SYNC-27).
    fakeDbState.metaDown = false;
    fakeDbState.failingSyncs = 1;
    fakeDbState.syncError = "LIBRARY_SYNC_STALLED: no progress for 20000 ms";
    await act(async () => {
      stream?.emit("open");
      stream?.emit("message", { data: JSON.stringify({ exists: true, version: 6, snapshotVersion: 1, keyProbe: "probe" }) });
    });
    await flush();
    log("after stream open + stalled sync", state());

    // The stalled sync counts as a network failure; the shared probe then gets an answer again.
    await act(async () => {
      reach.set("online");
    });
    await flush();
    log("after the next probe answered", state());
    expect(loadStatusKind, "the stalled sync is retried and clears offline").toBe("ready");
    expect(fakeDbState.closed).toBe(0);
  });

  // @req OFFL-PLAY-03
  it("@bugfix @regression-proof a dropped stream is reported and reopened as soon as the server is reachable again", async () => {
    await mount();
    expect(loadStatusKind).toBe("ready");
    const first = sse.all.at(-1);
    expect(first?.listenerTypes(), "stream errors are handled through addEventListener (react-native-sse never calls onerror)").toContain(
      "error",
    );
    await act(async () => {
      first?.emit("open");
      first?.emit("error", { message: "Network request failed", xhrStatus: 0 });
    });
    await flush();
    log("after stream network error", state());
    expect(first?.closed, "the dead connection is closed").toBe(true);
    expect(reach.get(), "a stream that drops at the network reports the failure").toBe("offline");
    expect(loadStatusKind).toBe("offline");

    const before = sse.all.length;
    await act(async () => {
      reach.set("online");
    });
    await flush();
    log("after reachable", state());
    expect(sse.all.length, "the stream reconnects at once, not after its backoff").toBeGreaterThan(before);
    expect(sse.all.at(-1)?.closed).toBe(false);
    expect(loadStatusKind).toBe("ready");
  });

  // @req OFFL-PLAY-03
  it("a stream refused by the server (HTTP 401) is not reported as a network loss", async () => {
    await mount();
    const first = sse.all.at(-1);
    await act(async () => {
      first?.emit("error", { message: "unauthorized", xhrStatus: 401 });
    });
    await flush();
    expect(reach.get()).toBe("online");
    expect(reach.counts.failed).toBe(0);
  });

  // @req OFFL-PLAY-03
  it("@bugfix a stream that never opens (captive or half-dead link) is replaced after the connect timeout", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    await mount();
    const first = sse.all.at(-1);
    expect(first).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000);
    });
    await flush();
    log("after connect timeout", state());
    expect(first?.closed, "the hung connection is dropped").toBe(true);
    expect(reach.counts.failed, "the hung connection counts as a network failure").toBeGreaterThan(0);
  });

  // @req OFFL-PLAY-03 @req OFFL-NET-01
  it("@bugfix @regression-proof VPN-masked: the device flag says online throughout, the server is gone then back, and the library comes back online by itself", async () => {
    // Field log, Chris's Pixel (Badger 0.1.154), 2026-12-10: 14:23:52 cellular drops but the always-on VPN keeps an
    // interface up (`DownloadEngine network.allowed=true type=other`), so the device flag never goes false and the
    // old none→connected edge never came. 14:23:56 meta fails → offline. 14:25–14:26 the stream retries every 10 s,
    // all fail. The link then comes back; nothing ever took the library back online.
    // Here the test never calls `reach.set`: only real request outcomes (meta, stream) drive the shared state.
    fakeDbState.metaDown = true;
    await mount();
    expect(loadStatusKind).toBe("offline");
    expect(observedMedia.length, "the saved library is on screen").toBeGreaterThan(0);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const stream = sse.all.at(-1);
      expect(stream?.closed, `attempt ${attempt}: a stream attempt is running`).toBe(false);
      await act(async () => {
        stream?.emit("error", { type: "error", message: "Network request failed", xhrStatus: 0 });
      });
      log(`stream attempt ${attempt} failed`, state());
      expect(loadStatusKind).toBe("offline");
      expect(reach.get()).toBe("offline");
      // The backoff (≤ 30 s) runs out and the stream tries again.
      const count = sse.all.length;
      for (let second = 0; second < 31 && sse.all.length === count; second += 1) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(1_000);
        });
      }
    }
    // The link is back: the next stream attempt opens.
    fakeDbState.metaDown = false;
    fakeDbState.remoteRows = [{ id: "back", title: "Added while on the train" }];
    vi.useRealTimers();
    const next = sse.all.at(-1);
    expect(next?.closed, "a fresh stream attempt is running").toBe(false);
    await act(async () => {
      next?.emit("open");
    });
    await flush();
    log("stream reopened on the VPN-masked link", state());
    expect(loadStatusKind, "a stream that opens takes the library back online, no tap, no restart").toBe("ready");
    expect(libraryOnline).toBe(true);
    expect(observedMedia).toEqual([{ id: "back", title: "Added while on the train" }]);
    expect(fakeDbState.opens).toBe(1);
    expect(fakeDbState.closed).toBe(0);
  });

  // @req OFFL-PLAY-03 @req OFFL-NET-01
  it("@bugfix a stream that opens while the shared state already reads online (no transition to fire) still recovers", async () => {
    fakeDbState.metaDown = true;
    await mount();
    expect(loadStatusKind).toBe("offline");
    // A probe answered first but the recovery it fired failed (the link flapped mid-request), so the shared state
    // is online and the library is still offline: no further transition will come from the shared state.
    await act(async () => {
      reach.set("online");
      // The probe answers before the shared state reads offline again: the failed recovery does not flip it back.
      reach.grace.on = true;
    });
    await flush();
    expect(loadStatusKind).toBe("offline");
    await act(async () => {
      reach.set("online"); // repeated notice: no transition
    });
    fakeDbState.metaDown = false;
    const stream = sse.all.at(-1);
    await act(async () => {
      stream?.emit("open");
    });
    await flush();
    log("after stream open with reach already online", state());
    expect(loadStatusKind).toBe("ready");
  });

  // @req OFFL-PLAY-03 @req OFFL-NET-01
  it("@bugfix @regression-proof coming back to the app while offline re-checks the server and goes online", async () => {
    // Field log 2026-12-10 14:26:09: the foreground sync failed in 8 ms and nothing retried meta after it.
    fakeDbState.metaDown = true;
    await mount();
    expect(loadStatusKind).toBe("offline");
    // Keep the shared state online with no transition (the VPN case: nothing new to report on return).
    await act(async () => {
      reach.set("online");
      reach.grace.on = true;
    });
    await flush();
    fakeDbState.metaDown = false;
    const metaBefore = fakeDbState.metaCalls;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    await act(async () => {
      setAppState("background");
    });
    await act(async () => {
      setAppState("active");
      await vi.advanceTimersByTimeAsync(1_500); // the foreground debounce
    });
    vi.useRealTimers();
    await flush();
    log("after return to foreground", state());
    expect(fakeDbState.metaCalls, "the return re-asked the server").toBeGreaterThan(metaBefore);
    expect(loadStatusKind, "and the library left offline").toBe("ready");
  });

  // @req OFFL-PLAY-03 @req OFFL-NET-01
  it("@bugfix the library is offline while the shared state only went checking → online, and onReachable brings it back", async () => {
    // The library's own request failed while the shared state never read offline (its probe kept answering). The real
    // module then goes "checking" → "online" on its probe and, since a request failed, reports it with `onReachable`:
    // the one path back, no app-side watch of the state.
    reach.grace.on = true;
    fakeDbState.metaDown = true;
    await mount();
    expect(loadStatusKind).toBe("offline");
    expect(reach.get()).toBe("online");
    reach.grace.on = false;
    await act(async () => {
      reach.set("checking");
    });
    fakeDbState.metaDown = false;
    await act(async () => {
      reach.set("online");
    });
    await flush();
    log("after checking -> online", state());
    expect(reach.counts.reachableFired, "the return after the failed request was reported").toBe(1);
    expect(loadStatusKind, "the library left offline on onReachable").toBe("ready");
  });

  // @req OFFL-NET-01
  it("@bugfix the foreground sync gives up on a hung meta request instead of hanging forever", async () => {
    // Field log 2026-12-10 14:41:09: the foreground sync on return started and never finished.
    await mount();
    expect(loadStatusKind).toBe("ready");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    fakeDbState.metaGate = new Promise<void>(() => undefined); // never answers
    await act(async () => {
      setAppState("background");
    });
    await act(async () => {
      setAppState("active");
      await vi.advanceTimersByTimeAsync(1_500);
    });
    expect(reach.counts.failed).toBe(0);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(16_000); // the 15 s meta bound
    });
    vi.useRealTimers();
    await flush();
    log("after hung foreground meta", state());
    expect(reach.counts.failed, "the hung request is reported as a network failure").toBeGreaterThan(0);
    expect(loadStatusKind, "and the library is marked offline, still on screen").toBe("offline");
    expect(observedMedia.length).toBeGreaterThan(0);
  });
});

// Seeded PRNG (mulberry32): the same "random" train ride every run.
const mulberry32 = (seed: number) => () => {
  let t = (seed += 0x6d2b79f5);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

type Link = "none" | "attached_unreachable" | "slow" | "reachable";

describe("chaos: a train ride of random connection changes (OFFL-NET-01)", () => {
  // @req OFFL-NET-01[badger-mobile,badger-tv] @req OFFL-PLAY-03 @req UX-TV-14[badger-tv]
  it.each([1, 7, 42, 2026])(
    "@regression-proof seed %i: the library stays visible, converges to the real reachability after each settle, and never storms",
    async (seed) => {
      const random = mulberry32(seed);
      // Launch on a slow link: the meta request hangs, the saved library must paint anyway.
      const launch = Promise.withResolvers<void>();
      fakeDbState.metaGate = launch.promise;
      await mount();
      log(`seed ${seed}: launch with a hung meta request`, state());
      expect(observedMedia.length, "the saved library is on screen before the server answers").toBeGreaterThan(0);
      expect(screen).toBe("main");
      // The link dies while the launch request is in flight.
      fakeDbState.metaDown = true;
      await act(async () => {
        launch.resolve();
      });
      fakeDbState.metaGate = null;
      await flush();
      expect(loadStatusKind, "a launch request that fails on a dead link leaves the saved library offline").toBe("offline");

      const links: Link[] = ["none", "attached_unreachable", "slow", "reachable"];
      for (let step = 0; step < 40; step += 1) {
        const link = links[Math.floor(random() * links.length)];
        const flipMidRequest = random() < 0.3;
        const reachableAtFirst = link === "reachable" || link === "slow";
        // A slow link, or one about to flip, holds the next request in flight.
        const inFlight = link === "slow" || flipMidRequest ? Promise.withResolvers<void>() : null;
        fakeDbState.metaGate = inFlight?.promise ?? null;
        fakeDbState.metaDown = !reachableAtFirst;
        // What the shared module concludes: device flag down or a failed request → offline; a probe answer → online.
        await act(async () => {
          if (reachableAtFirst) reach.set("online");
          else reach.reportRequestFailed(new TypeError("Network request failed"));
          // Repeated notices of the same state (the 3 s device poll, several requests failing together) must not
          // start anything new.
          if (reachableAtFirst) reach.reportRequestOk();
          else reach.reportRequestFailed(new TypeError("Network request failed: library meta timed out after 15000 ms"));
        });
        // The link flips while the request is in flight: it lands on the other state.
        const reachableAtLast = flipMidRequest ? !reachableAtFirst : reachableAtFirst;
        fakeDbState.metaDown = !reachableAtLast;
        await act(async () => {
          inFlight?.resolve();
        });
        fakeDbState.metaGate = null;
        await flush();
        // Settle: the link holds still; the shared probe tells the truth within its backoff.
        await act(async () => {
          if (reachableAtLast) reach.set("online");
          else reach.reportRequestFailed(new TypeError("Network request failed"));
        });
        await flush();
        const snapshot = { seed, step, link, flipMidRequest, reachableAtLast, ...state() };
        log("step settled", snapshot);
        expect(screen, `step ${step}: never leaves the main screen`).toBe("main");
        expect(observedMedia.length, `step ${step}: the library is always visible`).toBeGreaterThan(0);
        if (reachableAtLast) {
          expect(loadStatusKind, `step ${step}: reachable server → online (${JSON.stringify(snapshot)})`).toBe("ready");
          expect(libraryOnline).toBe(true);
        } else {
          expect(loadStatusKind, `step ${step}: unreachable server → offline (${JSON.stringify(snapshot)})`).toBe("offline");
          expect(libraryOnline).toBe(false);
        }
      }
      log(`seed ${seed}: ride over`, state());
      expect(fakeDbState.opens, "never reopened: the player reading the db is never interrupted").toBe(1);
      expect(fakeDbState.closed, "never closed").toBe(0);
      // No reload storm: one meta request at launch, then at most one per return to online, never one per notice.
      expect(fakeDbState.metaCalls, "no reload storm").toBeLessThanOrEqual(1 + reach.counts.reachableFired);
      expect(reach.counts.reachableFired, "the ride did come back online several times").toBeGreaterThan(3);
    },
  );
});

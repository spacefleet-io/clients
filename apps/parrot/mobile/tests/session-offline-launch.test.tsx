/**
 * @test-id PARROT-MOBILE-SESSION-OFFLINE-LAUNCH-001
 * @level unit
 * @bugfix @regression-proof
 * @req OFFL-NET-01[parrot]
 * @req OFFL-NET-01[parrot-tv]
 * @req PAR-OFFL-04[parrot]
 * @req PAR-SYNC-01[parrot]
 * @why Chris 2026-12-10 (chat, train/bad-signal report): on his Pixel with a very bad signal Parrot loaded for a long
 *   time, then showed "Couldn't open your library" with Try again, instead of the offline library (PAR-OFFL-04). The
 *   start waited with no bound on the key check and the library download before painting anything, and nothing opened
 *   the library again by itself once the connection came back. Now the copy on the phone shows at once, the server's
 *   library follows when it answers (in a bounded time), and every return of the connection opens the newest library
 *   by itself, as often as the connection comes and goes, with no restart, no tap, no reload storm, and without ever
 *   stopping what plays.
 * @why Chris 2026-12-18 (chat): on his Pixel (0.1.139, open since the day before) Home and Library never showed the
 *   album he had added on the desktop (La solitudine) nor the desktop's newer Jump back in, though the phone's open
 *   library held both: its own Home save lost the race to the desktop's snapshot, opened that newer snapshot, replayed
 *   onto it and published v445-447. Only the library module's version moved; the screens read again only when the
 *   session's version changed, and the live stream's later v447 was "already open", so nothing re-read until a restart
 *   (pull to refresh neither). Now every change of the open library's version reaches the session.
 *
 * Mounts the real SessionProvider against a simulated network: `none` (no interface: requests fail at once),
 * `unreachable` (attached, the server never answers), `slow` (answers after 3 s) and `up`. A request's fate is decided
 * when it settles, so a flip mid-request fails it. The reachability state machine is a stand-in that, like the shared
 * one, goes offline on a network-class failure and calls `onReachable` on each offline -> online change.
 */
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ShellAuthSession } from "@space/mobile-shell/services/auth";

const SUITE = "[PARROT-MOBILE-SESSION-OFFLINE-LAUNCH-001]";

type Net = "none" | "unreachable" | "slow" | "up";
type Reach = "online" | "offline" | "checking";

const platform = vi.hoisted(() => ({ OS: "android", isTV: false }));
const w = vi.hoisted(() => {
  const world = {
    net: "up" as Net,
    serverVersion: 5,
    /** The version of the library copy on the phone, null when none. */
    copy: null as number | null,
    /** The version open in the library module, null when none. */
    open: null as number | null,
    reach: "checking" as Reach,
    reachListeners: new Set<(reach: Reach) => void>(),
    reachableListeners: new Set<() => void>(),
    reachableFires: 0,
    reportedOk: 0,
    reportedFailed: 0,
    metaCalls: 0,
    dbDownloads: 0,
    lookups: 0,
    /** The automatic picture passes started, by name. */
    picturePasses: [] as string[],
    stopPlayback: 0,
    /** Warnings logged: each one is an error report on a device that sends them (REL-LOG-06). */
    warnings: [] as string[],
    /** The live stream telling of a newer library, null when not followed. */
    announce: null as ((snapshotVersion: number) => void) | null,
    /** The server's answer to a library download cannot be read. */
    badDownload: false,
    probe: undefined as NodeJS.Timeout | undefined,
    appState: [] as Array<(status: string) => void>,
    /** The library module's change listeners: called with the version now open (a save, its replay or publish). */
    changeListeners: new Set<(openedVersion: number) => void>(),
    setReach: (next: Reach) => {
      const previous = world.reach;
      if (previous === next) return;
      world.reach = next;
      for (const listener of world.reachListeners) listener(next);
      // Like the shared state machine: while offline it probes the API (every 2 s here) until the API answers.
      clearInterval(world.probe);
      world.probe = undefined;
      if (next === "offline")
        world.probe = setInterval(() => {
          if (world.net === "up" || world.net === "slow") world.setReach("online");
        }, 2_000);
      if (previous === "offline" && next === "online") {
        world.reachableFires += 1;
        for (const listener of world.reachableListeners) listener();
      }
    },
    isReachFailure: (error: unknown) =>
      error instanceof TypeError || (typeof error === "object" && error !== null && (error as { error?: string }).error === "timeout"),
    /** One request on the simulated network; `timeoutMs` bounds it as `withRequestTimeout` does. */
    request: <T,>(answer: () => T, timeoutMs?: number): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        const started = world.net;
        const timeout = () => reject(Object.assign(new Error("timeout"), { status: 0, error: "timeout" }));
        let timer: ReturnType<typeof setTimeout> | null = null;
        if (timeoutMs !== undefined) timer = setTimeout(timeout, timeoutMs);
        const settle = () => {
          clearTimeout(timer ?? undefined);
          // Decided when it settles: a flip to no connection mid-request fails it.
          if (world.net === "none") reject(new TypeError("Network request failed"));
          else if (world.net === "unreachable") {
            // The server never answers: only the bound ends it.
            if (timeoutMs !== undefined) timer = setTimeout(timeout, timeoutMs);
          } else resolve(answer());
        };
        if (started === "none") setTimeout(() => {
          clearTimeout(timer ?? undefined);
          reject(new TypeError("Network request failed"));
        }, 50);
        else if (started === "unreachable") return;
        else setTimeout(settle, started === "slow" ? 3_000 : 100);
      }),
  };
  return world;
});

// The app-wide pull to refresh (PAR-REFRESH-01) has its own test (mobile-shell app-pull-refresh).
vi.mock("@space/mobile-shell/pull-to-refresh", () => ({ AppRefreshProvider: ({ children }: { children: unknown }) => children, useAppRefresh: () => null, useAppRefreshScroll: () => ({}) }));
vi.mock("react-native", () => ({
  AppState: {
    currentState: "active",
    addEventListener: (_event: string, listener: (status: string) => void) => {
      w.appState.push(listener);
      return { remove: () => void (w.appState = w.appState.filter((other) => other !== listener)) };
    },
  },
  Platform: platform,
}));
vi.mock("@space/mobile-shell/i18n", () => ({
  getCurrentLanguage: () => "en",
  isMobileUiLanguage: () => true,
  changeLanguage: async () => undefined,
  useTranslation: () => ({ i18n: { language: "en" }, t: (key: string) => key }),
}));
vi.mock("@space/mobile-shell/logger", () => ({
  scopeLogger: () => ({
    info: (event: string, details?: unknown) => console.info("[session]", event, JSON.stringify(details ?? {})),
    warn: (event: string, details?: unknown) => {
      w.warnings.push(event);
      console.info("[session:warn]", event, JSON.stringify(details ?? {}));
    },
  }),
}));
vi.mock("@space/mobile-shell/account-language-prompt", () => ({ askAccountLanguage: async () => "en" }));
vi.mock("@space/shared/api", () => {
  const meta = () => ({ exists: true, keyProbe: null, snapshotVersion: w.serverVersion });
  return {
    LAUNCH_REQUEST_TIMEOUT_MS: 8_000,
    logout: async () => undefined,
    getApiBaseUrl: () => "http://localhost:8000",
    // The launch read is bounded; the plain one (what the start used before) is not.
    getLibraryMetaForLaunch: (_token: string, _app: string, options?: { timeoutMs?: number }) => {
      w.metaCalls += 1;
      return w.request(meta, options?.timeoutMs ?? 8_000);
    },
    getLibraryMeta: () => {
      w.metaCalls += 1;
      return w.request(meta);
    },
    isReachFailure: (error: unknown) => w.isReachFailure(error),
    getMe: async () => ({ user: { id: "u1", email: "a@b.c", uiLanguage: undefined, preferences: {}, access: undefined } }),
    updateSettings: async () => ({ user: {} }),
  };
});
vi.mock("@space/mobile-media-proxy/reachability", () => ({
  getReach: () => w.reach,
  subscribeReach: (listener: (reach: Reach) => void) => {
    w.reachListeners.add(listener);
    return () => void w.reachListeners.delete(listener);
  },
  useReach: () => w.reach,
  reportRequestOk: () => {
    w.reportedOk += 1;
  },
  reportRequestFailed: (error: unknown) => {
    w.reportedFailed += 1;
    if (w.isReachFailure(error)) w.setReach("offline");
  },
  onReachable: (listener: () => void) => {
    w.reachableListeners.add(listener);
    return () => void w.reachableListeners.delete(listener);
  },
}));
vi.mock("@space/mobile-shell/libraryEnvelope", () => ({ decryptBase64ToBytes: async () => new Uint8Array() }));
vi.mock("@react-native-async-storage/async-storage", () => {
  const items = new Map<string, string>();
  return {
    default: {
      getItem: async (key: string) => items.get(key) ?? null,
      setItem: async (key: string, value: string) => void items.set(key, value),
      removeItem: async (key: string) => void items.delete(key),
    },
  };
});
vi.mock("../src/lib/i18n", () => ({ PARROT_LANGUAGE_KEY: "parrot.uiLanguage", setParrotLanguage: async () => undefined }));
vi.mock("../src/lib/stores", () => ({
  sessionStore: { read: async () => ({ token: "saved-token", user: { id: "u1", email: "ada@example.com", emailVerified: true } }), write: async () => undefined },
  libraryKeyStore: { get: async () => "library-key", set: async () => undefined, clear: async () => undefined, acknowledge: async () => undefined },
  keptKeyOwnerStore: { read: async () => null, write: async () => undefined, forget: async () => undefined },
  setupStore: { read: async () => null, write: async () => undefined },
}));
vi.mock("../src/lib/library", () => {
  // The server's library, downloaded: the same bound as the launch reads.
  const download = async () => {
    await w.request(() => undefined, 8_000);
    if (w.badDownload) throw new Error("the answer cannot be read");
    w.dbDownloads += 1;
    w.open = w.serverVersion;
    w.copy = w.serverVersion;
    return w.serverVersion;
  };
  return {
    autoFetchLyrics: async () => ({}),
    autoFetchArtistPictures: async () => {
      w.picturePasses.push("artist pictures");
      return {};
    },
    autoFetchAlbumCovers: async () => {
      w.picturePasses.push("album covers");
      return {};
    },
    autoRefreshCopyChanges: async () => ({}),
    onLibraryChanged: (listener: (openedVersion: number) => void) => {
      w.changeListeners.add(listener);
      return () => void w.changeListeners.delete(listener);
    },
    openLibrary: async () => ({ snapshotVersion: await download() }),
    openLibraryCopy: async () => {
      if (w.copy === null) return null;
      w.open = w.copy;
      return { snapshotVersion: w.copy };
    },
    catchUpLibrary: async (snapshotVersion: number) => {
      if (w.open === null || snapshotVersion <= w.open) return null;
      return download();
    },
    profileLibraryMoves: {},
    removeLibrary: async () => {
      w.copy = null;
      w.open = null;
    },
    saveLibraryEdits: async () => 1,
    queueAutoLyrics: async () => undefined,
    lyricsPending: { hasWanted: () => false, want: () => undefined, clear: () => undefined },
  };
});
vi.mock("@space/mobile-shell/phone-app/library-follow", () => ({
  followLibraryInFront: ({ onSnapshot }: { onSnapshot: (snapshotVersion: number) => void }) => {
    w.announce = onSnapshot;
    return () => void (w.announce = null);
  },
}));
vi.mock("../src/lib/lookup", () => ({
  lookupClient: async () => ({}),
  stopLookup: () => undefined,
  startLookup: () => {
    w.lookups += 1;
  },
  aboveTicketFloor: () => true,
}));
vi.mock("../src/lib/genres", () => ({ loadPhoneGenreCatalog: async () => undefined, resetPhoneGenreIndex: () => undefined }));
vi.mock("../src/lib/kept", () => ({ clearKeeping: async () => undefined, keptLibraryLoaded: async () => undefined, startKeeping: async () => undefined }));
vi.mock("../src/lib/libraryOpen", () => ({
  libraryOpenOutcome: (error: unknown) =>
    (error as { status?: number })?.status === 401 ? "sessionRejected" : error instanceof Error && error.message === "LIBRARY_MISSING" ? "missing" : "error",
}));
vi.mock("../src/lib/playback", () => ({
  stopPlayback: async () => {
    w.stopPlayback += 1;
  },
}));
vi.mock("../src/lib/evenVolume", () => ({ loadEvenVolume: async () => undefined }));
vi.mock("../src/lib/profiles", () => ({
  profileStore: { startSession: async () => undefined, endSession: async () => undefined, refresh: async () => undefined, attachLibrary: () => undefined },
}));
vi.mock("../src/lib/errorReports", () => ({ getErrorReportsSetting: () => ({ errorReports: false }), setErrorReports: async () => undefined }));
vi.mock("@space/mobile-shell/sibling", () => ({ publishSiblingStatus: async () => undefined }));

import { SessionProvider, useSession, type SessionState } from "../src/state/session";

let session: SessionState | null = null;
let statuses: string[] = [];
const Probe = () => {
  session = useSession();
  const status = session.library.status;
  if (statuses[statuses.length - 1] !== status) statuses.push(status);
  return null;
};

let renderer: ReactTestRenderer | null = null;
let clock = 0;

/** Moves the clock on in small steps, letting every promise and render settle on the way. */
const advance = async (ms: number) => {
  for (let step = 0; step < ms; step += 50) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(Math.min(50, ms - step));
    });
  }
  clock += ms;
};

const dump = (step: string) =>
  console.info(
    SUITE,
    step,
    JSON.stringify({
      clock,
      net: w.net,
      reach: w.reach,
      library: session?.library,
      open: w.open,
      copy: w.copy,
      server: w.serverVersion,
      metaCalls: w.metaCalls,
      dbDownloads: w.dbDownloads,
      reachableFires: w.reachableFires,
      reported: { ok: w.reportedOk, failed: w.reportedFailed },
      lookups: w.lookups,
      stopPlayback: w.stopPlayback,
      localChanges: session?.localChanges,
      statuses,
    })
  );

const mount = async () => {
  await act(async () => {
    renderer = create(
      <SessionProvider>
        <Probe />
      </SessionProvider>
    );
  });
};

/** How long a start may take to show the library (OFFL-NET-01: "within a few seconds"). */
const SHOWN_WITHIN_MS = 5_000;

/** Seeded PRNG (mulberry32): the chaos run is the same on every run. */
const prng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  Object.assign(w, {
    net: "up",
    serverVersion: 5,
    copy: null,
    open: null,
    reach: "checking",
    reachableFires: 0,
    reportedOk: 0,
    reportedFailed: 0,
    metaCalls: 0,
    dbDownloads: 0,
    lookups: 0,
    picturePasses: [],
    stopPlayback: 0,
    badDownload: false,
    appState: [],
    probe: undefined,
  });
  Object.assign(platform, { OS: "android", isTV: false });
  w.reachListeners.clear();
  w.reachableListeners.clear();
  w.changeListeners.clear();
  session = null;
  statuses = [];
  clock = 0;
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});

afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = null;
  vi.useRealTimers();
});

// The Apple TV app links no image resizer, so a pass there spent lookups and tickets on pictures it could never save.
describe("@req PAR-META-15[parrot] @req PAR-META-20[parrot] the automatic picture passes", () => {
  it.each([
    { os: "android", isTV: false, passes: ["artist pictures", "album covers"] },
    { os: "android", isTV: true, passes: ["artist pictures", "album covers"] },
    { os: "ios", isTV: false, passes: ["artist pictures", "album covers"] },
    { os: "ios", isTV: true, passes: [] },
  ])("on $os (TV: $isTV) run: $passes", async ({ os, isTV, passes }) => {
    Object.assign(platform, { OS: os, isTV });
    await mount();
    await advance(5_000);
    dump(`picture passes ${w.picturePasses.join(", ")}`);
    expect(session?.library.status).toBe("ready");
    expect(w.picturePasses).toEqual(passes);
  });
});

describe("@req OFFL-NET-01[parrot] @req PAR-OFFL-04[parrot] Parrot shows its library on any connection", () => {
  it("nothing kept, attached but the server never answers: the copy on the phone shows within seconds, the server's once it answers", async () => {
    w.copy = 3;
    w.net = "unreachable";
    // The phone has an interface: the OS calls it online.
    w.reach = "online";
    await mount();
    await advance(SHOWN_WITHIN_MS);
    dump("start, server silent");
    expect(session?.library).toMatchObject({ status: "ready", version: 3 });
    await advance(15_000);
    dump("launch read timed out");
    // The silent server counts as no connection: what is not kept greys out (PAR-OFFL-04).
    expect(w.reach).toBe("offline");
    expect(session?.library).toMatchObject({ status: "ready", version: 3 });
    w.net = "up";
    w.setReach("online");
    await advance(5_000);
    dump("connection back");
    expect(session?.library).toMatchObject({ status: "ready", version: 5 });
    expect(w.lookups).toBeGreaterThan(0);
    expect(statuses).toEqual(["idle", "loading", "ready"]);
    expect(w.stopPlayback).toBe(0);
  });

  it("no copy and a silent server: says so within the bound, then opens by itself when the connection comes back", async () => {
    w.net = "unreachable";
    w.reach = "online";
    await mount();
    await advance(10_000);
    dump("no copy, server silent");
    expect(session?.library.status).toBe("error");
    // No tap on Try again: the connection coming back is enough.
    w.net = "up";
    w.setReach("online");
    await advance(5_000);
    dump("connection back");
    expect(session?.library).toMatchObject({ status: "ready", version: 5 });
    expect(w.lookups).toBeGreaterThan(0);
  });

  it("@req REL-LOG-06[parrot] no copy and no network: the failed open is no reported warning, and the library opens once back", async () => {
    w.net = "none";
    w.reach = "online";
    w.warnings = [];
    await mount();
    await advance(5_000);
    dump("no copy, no network");
    expect(session?.library.status).toBe("error");
    expect(w.warnings).not.toContain("library.open_failed");
    w.net = "up";
    w.setReach("online");
    await advance(5_000);
    dump("connection back");
    expect(session?.library).toMatchObject({ status: "ready", version: 5 });
  });

  it("@req REL-LOG-06[parrot] another device's save not fetched for want of a network is no reported warning, any other failure is", async () => {
    w.copy = 5;
    w.reach = "online";
    await mount();
    await advance(SHOWN_WITHIN_MS);
    w.warnings = [];
    w.serverVersion = 6;
    w.net = "none";
    await act(async () => w.announce!(6));
    await advance(1_000);
    dump("save announced, no network");
    expect(w.warnings).toEqual([]);
    expect(session?.library).toMatchObject({ status: "ready", version: 5 });
    w.net = "up";
    w.badDownload = true;
    await act(async () => w.announce!(6));
    await advance(1_000);
    dump("save announced, unreadable answer");
    expect(w.warnings).toEqual(["library.catch_up_failed"]);
  });

  it("goes offline and back any number of times without a restart, opening the newest library each time", async () => {
    w.copy = 4;
    w.reach = "online";
    await mount();
    await advance(SHOWN_WITHIN_MS);
    dump("online start");
    expect(session?.library).toMatchObject({ status: "ready", version: 5 });
    for (let round = 1; round <= 5; round += 1) {
      w.net = "none";
      w.setReach("offline");
      await advance(3_000);
      // Another device saves meanwhile.
      w.serverVersion += 1;
      w.net = round % 2 ? "slow" : "up";
      w.setReach("online");
      await advance(8_000);
      dump(`round ${round}`);
      expect(session?.library).toMatchObject({ status: "ready", version: w.serverVersion });
    }
    expect(statuses).toEqual(["idle", "loading", "ready"]);
    // One read per return of the connection (and one at start): no reload storm.
    expect(w.metaCalls).toBeLessThanOrEqual(w.reachableFires + 1);
    expect(w.stopPlayback).toBe(0);
  });

  it("a seeded chaos of drops, silent links, slow links and flips mid-request and mid-launch converges every time", async () => {
    const random = prng(20261210);
    const nets: Net[] = ["none", "unreachable", "slow", "up"];
    w.copy = 2;
    w.net = "unreachable";
    w.setReach("online");
    // A flip during launch: the start begins on a silent link.
    await mount();
    await advance(SHOWN_WITHIN_MS);
    dump("launch");
    expect(session?.library).toMatchObject({ status: "ready" });
    for (let step = 1; step <= 40; step += 1) {
      // A burst of quick flips, some landing mid-request.
      const flips = 1 + Math.floor(random() * 4);
      for (let flip = 0; flip < flips; flip += 1) {
        w.net = nets[Math.floor(random() * nets.length)];
        // What the shared state machine sees at once: an interface gone is offline; a working link, after its probe,
        // is online; a silent link changes nothing until a request fails.
        if (w.net === "none") w.setReach("offline");
        else if (w.net !== "unreachable" && random() < 0.6) w.setReach("online");
        // Another device saves while this phone cannot reach the server; the next return must bring it here. (While
        // the link works, the live stream brings saves: PAR-SYNC-01, tested on its own.)
        if (random() < 0.3 && w.reach === "offline") w.serverVersion += 1;
        await advance(Math.floor(random() * 3_000));
        expect(session?.library.status).toBe("ready");
      }
      // Settle: the shared probe finds the truth.
      if (w.net === "up" || w.net === "slow") w.setReach("online");
      if (w.net === "none") w.setReach("offline");
      await advance(30_000);
      const reachable = w.net === "up" || w.net === "slow";
      dump(`step ${step} settled (${reachable ? "reachable" : "not reachable"})`);
      expect(session?.library.status).toBe("ready");
      if (reachable) {
        expect(w.reach).toBe("online");
        expect(session?.library.version).toBe(w.serverVersion);
      } else if (w.net === "unreachable" && w.reach === "offline") {
        expect(session?.library.version).toBe(w.open);
      }
    }
    dump("chaos done");
    // Once shown, the library never went away (playback reads it; nothing stopped it).
    expect(statuses).toEqual(["idle", "loading", "ready"]);
    expect(w.stopPlayback).toBe(0);
    // No reload storm: one start read, then at most one load per return of the connection (one may queue behind
    // another still running).
    expect(w.metaCalls).toBeLessThanOrEqual(1 + 2 * w.reachableFires);
  });
});

describe("@req PAR-SYNC-01[parrot] the screens follow every version the open library moves to", () => {
  it("a phone save that opened another device's newer snapshot and published on it moves the session's version, so the screens read again", async () => {
    w.copy = 433;
    w.serverVersion = 433;
    w.reach = "online";
    await mount();
    await advance(SHOWN_WITHIN_MS);
    dump("open at 433");
    expect(session?.library).toMatchObject({ status: "ready", version: 433 });
    // The desktop published 444 (a new album); the phone's Home save lost the race, opened 444, replayed and
    // published 445: the library module reports its open version, the live stream's 445 is "already open".
    w.serverVersion = 445;
    w.open = 445;
    await act(async () => {
      for (const listener of w.changeListeners) listener(445);
    });
    dump("phone published 445 over the desktop's 444");
    expect(session?.library).toMatchObject({ status: "ready", version: 445 });
    expect(statuses).toEqual(["idle", "loading", "ready"]);
    expect(w.stopPlayback).toBe(0);
  });
});

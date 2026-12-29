/**
 * LIB-SYNC-29 on the phone and the TV: a device with no library yet shows Home from the small Home part while the whole
 * library downloads, then switches to the whole one. Mounts the real LibraryProvider around a fake LibraryDb whose
 * `open` the test holds, and a fake part reader.
 */
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import type * as SharedApi from "@space/shared/api";
import type { ViewingScope } from "@space/shared/profileViewing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = { id: string; title: string };

const ctl = vi.hoisted(() => ({
  /** The whole library's download, answered by the test. */
  open: null as { resolve: (db: unknown) => void; reject: (error: Error) => void } | null,
  openCalls: 0,
  /** What the part reader answers for each profile id; "fail" throws, absent = no part. */
  parts: new Map<string, { id: string; title: string }[] | "fail">(),
  partReads: [] as string[],
  writes: [] as string[],
}));

const row = (item: Row) => ({ ...item, progressPct: 0 });

const makeFakeDb = (rows: Row[]) => ({
  getDatasetStatus: () => ({ core: true, metadata: true, playback: true }),
  onDatasetStatus: () => () => undefined,
  onDataChanged: () => () => undefined,
  onSyncProgress: () => () => undefined,
  countLibraryContents: async () => ({ titles: rows.length, episodes: 0 }),
  listMedia: async () => rows.map(row),
  listPlaylists: async () => [],
  readTitleSettings: async () => ({ sets: new Map(), edits: new Map(), texts: new Map() }),
  countMediaItems: async () => rows.length,
  flushPending: async () => undefined,
  getVersion: () => 7,
  getPendingOpsCount: () => 0,
  syncFromRemoteIfNewer: async () => false,
  getMediaDetails: async (id: string) => ({ id, title: `Details of ${id}` }),
  addToPlaylist: async (playlistId: string, mediaId: string) => {
    ctl.writes.push(`${playlistId}:${mediaId}`);
  },
  writeSetting: async (key: string, value: string) => {
    ctl.writes.push(`${key}=${value}`);
  },
  setPlaybackProgress: async (mediaId: string, _episodeId: string | null, progressPct: number) => {
    ctl.writes.push(`progress ${mediaId}=${progressPct}`);
  },
  readSetting: async () => null,
  getProfileSettings: async () => null,
  setProfileSettings: async () => undefined,
  close: async () => undefined,
});

vi.mock("react-native", async () => ({
  ...(await import("./setup/reactNativeMock")).reactNativeBase(),
  Platform: { OS: "android" },
  AppState: { currentState: "active", addEventListener: () => ({ remove: () => undefined }) },
}));
vi.mock("react-native-sse", () => ({
  default: class {
    onmessage: unknown = null;
    onerror: unknown = null;
    addEventListener() {}
    removeEventListener() {}
    close() {}
  },
}));
vi.mock("../src/lib/libraryDb", () => ({
  LibraryDb: {
    openCachedSplit: async () => null,
    open: () => {
      ctl.openCalls += 1;
      return new Promise((resolve, reject) => {
        ctl.open = { resolve, reject };
      });
    },
    openLocal: async () => {
      throw new Error("LIBRARY_CACHE_MISSING");
    },
    clearLocalCache: async () => undefined,
    claimLocalCache: async () => undefined,
  },
  QuotaExceededError: class extends Error {},
}));
vi.mock("../src/lib/library/homePartReader", () => ({
  readLibraryHome: async (_token: string, _key: string, scope: ViewingScope) => {
    ctl.partReads.push(scope.profileId ?? "main");
    const rows = ctl.parts.get(scope.profileId ?? "main");
    if (rows === "fail") throw new Error("HOME_PART_MANIFEST_INVALID");
    if (!rows) return null;
    return {
      media: rows.map(row),
      playlists: [{ id: "fav", name: "Favorites", slug: "favorites", isSystem: true }],
      playlistItems: new Map([["fav", rows.map((item) => item.id)]]),
      titleSettings: { sets: new Map(), edits: new Map(), texts: new Map() },
      settings: new Map([["badger.home", { value: "layout", updatedAt: "2026-12-23T00:00:00.000Z" }]]),
      version: 5,
    };
  },
}));
vi.mock("../src/lib/onboarding", () => ({
  clearLibraryKey: async () => undefined,
  getStoredLibraryKey: async () => "key",
  isLibraryKeyAcknowledged: async () => true,
  setLibraryKeyAcknowledged: async () => undefined,
}));
vi.mock("../src/lib/mediaCrypto", () => ({ setMediaKeyFromBase64: () => undefined }));
vi.mock("../src/lib/crypto", () => ({ decryptBase64ToBytes: async () => new Uint8Array() }));
// The shared reachability state held online and quiet: these tests drive the load and sync paths, not reconnection.
vi.mock("@space/mobile-media-proxy/reachability", () => ({
  getReach: () => "online",
  subscribeReach: () => () => undefined,
  useReach: () => "online",
  reportRequestOk: () => undefined,
  reportRequestFailed: () => undefined,
  onReachable: () => () => undefined,
}));
// The artwork copy (META-ART-01) talks to the metadata service and the storage tunnel: a no-op stand-in here.
vi.mock("../src/lib/libraryArtworkCopy", () => ({ startLibraryArtworkCopy: () => ({ migrate: () => undefined, stop: () => undefined }) }));
vi.mock("../src/lib/libraryLeftoverCleanup", () => ({ startLibraryLeftoverCleanup: () => ({ stop: () => undefined }) }));
vi.mock("../src/lib/libraryShowChecks", () => ({ startLibraryShowChecks: () => ({ stop: () => undefined, idle: async () => undefined }) }));
vi.mock("../src/lib/libraryTitleSets", () => ({
  startLibraryTitleSets: () => ({ request: () => undefined, stop: () => undefined, idle: async () => undefined }),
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
vi.mock("../src/lib/profileSettings", () => ({ attachProfileSettingsLibrary: () => () => undefined }));
vi.mock("../src/store/auth", () => {
  // Stable identity: the store's load effect depends on `logout`.
  const auth = { token: "token", user: { id: "u1", isAdmin: false }, logout: async () => undefined, loading: false };
  return { useAuth: () => auth };
});
vi.mock("@space/shared/api", async (importOriginal) => ({
  ...(await importOriginal<typeof SharedApi>()),
  getApiBaseUrl: () => "http://api.test",
  getSystemContract: async () => ({ apiVersion: 1, apps: {} }),
  getSystemContractIssue: () => null,
  getLibraryMeta: async () => ({ exists: true, version: 5, snapshotVersion: 1, updatedAt: null, keyProbe: null }),
}));

const { LibraryProvider, useLibrary } = await import("../src/store/library");
const { setViewingScope } = await import("../src/lib/profiles/activeViewingScope");
const { MAIN_VIEWING_SCOPE, viewingScopeFor } = await import("@space/shared/profileViewing");
const { getAccountTitleLanguage, setAccountTitleLanguage } = await import("../src/lib/accountTitleLanguage");

const flush = async () => {
  for (let i = 0; i < 20; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
};

let renderer: ReactTestRenderer | null = null;
let library: ReturnType<typeof useLibrary>;

const Probe = () => {
  library = useLibrary();
  return null;
};

const mount = async () => {
  await act(async () => {
    renderer = create(React.createElement(LibraryProvider, null, React.createElement(Probe)));
  });
  await flush();
};

const arrive = async (...ids: string[]) => {
  await act(async () => ctl.open!.resolve(makeFakeDb(ids.map((id) => ({ id, title: id })))));
  await flush();
};

const shown = () => ({
  titles: library.media.map((item) => item.id),
  status: library.loadStatus.kind,
  initializing: library.initializing,
  settled: library.settled,
  datasets: library.datasetStatus,
});

beforeEach(() => {
  // React's act() reads this flag off the global; the global type has no such field.
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  ctl.open = null;
  ctl.openCalls = 0;
  ctl.parts = new Map([["main", [{ id: "m1", title: "From the part" }]]]);
  ctl.partReads = [];
  ctl.writes = [];
});

afterEach(async () => {
  await act(async () => {
    renderer?.unmount();
  });
  renderer = null;
  setViewingScope(MAIN_VIEWING_SCOPE);
});

describe("a phone or TV with no library yet", () => {
  it("@req LIB-SYNC-29[badger-mobile,badger-tv] shows Home from the part before the whole library is in, then switches to the whole", async () => {
    await mount();
    expect(shown()).toEqual({
      titles: ["m1"],
      status: "ready",
      initializing: false,
      settled: false,
      datasets: { core: true, metadata: false, playback: false },
    });
    expect(await library.listPlaylistItems("fav")).toEqual(["m1"]);
    expect(await library.readSetting("badger.home")).toBe("layout");
    expect(await library.getSystemPlaylistId("favorites")).toBe("fav");

    await arrive("m1", "m2");
    expect(shown()).toEqual({
      titles: ["m1", "m2"],
      status: "ready",
      initializing: false,
      settled: true,
      datasets: { core: true, metadata: true, playback: true },
    });
  });

  it.each([
    ["no part", undefined],
    ["a part that does not open", "fail" as const],
    ["an empty part (it says nothing about the library yet)", []],
  ])("@req LIB-SYNC-29[badger-mobile,badger-tv] with %s, keeps loading until the whole library is in", async (_case, part) => {
    ctl.parts = new Map(part === undefined ? [] : [["main", part]]);
    await mount();
    expect(ctl.partReads).toEqual(["main"]);
    expect(shown()).toMatchObject({ titles: [], status: "loading", initializing: true, settled: false });
    await arrive("m1");
    expect(shown()).toMatchObject({ titles: ["m1"], status: "ready", initializing: false });
  });

  it("@req LIB-SYNC-29[badger-mobile,badger-tv] opening a title waits for the whole library, then shows it", async () => {
    await mount();
    // What the title page does, with the callbacks of the render it was opened from.
    const { awaitDatasetReady, getMediaDetails } = library;
    let opened: unknown = "waiting";
    void awaitDatasetReady("metadata").then(async () => {
      opened = await getMediaDetails("m1");
    });
    await flush();
    expect(opened).toBe("waiting");
    await arrive("m1");
    expect(opened).toMatchObject({ id: "m1", title: "Details of m1" });
  });

  it("@req LIB-SYNC-29[badger-mobile,badger-tv] a change made on the part waits for the whole library and lands there", async () => {
    await mount();
    const added = library.addToPlaylist("fav", "m1");
    setAccountTitleLanguage("original");
    await flush();
    expect(ctl.writes).toEqual([]);
    expect(getAccountTitleLanguage(), "the answer shows at once").toBe("original");
    await arrive("m1");
    await added;
    expect([...ctl.writes].sort()).toEqual(["fav:m1", "title_language_v2=original"]);
  });

  it("@req LIB-SYNC-29[badger-mobile,badger-tv] a playback position saved on the part waits for the whole library and lands there", async () => {
    await mount();
    const saved = library.setPlaybackProgress("m1", null, 38, { positionSeconds: 2200, durationSeconds: 5781 }, true);
    await flush();
    expect(ctl.writes).toEqual([]);
    await arrive("m1");
    await saved;
    console.log("progress saved on the Home part", ctl.writes);
    expect(ctl.writes).toEqual(["progress m1=38"]);
  });

  it("@req LIB-SYNC-29[badger-mobile,badger-tv] a whole library that cannot be opened takes the part off the screen", async () => {
    await mount();
    const added = library.addToPlaylist("fav", "m1");
    await act(async () => ctl.open!.reject(new Error("LIBRARY_FORMAT_TOO_NEW: storage observed=9 supported=2")));
    await flush();
    await added;
    expect(ctl.writes).toEqual([]);
    expect(shown()).toMatchObject({ titles: [], status: "format_too_new", datasets: { core: false } });
  });

  it("@req LIB-SYNC-29[badger-mobile,badger-tv] pull-to-refresh on the part joins the download already running", async () => {
    await mount();
    let refreshed = false;
    void library.refresh().then(() => {
      refreshed = true;
    });
    await flush();
    expect({ refreshed, opens: ctl.openCalls, titles: library.media.length }).toEqual({ refreshed: false, opens: 1, titles: 1 });
    await arrive("m1");
    expect({ refreshed, opens: ctl.openCalls }).toEqual({ refreshed: true, opens: 1 });
  });

  it("@req LIB-SYNC-29[badger-mobile,badger-tv] a profile switch never leaves the other profile's Home on screen", async () => {
    await mount();
    await act(async () => setViewingScope(viewingScopeFor({ id: "kid", isMain: false })));
    await flush();
    expect(ctl.partReads).toEqual(["main", "kid"]);
    expect(shown()).toMatchObject({ titles: [], status: "loading", datasets: { core: false } });
    ctl.parts.set("other", [{ id: "m9", title: "Other" }]);
    await act(async () => setViewingScope(viewingScopeFor({ id: "other", isMain: false })));
    await flush();
    expect(shown()).toMatchObject({ titles: ["m9"], status: "ready" });
  });

  it("@req LIB-SYNC-29[badger-mobile,badger-tv] a part read after the whole library is in changes nothing", async () => {
    ctl.parts = new Map();
    await mount();
    await arrive("m1", "m2");
    ctl.parts.set("kid", [{ id: "old", title: "Late" }]);
    await act(async () => setViewingScope(viewingScopeFor({ id: "kid", isMain: false })));
    await flush();
    expect(ctl.partReads).toEqual(["main"]);
    expect(library.media.map((item) => item.id)).toEqual(["m1", "m2"]);
  });
});

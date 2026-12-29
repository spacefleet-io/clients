/**
 * @test-id MOBILE-LIBRARY-STORE-TITLE-SETS-001
 * @level unit
 * @bugfix
 * @regression-proof
 *
 * Why this exists (issue #6314): each device rewrote the one synced media row to its own screen language, so the
 * phone (fr) and the Apple TV (en) undid each other forever. Titles are now picked at draw time from the synced
 * `title_sets_v2:` / `title_edit_v2:` settings, the account-wide option and the ACCOUNT language (the signed-in
 * user's `uiLanguage`), never the device's. The store re-reads them when a sync changes only those settings and
 * never asks the fill-in runner on a sync.
 *
 * Mounts the real LibraryProvider with react-test-renderer around a fake LibraryDb.
 *
 * @req ACCT-PROF-03[badger-mobile]
 * @req LIB-LANG-03[badger-mobile]
 */
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import type * as SharedApi from "@space/shared/api";
import { serializeTextEdit, textEditKey } from "@space/shared/textEdit";
import { serializeTitleEdit, serializeTitleSets, titleEditKey, titleSetsKey } from "@space/shared/titleSets";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { titleSettingsFromRows } from "../src/lib/titleSettings";

const TAG = "[library-store-title-sets]";
const log = (phase: string, data?: unknown) =>
  console.info(`${TAG} ${phase}${data === undefined ? "" : ` ${JSON.stringify(data)}`}`);

type Row = { id: string; title: string; posterPath: string | null; backdropPath: string | null; originalTitle: string; originalLanguage: string };

const row: Row = {
  id: "bhd",
  title: "Black Hawk Down",
  posterPath: "/en.jpg",
  backdropPath: "/en-back.jpg",
  originalTitle: "Black Hawk Down",
  originalLanguage: "en",
};

const FRENCH_SETS = serializeTitleSets({
  sets: {
    fr: { title: "La Chute du faucon noir", posterPath: null, backdropPath: null },
    en: { title: "Black Hawk Down", posterPath: null, backdropPath: null },
  },
  fetchedAt: "2026-12-09T00:00:00.000Z",
});

const state = {
  rows: [row] as Row[],
  settings: new Map<string, string>(),
  dataListeners: new Set<() => void>(),
  runnerArgs: null as { accountLanguage: () => string } | null,
  runnerRequests: [] as string[],
  auth: { token: "token", user: { id: "u1", isAdmin: false, uiLanguage: "fr" as string | null }, logout: async () => undefined, loading: false },
  deviceLanguage: "en",
};

const makeFakeDb = () => ({
  getDatasetStatus: () => ({ core: true, metadata: true, playback: true }),
  onDatasetStatus: (callback: (status: { core: boolean; metadata: boolean; playback: boolean }) => void) => {
    callback({ core: true, metadata: true, playback: true });
    return () => undefined;
  },
  onDataChanged: (callback: () => void) => {
    state.dataListeners.add(callback);
    return () => state.dataListeners.delete(callback);
  },
  onSyncProgress: () => () => undefined,
  countLibraryContents: async () => ({ titles: state.rows.length, episodes: 0 }),
  listMedia: async () => [...state.rows],
  listPlaylists: async () => [],
  readTitleSettings: async () =>
    titleSettingsFromRows([...state.settings].map(([key, value]) => ({ key, value }))),
  readSetting: async (key: string) => state.settings.get(key) ?? null,
  writeSetting: async (key: string, value: string) => {
    state.settings.set(key, value);
  },
  getProfileSettings: async () => null,
  getMediaDetails: async (id: string) => state.rows.find((item) => item.id === id) ?? null,
  countMediaItems: async () => state.rows.length,
  flushPending: async () => undefined,
  getVersion: () => 1,
  getPendingOpsCount: () => 0,
  syncFromRemoteIfNewer: async () => false,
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
vi.mock("../src/lib/library/homePartReader", () => ({ readLibraryHome: async () => null }));
vi.mock("../src/lib/libraryDb", () => ({
  LibraryDb: {
    open: async () => makeFakeDb(),
    openLocal: async () => makeFakeDb(),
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
// The shared reachability state held online and quiet: these tests drive the load and sync paths, not reconnection.
vi.mock("@space/mobile-media-proxy/reachability", () => ({
  getReach: () => "online",
  subscribeReach: () => () => undefined,
  useReach: () => "online",
  reportRequestOk: () => undefined,
  reportRequestFailed: () => undefined,
  onReachable: () => () => undefined,
}));
vi.mock("../src/lib/libraryArtworkCopy", () => ({ startLibraryArtworkCopy: () => ({ migrate: () => undefined, stop: () => undefined }) }));
vi.mock("../src/lib/libraryLeftoverCleanup", () => ({ startLibraryLeftoverCleanup: () => ({ stop: () => undefined }) }));
vi.mock("../src/lib/libraryShowChecks", () => ({ startLibraryShowChecks: () => ({ stop: () => undefined, idle: async () => undefined }) }));
vi.mock("../src/lib/libraryTitleSets", () => ({
  startLibraryTitleSets: (args: { accountLanguage: () => string }) => {
    state.runnerArgs = args;
    return {
      request: (reason: string) => {
        state.runnerRequests.push(reason);
      },
      stop: () => undefined,
      idle: async () => undefined,
    };
  },
}));
vi.mock("../src/native/pushHandler", () => ({
  getOrCreateDeviceId: async () => "device",
  initializePushNotifications: async () => undefined,
  unregisterPushNotifications: async () => undefined,
}));
vi.mock("@space/mobile-shell/i18n", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: state.deviceLanguage } }),
}));
vi.mock("../src/store/auth", () => ({ useAuth: () => state.auth }));
vi.mock("@space/shared/api", async (importOriginal) => {
  const actual = await importOriginal<typeof SharedApi>();
  return {
    ...actual,
    getApiBaseUrl: () => "http://api.test",
    getSystemContract: async () => ({ apiVersion: 1, apps: {} }),
    getSystemContractIssue: () => null,
    getLibraryMeta: async () => ({ exists: true, version: 5, snapshotVersion: 1, updatedAt: null, keyProbe: null }),
  };
});

const { LibraryProvider, useLibraryActions, useLibraryData } = await import("../src/store/library");

const flush = async () => {
  for (let i = 0; i < 12; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
};

let renderer: ReactTestRenderer | null = null;
let shownTitles: string[] = [];
let getDetails: ((id: string) => Promise<{ title: string; textEdit?: string | null } | null>) | null = null;

const Probe = () => {
  const { media } = useLibraryData();
  const { getMediaDetails } = useLibraryActions();
  shownTitles = media.map((item) => item.title);
  getDetails = getMediaDetails;
  return null;
};

const mount = async () => {
  await act(async () => {
    renderer = create(React.createElement(LibraryProvider, null, React.createElement(Probe)));
  });
  await flush();
};

const dataChanged = async () => {
  await act(async () => {
    state.dataListeners.forEach((listener) => listener());
  });
  await flush();
};

beforeEach(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  state.rows = [row];
  state.settings = new Map([[titleSetsKey("bhd"), FRENCH_SETS]]);
  state.dataListeners.clear();
  state.runnerArgs = null;
  state.runnerRequests = [];
  state.auth.user.uiLanguage = "fr";
  state.deviceLanguage = "en";
  shownTitles = [];
  getDetails = null;
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(async () => {
  await act(async () => {
    renderer?.unmount();
  });
  renderer = null;
});

describe("library store picks titles at draw time", () => {
  it("shows the account language's title on a device whose screen language differs", async () => {
    await mount();
    log("shown", { shownTitles, device: state.deviceLanguage, account: state.auth.user.uiLanguage });
    expect(shownTitles, "the account is French: the English device shows the French title").toEqual(["La Chute du faucon noir"]);
    expect((await getDetails!("bhd"))?.title, "the details screen shows the same title").toBe("La Chute du faucon noir");
    expect(state.runnerArgs?.accountLanguage(), "the fill-in runner is told the account language").toBe("fr");
  });

  it("falls back to the screen language only when the account has none", async () => {
    state.auth.user.uiLanguage = null;
    await mount();
    log("shown without account language", { shownTitles });
    expect(shownTitles).toEqual(["Black Hawk Down"]);
    expect(state.runnerArgs?.accountLanguage()).toBe("en");
  });

  it("shows the user's edit over any set", async () => {
    state.settings.set(
      titleEditKey("bhd"),
      serializeTitleEdit({ title: "Ma version", posterPath: null, backdropPath: null, updatedAt: "2026-12-09T01:00:00.000Z" })
    );
    await mount();
    log("shown with edit", { shownTitles });
    expect(shownTitles).toEqual(["Ma version"]);
    expect((await getDetails!("bhd"))?.title).toBe("Ma version");
  });

  it("@bugfix edited-description-never-shown @req LIB-LANG-04[badger-mobile,badger-tv]: hands the screens the texts the user typed", async () => {
    const typed = serializeTextEdit({ overview: "Mes mots", episodes: {} }, "2026-12-29T01:00:00.000Z");
    await mount();
    expect((await getDetails!("bhd"))?.textEdit).toBeUndefined();
    state.settings.set(textEditKey("bhd"), typed);
    await dataChanged();
    expect((await getDetails!("bhd"))?.textEdit).toBe(typed);
  });

  it("refreshes when a sync changes only a title-set row, and never asks the runner on a sync", async () => {
    state.settings.clear();
    await mount();
    expect(shownTitles, "no sets yet: the row's own title").toEqual(["Black Hawk Down"]);
    expect(state.runnerRequests, "the runner is asked once, on open").toEqual(["open"]);

    state.settings.set(titleSetsKey("bhd"), FRENCH_SETS);
    await dataChanged();
    log("after a sync that changed only the sets", { shownTitles, requests: state.runnerRequests });
    expect(shownTitles).toEqual(["La Chute du faucon noir"]);
    expect(state.runnerRequests, "a sync is never a reason to run the pass").toEqual(["open"]);
  });
});

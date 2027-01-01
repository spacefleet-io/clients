// @vitest-environment jsdom
/**
 * @test-id DESKTOP-LIBRARY-HOME-PART-001
 * @level integration (jsdom, the real LibraryProvider over a fake library bridge)
 * @req LIB-SYNC-29[badger-desktop]
 *
 * A computer with no library yet shows Home from the library's Home part while the whole one downloads. A change made
 * meanwhile and opening a title wait for the whole one; the part never covers it, never shows another profile's Home,
 * and whatever is wrong with the part the window waits as before.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const log = (label: string, data?: unknown) => console.info(`[library-home-part:${label}] ${JSON.stringify(data ?? null)}`);

const store = vi.hoisted(() => ({
  profiles: { userId: "user-1", status: "ready", activeId: "main", profiles: [] as { id: string; isMain: boolean }[] },
}));

vi.mock("@/api", () => ({
  ApiError: class ApiError extends Error {},
  getLibraryMeta: () => Promise.resolve({ exists: true, keyProbe: "probe" }),
  getLibraryMetaForLaunch: () => Promise.resolve({ exists: true, keyProbe: "probe" }),
  getMe: () => Promise.resolve({}),
  getMetadataDetails: () => Promise.resolve(null),
  deleteStorageObjects: () => Promise.resolve(),
}));
vi.mock("@/auth", () => {
  const auth = {
    token: "token",
    user: { id: "user-1" },
    logout: () => Promise.resolve(),
    systemIssue: null,
    sessionStands: () => Promise.resolve(true),
  };
  return { useAuth: () => auth };
});
vi.mock("@/lib/onboarding", () => ({
  isLibraryKeyAcknowledged: () => Promise.resolve(true),
  getStoredLibraryKey: () => Promise.resolve("a2V5"),
  clearLibraryKey: () => Promise.resolve(),
}));
vi.mock("@/lib/crypto", () => ({ decryptBase64ToBytes: () => Promise.resolve(new Uint8Array([1])) }));
vi.mock("@/lib/profileStore", () => ({ useProfiles: () => store.profiles, attachProfileLibrary: () => undefined }));
vi.mock("@space/desktop-shell/services/runtime-status", () => ({ useRuntimeInstanceId: () => 0 }));
// Background passes that start once the library is open: not under test.
vi.mock("@/lib/libraryRemoteSyncStream", () => ({ attachLibraryRemoteSyncStream: () => () => undefined }));
vi.mock("@/lib/crewBackfill", () => ({ startCrewBackfill: () => ({ stop: () => undefined, done: Promise.resolve(null) }) }));
vi.mock("@/lib/titleSetsPass", () => ({
  startTitleSetsFill: () => ({ stop: () => undefined, done: Promise.resolve(null) }),
  createTitleSetsRunner: () => ({ request: () => undefined, idle: () => Promise.resolve(), stop: () => undefined }),
}));
vi.mock("@space/library-db-runtime/castRefetch", () => ({ refetchCollapsedCasts: () => new Promise(() => undefined) }));
vi.mock("@space/library-db-definition/artworkCopy", async (original) => ({
  ...(await original<object>()),
  scheduleArtworkMigration: () => Promise.resolve(),
}));

import { LibraryProvider, useLibrary, useLibraryActions, useLibraryShell } from "../src/renderer/src/lib/libraryContext";

const listsOf = (titles: string[]) => ({
  media: titles.map((id) => ({ id, type: "movie", title: id })),
  playlists: [],
  playlistItems: {},
  settings: {},
});

type PartRequest = { profile: { id: string }; answer: PromiseWithResolvers<unknown> };
/** The library's bridge: the whole download and each read of the part end when the test says so. */
const bridge = () => {
  const whole = Promise.withResolvers<{ handle: string }>();
  const parts: PartRequest[] = [];
  const calls: { method: string; args: unknown[] }[] = [];
  const answers: Record<string, () => unknown> = {
    getSnapshot: () => ({ ...listsOf(["Whole"]), mediaDetails: [], ingestJobs: [], changedMediaIds: null }),
    getDatasetStatus: () => ({ core: true, metadata: true, playback: true }),
    getMediaDetails: () => ({ id: "Whole", type: "movie", title: "Whole", formats: [], audioTracks: [], cast: [] }),
  };
  Reflect.set(window, "sf", {
    libraryDb: {
      open: () => whole.promise,
      openLocal: () => Promise.reject(new Error("LIBRARY_LOCAL_MISSING")),
      homePart: ({ profile }: { profile: { id: string } }) => {
        const answer = Promise.withResolvers<unknown>();
        parts.push({ profile, answer });
        return answer.promise;
      },
      call: async ({ method, args }: { method: string; args: unknown[] }) => {
        calls.push({ method, args });
        return answers[method]?.() ?? null;
      },
      hasLocalCache: async () => false,
      clearLocalCache: async () => undefined,
      onDatasetStatus: () => () => undefined,
      onSnapshot: () => () => undefined,
    },
    setMediaKey: async () => undefined,
    forwardKeyToRuntime: async () => undefined,
  });
  return { whole, parts, callsOf: (method: string) => calls.filter((call) => call.method === method).map((call) => call.args) };
};

let root: Root | null = null;
let library: ReturnType<typeof useLibrary>;
let shell: ReturnType<typeof useLibraryShell>;
let actions: ReturnType<typeof useLibraryActions>;
const Probe = () => {
  library = useLibrary();
  shell = useLibraryShell();
  actions = useLibraryActions();
  return null;
};
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));
const render = async () => {
  root ??= createRoot(document.createElement("div"));
  await act(async () => root?.render(<LibraryProvider><Probe /></LibraryProvider>));
  await settle();
};
const settled = async (step: () => void) => {
  step();
  await settle();
};
const view = () => ({ titles: library.media.map((item) => item.title), loading: shell.loading, homePart: shell.homePartShown });

beforeEach(() => {
  store.profiles = { ...store.profiles, activeId: "main", profiles: [{ id: "main", isMain: true }, { id: "kid", isMain: false }] };
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
});

describe("the first download of a library on this computer", () => {
  it("shows Home from the part, and lets a waiting title open on the whole library", async () => {
    const { whole, parts } = bridge();
    await render();
    expect(view()).toEqual({ titles: [], loading: true, homePart: false });
    await settled(() => parts[0].answer.resolve({ ...listsOf(["From Part"]), version: 4 }));
    log("part", { ...view(), status: library.datasetStatus });
    expect(view()).toEqual({ titles: ["From Part"], loading: false, homePart: true });
    expect(library.datasetStatus).toEqual({ core: false, metadata: false, playback: false });

    // What the title dialog does, with the functions it held when the title was clicked.
    const clicked = actions;
    let opened: unknown = "waiting";
    const opening = clicked.awaitWholeLibrary().then(async (open) => {
      opened = open && (await clicked.fetchMediaDetails("Whole"));
    });
    await settle();
    expect(opened).toBe("waiting");
    await settled(() => whole.resolve({ handle: "h" }));
    await opening;
    log("whole", { ...view(), opened });
    expect(view()).toEqual({ titles: ["Whole"], loading: false, homePart: false });
    expect(opened).toMatchObject({ title: "Whole" });
  });

  it("saves a change made on the part once, on the whole library, when that one opens", async () => {
    const { whole, parts, callsOf } = bridge();
    await render();
    await settled(() => parts[0].answer.resolve({ ...listsOf(["From Part"]), version: 4 }));
    const heldFromPart = actions;
    const saving = [heldFromPart.addToPlaylist("favorites", "Whole"), heldFromPart.setSharedSetting("home.layout", "[]")];
    const outcome = Promise.allSettled(saving);
    await settle();
    log("change-waiting", { added: callsOf("addToPlaylist") });
    expect(callsOf("addToPlaylist")).toEqual([]);
    expect(view()).toMatchObject({ titles: ["From Part"], homePart: true });

    await settled(() => whole.resolve({ handle: "h" }));
    log("change-saved", { outcome: await outcome, added: callsOf("addToPlaylist"), set: callsOf("setSetting") });
    expect((await outcome).map((result) => result.status)).toEqual(["fulfilled", "fulfilled"]);
    expect(callsOf("addToPlaylist")).toEqual([["favorites", "Whole"]]);
    expect(callsOf("setSetting").filter(([key]) => key === "home.layout")).toEqual([["home.layout", "[]"]]);

    // A control still holding the action from before the library opened.
    await act(async () => heldFromPart.removeFromPlaylist("favorites", "Whole"));
    expect(callsOf("removeFromPlaylist")).toEqual([["favorites", "Whole"]]);
  });

  it("waits as before when there is no part, an empty one, or it fails", async () => {
    for (const answer of [null, listsOf([]), new Error("HOME_PART_OTHER_VERSION")]) {
      const { whole, parts } = bridge();
      await render();
      await settled(() => (answer instanceof Error ? parts[0].answer.reject(answer) : parts[0].answer.resolve(answer)));
      log("no-part", { answer: String(answer), ...view(), error: library.error });
      expect(view()).toEqual({ titles: [], loading: true, homePart: false });
      expect(library.error).toBeNull();
      await settled(() => whole.resolve({ handle: "h" }));
      expect(view().titles).toEqual(["Whole"]);
      await act(async () => root?.unmount());
      root = null;
    }
  });

  it("a part that arrives after the whole library never covers it", async () => {
    const { whole, parts } = bridge();
    await render();
    await settled(() => whole.resolve({ handle: "h" }));
    await settled(() => parts[0].answer.resolve(listsOf(["From Part"])));
    log("late", view());
    expect(view()).toEqual({ titles: ["Whole"], loading: false, homePart: false });
  });

  it("shows only the chosen profile's Home", async () => {
    const { parts } = bridge();
    await render();
    store.profiles = { ...store.profiles, activeId: "kid" };
    await render();
    await settled(() => parts[0].answer.resolve(listsOf(["Main Profile"])));
    log("other-profile", { asked: parts.map((part) => part.profile.id), ...view() });
    expect(view()).toMatchObject({ titles: [], homePart: false });
    expect(parts.map((part) => part.profile.id)).toEqual(["main", "kid"]);
    await settled(() => parts[1].answer.resolve(listsOf(["Kid Profile"])));
    expect(view()).toMatchObject({ titles: ["Kid Profile"], homePart: true });
  });

  it("takes the part away and answers the waiting title and change when the whole library cannot be opened", async () => {
    const { whole, parts, callsOf } = bridge();
    await render();
    await settled(() => parts[0].answer.resolve(listsOf(["From Part"])));
    const waiting = actions.awaitWholeLibrary();
    const change = expect(actions.addToPlaylist("favorites", "From Part")).rejects.toThrow("LIBRARY_NOT_READY");
    await settled(() => whole.reject(new Error("DECRYPT_FAILED")));
    log("failed", { ...view(), error: library.error });
    expect(await waiting).toBe(false);
    await change;
    expect(callsOf("addToPlaylist")).toEqual([]);
    expect(view()).toMatchObject({ titles: [], homePart: false });
    expect(library.error).not.toBeNull();
  });
});

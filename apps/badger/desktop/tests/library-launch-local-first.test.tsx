// @vitest-environment jsdom
/**
 * @test-id DESKTOP-LIBRARY-LAUNCH-001
 * @level integration (jsdom, the real LibraryProvider over a fake library bridge)
 * @req LIB-LOAD-01[badger-desktop] PRIV-KEY-01[badger-desktop] OFFL-NET-01[badger-desktop]
 *
 * The launch shows this computer's library while the server is still silent, then lets the server's answer decide: a
 * key that is no longer the account's takes the titles away, everything else opens the library for changes. A title is
 * read when it is asked for, and again only when a change names it (LIB-LOAD-02).
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const log = (label: string, data?: unknown) => console.info(`[library-launch:${label}] ${JSON.stringify(data ?? null)}`);

type Meta = { exists: boolean; keyProbe: string | null; bootstrapRequired?: boolean };
const server = vi.hoisted(() => ({
  answer: Promise.withResolvers<unknown>(),
  /** What a read with no time limit gets, once the launch read gave up. */
  later: Promise.withResolvers<unknown>(),
  session: Promise.withResolvers<boolean>(),
  versionIssue: null as string | null,
  keyCleared: 0,
}));

vi.mock("@/api", async () => ({
  ApiError: (await import("@space/shared/api")).ApiError,
  getLibraryMetaForLaunch: () => server.answer.promise,
  getLibraryMeta: () => server.later.promise,
  getMe: () => Promise.resolve({}),
  getMetadataDetails: () => Promise.resolve(null),
  deleteStorageObjects: () => Promise.resolve(),
}));
vi.mock("@/auth", () => {
  const auth = {
    token: "token",
    user: { id: "user-1" },
    logout: () => Promise.resolve(),
    get systemIssue() {
      return server.versionIssue;
    },
    sessionStands: () => server.session.promise,
  };
  return { useAuth: () => auth };
});
vi.mock("@/lib/onboarding", () => ({
  isLibraryKeyAcknowledged: () => Promise.resolve(true),
  getStoredLibraryKey: () => Promise.resolve("a2V5"),
  clearLibraryKey: () => {
    server.keyCleared += 1;
    return Promise.resolve();
  },
}));
vi.mock("@/lib/crypto", () => ({
  decryptBase64ToBytes: (_key: string, probe: string) =>
    probe === "probe-of-this-key" ? Promise.resolve(new Uint8Array([1])) : Promise.reject(new Error("wrong key")),
}));
vi.mock("@/lib/profileStore", () => {
  const profiles = { userId: "user-1", status: "loading", activeId: null, profiles: [] };
  return { useProfiles: () => profiles, attachProfileLibrary: () => undefined };
});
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

import { ApiError } from "@space/shared/api";
import { LibraryProvider, OFFLINE_MODE_FALLBACK_MESSAGE, useLibrary, useLibraryShell } from "../src/renderer/src/lib/libraryContext";

type Held = { titles: string[]; published: boolean };
/** This computer's library and its bridge: `local` null = none here yet. Every call is kept in order. */
const bridgeOver = (local: Held | null, remoteTitles: string[] = local?.titles ?? []) => {
  const calls: string[] = [];
  const names = new Map<string, string>();
  let titles = local?.titles ?? [];
  let push: ((payload: unknown) => void) | null = null;
  const lists = () => ({
    media: titles.map((id) => ({ id, type: "movie", title: names.get(id) ?? id })),
    playlists: [],
    playlistItems: {},
    mediaDetails: [],
    ingestJobs: [],
    settings: {},
  });
  const answers: Record<string, (args: unknown[]) => unknown> = {
    getSnapshot: () => ({ ...lists(), changedMediaIds: null }),
    wasPublished: () => local?.published ?? false,
    getDatasetStatus: () => ({ core: true, metadata: true, playback: true }),
    getMediaDetails: ([id]) => ({ id, type: "movie", title: names.get(String(id)) ?? id, formats: [], audioTracks: [], cast: [] }),
  };
  const bridge = {
    openLocal: async ({ existingOnly }: { existingOnly?: boolean }) => {
      calls.push(existingOnly ? "openLocal existing" : "openLocal");
      if (existingOnly && !local) throw new Error("LIBRARY_LOCAL_MISSING");
      return { handle: "h" };
    },
    open: async () => {
      calls.push("open");
      titles = remoteTitles;
      return { handle: "h" };
    },
    call: async ({ method, args }: { method: string; args: unknown[] }) => {
      calls.push(method === "getMediaDetails" ? `details ${args[0]} ${JSON.stringify(args[1])}` : method);
      return answers[method]?.(args) ?? null;
    },
    hasLocalCache: async () => local !== null,
    clearLocalCache: async () => {
      calls.push("clearLocalCache");
    },
    onDatasetStatus: () => () => undefined,
    onSnapshot: (listener: (payload: unknown) => void) => {
      push = listener;
      return () => undefined;
    },
  };
  Reflect.set(window, "sf", { libraryDb: bridge, setMediaKey: async () => undefined, forwardKeyToRuntime: async () => undefined });
  return {
    calls,
    details: () => calls.filter((call) => call.startsWith("details")),
    rename: (id: string, name: string, changedMediaIds: string[]) => {
      names.set(id, name);
      push?.({ snapshot: lists(), version: 2, changedMediaIds });
    },
  };
};

let root: Root | null = null;
let library: ReturnType<typeof useLibrary>;
let shell: ReturnType<typeof useLibraryShell>;
const Probe = () => {
  library = useLibrary();
  shell = useLibraryShell();
  return null;
};
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));
const launch = async () => {
  root = createRoot(document.createElement("div"));
  await act(async () => root?.render(<LibraryProvider><Probe /></LibraryProvider>));
  await settle();
};
const serverAnswers = async (meta: Meta | Error, sessionStands = true) => {
  server.session.resolve(sessionStands);
  if (meta instanceof Error) server.answer.reject(meta);
  else server.answer.resolve(meta);
  await settle();
};
const shown = () => library.media.map((item) => item.title);
/** The launch read gave up on a server that accepted the connection and said nothing. */
const SILENT = new ApiError(0, { error: "timeout" });
const OWN: Meta = { exists: true, keyProbe: "probe-of-this-key" };

beforeEach(() => {
  server.answer = Promise.withResolvers();
  server.later = Promise.withResolvers();
  server.session = Promise.withResolvers();
  server.versionIssue = null;
  server.keyCleared = 0;
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
});

describe("launch with a library on this computer", () => {
  it("shows its titles and opens one while the server is silent, and keeps changes and Play waiting", async () => {
    const { calls, details } = bridgeOver({ titles: ["Metropolis"], published: true });
    await launch();
    log("silent-server", { calls, shown: shown(), status: library.datasetStatus });
    expect(shown()).toEqual(["Metropolis"]);
    expect(calls).not.toContain("open");
    expect(library.datasetStatus).toEqual({ core: true, metadata: true, playback: false });
    // The app's pages open on them; the passes that change the library still wait for the load.
    expect([shell.loading, library.loading]).toEqual([false, true]);

    await act(async () => void (await library.fetchMediaDetails("Metropolis")));
    expect(details()).toEqual(['details Metropolis {"chunks":false}']);
    expect(library.getMediaDetails("Metropolis")?.title).toBe("Metropolis");
    const change = library.setProgress("Metropolis", 10);
    await settle();
    expect(calls).not.toContain("setProgress");

    await serverAnswers(OWN);
    await act(async () => void (await change));
    log("change-saved", { calls });
    expect(calls.filter((call) => call === "open" || call === "setProgress")).toEqual(["open", "setProgress"]);
    expect(library.datasetStatus.playback).toBe(true);
    expect(server.keyCleared).toBe(0);
  });

  it("opens offline once the server stayed silent too long, then goes online by itself when it answers", async () => {
    const { calls } = bridgeOver({ titles: ["Metropolis"], published: true }, ["Metropolis", "Added Elsewhere"]);
    await launch();
    const change = library.setProgress("Metropolis", 10);
    await serverAnswers(SILENT);
    await act(async () => void (await change));
    log("gave-up", { calls, shown: shown(), error: library.error });
    expect([shown(), library.loading, library.datasetStatus.playback]).toEqual([["Metropolis"], false, true]);
    expect(library.error).toBe(OFFLINE_MODE_FALLBACK_MESSAGE);
    expect(calls).toContain("setProgress");
    expect(calls).not.toContain("open");
    expect(server.keyCleared).toBe(0);

    server.answer = Promise.withResolvers();
    server.answer.resolve(OWN);
    server.later.resolve(OWN);
    await settle();
    await settle();
    log("late-answer", { calls, shown: shown(), error: library.error });
    expect([shown(), library.error]).toEqual([["Metropolis", "Added Elsewhere"], null]);
  });

  it("opens the library for changes only once the account and version checks answered", async () => {
    const { calls } = bridgeOver({ titles: ["Metropolis"], published: true });
    await launch();
    server.answer.resolve(OWN);
    await settle();
    expect([shown(), calls.includes("open")]).toEqual([["Metropolis"], false]);
    server.session.resolve(true);
    await settle();
    expect(calls).toContain("open");
  });

  it("refuses a waiting change when the server then refuses this app version", async () => {
    const { calls } = bridgeOver({ titles: ["Metropolis"], published: true });
    await launch();
    const change = expect(library.setProgress("Metropolis", 10)).rejects.toThrow("LIBRARY_WRITE_BLOCKED:update_required");
    server.versionIssue = "update_required";
    await serverAnswers(OWN);
    await change;
    expect(shown()).toEqual(["Metropolis"]);
    expect(calls).toContain("open");
    expect(calls).not.toContain("setProgress");
  });

  it("opens nothing and takes the titles away when the server refuses the session, keeping the key", async () => {
    const { calls } = bridgeOver({ titles: ["Metropolis"], published: true });
    await launch();
    const change = expect(library.setProgress("Metropolis", 10)).rejects.toThrow("LIBRARY_NOT_READY");
    await serverAnswers(OWN, false);
    await change;
    expect(calls).not.toContain("setProgress");
    log("refused-session", { calls, shown: shown(), status: library.datasetStatus });
    expect([shown(), library.datasetStatus.core, server.keyCleared]).toEqual([[], false, 0]);
    expect(calls).not.toContain("open");
    expect(calls).not.toContain("clearLocalCache");
  });

  it("takes the titles away when the account's key is another one", async () => {
    const { calls } = bridgeOver({ titles: ["Metropolis"], published: true });
    await launch();
    expect(shown()).toEqual(["Metropolis"]);
    const change = expect(library.setProgress("Metropolis", 10)).rejects.toThrow("LIBRARY_NOT_READY");
    await serverAnswers({ exists: true, keyProbe: "probe-of-another-key" });
    await change;
    expect(calls).not.toContain("setProgress");
    log("stale-key", { calls, shown: shown(), error: library.error });
    expect(shown()).toEqual([]);
    expect(calls).toContain("clearLocalCache");
    expect(calls).not.toContain("open");
    expect(server.keyCleared).toBe(1);
    await expect(library.fetchMediaDetails("Metropolis")).rejects.toThrow("LIBRARY_NOT_READY");
  });

  it("takes them away when the library was erased elsewhere, but not when it never reached the server", async () => {
    const erased = bridgeOver({ titles: ["Metropolis"], published: true });
    await launch();
    await serverAnswers({ exists: false, keyProbe: null });
    expect([shown(), server.keyCleared]).toEqual([[], 1]);
    expect(erased.calls).not.toContain("open");
    await act(async () => root?.unmount());

    server.answer = Promise.withResolvers();
    server.session = Promise.withResolvers();
    server.keyCleared = 0;
    const firstUpload = bridgeOver({ titles: ["Metropolis"], published: false });
    await launch();
    await serverAnswers({ exists: false, keyProbe: null });
    log("never-uploaded", { calls: firstUpload.calls, shown: shown() });
    expect([shown(), server.keyCleared]).toEqual([["Metropolis"], 0]);
    expect(firstUpload.calls).toContain("open");
  });

  it("keeps waiting for a slow server when this computer has no titles, instead of opening an empty library", async () => {
    const { calls } = bridgeOver(null, ["Added Elsewhere"]);
    await launch();
    await serverAnswers(SILENT);
    expect([library.loading, shell.loading, library.error]).toEqual([true, true, null]);
    expect(calls).not.toContain("openLocal");
    server.later.resolve(OWN);
    await settle();
    expect([library.loading, shown()]).toEqual([false, ["Added Elsewhere"]]);
  });

  it("does not show an empty library as empty before the server answered", async () => {
    bridgeOver({ titles: [], published: true }, ["Added Elsewhere"]);
    await launch();
    expect([library.loading, shell.loading, library.datasetStatus.core]).toEqual([true, true, false]);
    await serverAnswers(OWN);
    expect([library.loading, shown()]).toEqual([false, ["Added Elsewhere"]]);
  });
});

describe("a title asked for while the library opens", () => {
  it("waits for the library when this computer has none yet", async () => {
    const { calls, details } = bridgeOver(null, ["Metropolis"]);
    await launch();
    const read = library.fetchMediaDetails("Metropolis");
    await settle();
    expect(details()).toEqual([]);
    await serverAnswers(OWN);
    log("waited", { calls });
    expect((await read)?.title).toBe("Metropolis");
  });
});

describe("a change to the library", () => {
  it("reads again the open titles it names and no other", async () => {
    const { calls, details, rename } = bridgeOver({ titles: ["a", "b", "c"], published: true });
    await launch();
    await serverAnswers(OWN);
    await act(async () => {
      await library.fetchMediaDetails("a");
      await library.fetchMediaDetails("b");
    });
    const before = library.getMediaDetails("b");
    calls.length = 0;

    await act(async () => rename("a", "A renamed", ["a", "c"]));
    await settle();
    log("change", { calls, a: library.getMediaDetails("a") });
    expect(details()).toEqual(['details a {"chunks":false}']);
    expect(library.getMediaDetails("a")?.title).toBe("A renamed");
    expect(library.getMediaDetails("b")).toBe(before);
    expect(calls).not.toContain("getSnapshot");
  });
});

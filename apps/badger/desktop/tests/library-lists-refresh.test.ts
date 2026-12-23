/**
 * @test-id LIBRARY-LISTS-REFRESH-001
 * @req LIB-STORE-05
 * @req LIB-LOAD-02[badger-desktop]
 *
 * The runtime's `badger.library.updated` frame says that the library moved (`version`, `previousVersion`) and which
 * titles changed (`changedMediaIds`). The desktop proxy then fetches the library's lists, never a title's details
 * (`badger.db.snapshot` with `mediaIds: []`), and tells the renderer which titles to read again if it holds them:
 * exactly the changed ones, or `null` (any) after a missed frame or a write the runtime could not attribute.
 * Stamping is the subtle part: the cache carries the version of the content it holds, never a frame's.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const webContentsSendMock = vi.hoisted(() => vi.fn());
const windowMock = vi.hoisted(() => ({
  webContents: {
    send: webContentsSendMock,
    once: vi.fn(),
    isDestroyed: () => false,
  },
  isDestroyed: () => false,
  once: vi.fn(),
}));

vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn() },
}));

vi.mock("../src/main/libraryDbAccessor", () => ({
  setLibraryDbAccessorToken: () => undefined,
}));

vi.mock("../src/main/logger", () => ({
  scopeLogger: () => ({
    info: () => undefined,
    warn: (...args: unknown[]) => console.warn("[proxy:warn]", JSON.stringify(args[0])),
    error: (...args: unknown[]) => console.error("[proxy:error]", JSON.stringify(args[0])),
    debug: () => undefined,
  }),
}));

// The library event stream is driven by the fake runtime below.
const streamState = vi.hoisted(() => ({
  subscriber: null as ((frame: unknown) => void) | null,
}));

vi.mock("@space/runtime-client/events", () => ({
  createRuntimeEventStream: () => ({
    start: async () => undefined,
    stop: () => {
      streamState.subscriber = null;
    },
    subscribe: (listener: (frame: unknown) => void) => {
      streamState.subscriber = listener;
      return () => {
        streamState.subscriber = null;
      };
    },
  }),
}));

process.env.SF_RUNTIME_BASE_URL = "http://mock-runtime:3020";

import { registerLibraryDbRuntimeProxy, resetLibraryDbRuntimeProxyForTests } from "../src/main/libraryDbRuntimeProxy";
import { readLibraryFrame } from "../src/main/libraryFrame";
import type { LibrarySnapshot } from "../src/shared/libraryTypes";

const LOG = "[lists-refresh]";

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

describe("readLibraryFrame (#671 R3)", () => {
  it("reads a delta frame payload", () => {
    const frame = readLibraryFrame({
      version: 9,
      previousVersion: 8,
      reason: "setProgress",
      changedMediaIds: ["a", "b"],
    });
    expect(frame).toEqual({
      version: 9,
      previousVersion: 8,
      reason: "setProgress",
      changedMediaIds: ["a", "b"],
      snapshot: null,
    });
  });

  it("keeps `changedMediaIds: null` as null (unknown) and degrades junk to no delta information", () => {
    expect(readLibraryFrame({ version: 3, changedMediaIds: null }).changedMediaIds).toBeNull();
    expect(readLibraryFrame({ version: 3, changedMediaIds: ["a", 7] }).changedMediaIds).toBeNull();
    expect(readLibraryFrame("garbage")).toEqual({
      version: undefined,
      previousVersion: undefined,
      reason: "",
      changedMediaIds: null,
      snapshot: null,
    });
  });

  it("returns the embedded snapshot of an `opened` frame", () => {
    const embedded = { media: [], playlists: [] };
    expect(readLibraryFrame({ version: 1, reason: "opened", snapshot: embedded }).snapshot).toBe(embedded);
  });
});

// ---------------------------------------------------------------------------
// Proxy against a fake runtime that speaks the frame protocol
// ---------------------------------------------------------------------------

type Counters = { fullFetches: number; listFetches: number };
type Push = { snapshot: LibrarySnapshot; version?: number; changedMediaIds: string[] | null };

const createFakeRuntime = (mediaCount: number, deferWriteFrame: boolean) => {
  const counters: Counters = { fullFetches: 0, listFetches: 0 };
  // `rev` stands for what a list row shows of a title: a write moves it.
  const rows = Array.from({ length: mediaCount }, (_, i) => ({ id: `media-${i}`, rev: 0 }));
  let version = 100;
  let sequence = 0;
  let fetchGate: PromiseWithResolvers<void> | null = null;
  let releaseWriteFrame = () => {};

  const publishFrame = (frame: { version: number; previousVersion: number; changedMediaIds: string[] | null; reason?: string }) => {
    sequence += 1;
    // The real WS client hands the proxy parsed JSON.
    streamState.subscriber?.(
      JSON.parse(
        JSON.stringify({
          eventId: `evt-${sequence}`,
          sequence,
          app: "badger",
          channel: "badger.library",
          event: "badger.library.updated",
          ts: "t",
          payload: { reason: "setProgress", mediaCount: rows.length, playlistCount: 0, ...frame },
        }),
      ),
    );
  };

  /** Move the library: bump the version, touch the titles, publish the frame unless told not to. */
  const commit = (ids: string[], options: { frameIds?: null; publish?: false } = {}): number => {
    const previousVersion = version;
    version += 1;
    for (const row of rows) if (ids.includes(row.id)) row.rev += 1;
    if (options.publish !== false) publishFrame({ version, previousVersion, changedMediaIds: options.frameIds === null ? null : ids });
    return version;
  };

  const json = (body: unknown) =>
    new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  const ok = (result: unknown) => json({ requestId: "r", ok: true, result, error: null });

  const fetchMock = async (url: string | URL | Request, init?: RequestInit) => {
    const urlStr = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;
    if (urlStr.includes("/runtime/session/login")) {
      return json({
        ok: true,
        token: "rt-1",
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        capabilities: { apps: ["badger"] },
      });
    }
    if (!urlStr.includes("/modules/badger/commands")) return new Response("not found", { status: 404 });
    const body = init?.body ? (JSON.parse(String(init.body)) as { command?: string; payload?: Record<string, unknown> }) : {};
    if (body.command === "badger.db.status") {
      return ok({ open: true, version, datasetStatus: { core: true, metadata: true, playback: true } });
    }
    if (body.command === "badger.db.snapshot") {
      const mediaIds = body.payload?.mediaIds;
      if (Array.isArray(mediaIds) && mediaIds.length === 0) counters.listFetches += 1;
      else counters.fullFetches += 1;
      // The runtime reads the library when asked, then takes its time to answer.
      const answer = structuredClone({ media: rows, playlists: [], mediaDetails: [], settings: {}, version, partial: true });
      await fetchGate?.promise;
      return ok(answer);
    }
    if (body.command === "badger.db.call" && body.payload?.method === "setProgress") {
      // With `deferWriteFrame` the test publishes the frame itself, after the response.
      const previousVersion = version;
      commit(["media-0"], { publish: false });
      const frame = { version, previousVersion, changedMediaIds: ["media-0"] };
      if (deferWriteFrame) releaseWriteFrame = () => publishFrame(frame);
      else publishFrame(frame);
      return ok(null);
    }
    return ok({});
  };

  return {
    counters,
    fetchMock,
    commit,
    publishFrame,
    getVersion: () => version,
    /** Park every snapshot response until the returned function is called (a slow runtime). */
    holdFetches: () => {
      const gate = Promise.withResolvers<void>();
      fetchGate = gate;
      return () => {
        fetchGate = null;
        gate.resolve();
      };
    },
    releaseWriteFrame: () => releaseWriteFrame(),
  };
};

type IpcHandler = (event: unknown, payload: unknown) => Promise<unknown>;

describe("library proxy refreshes its lists on a frame (LIB-LOAD-02) @bugfix @regression-proof", () => {
  let handlers: Map<string, IpcHandler>;
  let runtime: ReturnType<typeof createFakeRuntime>;

  const call = async (channel: string, payload?: unknown) => {
    const handler = handlers.get(channel);
    if (!handler) throw new Error(`no handler for ${channel}`);
    return handler({}, payload);
  };

  const pushes = () => webContentsSendMock.mock.calls.filter(([channel]) => channel === "sf-library-db-snapshot").map(([, payload]) => payload as Push);
  /** Every title the pushes since `setup` asked the renderer to read again; `null` = one of them said "any". */
  const pushedIds = () => {
    const ids = pushes().map((push) => push.changedMediaIds);
    return ids.includes(null) ? null : [...new Set(ids.flat())];
  };
  const revOf = (snapshot: LibrarySnapshot, id: string) => (snapshot.media as unknown as Array<{ id: string; rev: number }>).find((row) => row.id === id)?.rev;
  const pushed = async (version: number) => {
    await vi.waitFor(() => expect(pushes().at(-1)?.version).toBe(version));
    const last = pushes().at(-1)!;
    console.info(`${LOG} counters=${JSON.stringify(runtime.counters)} pushes=${JSON.stringify(pushes().map((push) => [push.version, push.changedMediaIds]))}`);
    return last.snapshot;
  };

  const setup = async (mediaCount = 5, deferWriteFrame = false) => {
    await resetLibraryDbRuntimeProxyForTests().catch(() => {});
    webContentsSendMock.mockReset();
    streamState.subscriber = null;
    runtime = createFakeRuntime(mediaCount, deferWriteFrame);
    vi.stubGlobal("fetch", runtime.fetchMock);
    handlers = new Map<string, IpcHandler>();
    registerLibraryDbRuntimeProxy(
      { handle: (channel: string, handler: IpcHandler) => handlers.set(channel, handler) } as never,
      () => windowMock as never,
    );
    await call("sf-library-db-open", { token: "backend-token", keyBase64: "key" });
    expect(streamState.subscriber).toBeTruthy();
    await pushed(100);
    // An open replaces the library: whatever the renderer holds must be read again.
    expect(pushedIds()).toBeNull();
    // Measure only what a test does.
    webContentsSendMock.mockClear();
    runtime.counters.listFetches = 0;
  };

  afterEach(() => {
    // Whatever happened, the open included: the whole library was never asked for.
    expect(runtime.counters.fullFetches).toBe(0);
  });

  it("a write costs one fetch of the lists and names its title only", async () => {
    await setup();
    const snapshot = await pushed(runtime.commit(["media-2"]));
    expect(runtime.counters.listFetches).toBe(1);
    expect(revOf(snapshot, "media-2")).toBe(1);
    expect(snapshot.mediaDetails).toEqual([]);
    expect(pushedIds()).toEqual(["media-2"]);
  });

  it("a write that touches no title (a playlist, a setting) refreshes the lists and names none", async () => {
    await setup();
    await pushed(runtime.commit([]));
    expect(runtime.counters.listFetches).toBe(1);
    expect(pushedIds()).toEqual([]);
  });

  it("a missed frame makes any title suspect", async () => {
    await setup();
    runtime.commit(["media-1"], { publish: false }); // frame lost
    const snapshot = await pushed(runtime.commit(["media-3"])); // follows a version never announced
    expect(pushedIds()).toBeNull();
    expect(revOf(snapshot, "media-1")).toBe(1);
    expect(revOf(snapshot, "media-3")).toBe(1);
  });

  it("a write the runtime could not attribute makes any title suspect, and only for that push", async () => {
    await setup();
    await pushed(runtime.commit(["media-1", "media-4"], { frameIds: null }));
    expect(pushedIds()).toBeNull();
    webContentsSendMock.mockClear();
    await pushed(runtime.commit(["media-1"]));
    expect(pushedIds()).toEqual(["media-1"]);
  });

  it("a write that lands between a frame and its fetch still has its title named", async () => {
    await setup();
    const v1 = runtime.commit(["media-1"]);
    // Before the proxy's fetch runs, the runtime moves again; that frame is not delivered yet.
    const v2 = runtime.commit(["media-2"], { publish: false });
    // The fetch brings both changes, stamped with the content's version.
    const snapshot = await pushed(v2);
    expect(revOf(snapshot, "media-2")).toBe(1);
    expect(pushedIds()).toEqual(["media-1"]);
    runtime.publishFrame({ version: v2, previousVersion: v1, changedMediaIds: ["media-2"] });
    await vi.waitFor(() => expect(pushedIds()).toEqual(["media-1", "media-2"]));
    expect(runtime.counters.listFetches).toBe(1);
  });

  it("a burst of chained frames costs at most two fetches and names every title", async () => {
    await setup(20);
    let last = 0;
    for (let i = 0; i < 10; i += 1) last = runtime.commit([`media-${i}`]);
    const snapshot = await pushed(last);
    expect(runtime.counters.listFetches).toBeLessThanOrEqual(2);
    for (let i = 0; i < 10; i += 1) expect(revOf(snapshot, `media-${i}`)).toBe(1);
    expect(pushedIds()).toEqual(Array.from({ length: 10 }, (_, i) => `media-${i}`));
  });

  it("a write resolves only once its lists are in the cache", async () => {
    await setup(5, true);
    const write = call("sf-library-db-call", { method: "setProgress", args: ["media-0", 42, null, null] });
    // The runtime answers the command, then announces it: the frame trails the response.
    await vi.waitFor(() => expect(runtime.getVersion()).toBe(101));
    runtime.releaseWriteFrame();
    await write;
    const snapshot = (await call("sf-library-db-call", { method: "getSnapshot" })) as LibrarySnapshot;
    expect(revOf(snapshot, "media-0")).toBe(1);
    expect(runtime.counters.listFetches).toBe(1);
  });

  it("never labels the old cache with a frame's version while that frame's fetch is still in flight", async () => {
    await setup();
    const base = runtime.getVersion();
    const release = runtime.holdFetches();
    const v = runtime.commit(["media-2"]);
    await vi.waitFor(() => expect(runtime.counters.listFetches).toBe(1));

    // A forced push (a commit-reason replay of the same frame) lands in the window between frame and answer.
    runtime.publishFrame({ version: v, previousVersion: base, changedMediaIds: ["media-2"], reason: "commit:replay" });
    for (const push of pushes()) expect(push.version === v && revOf(push.snapshot, "media-2") === 0).toBe(false);

    release();
    const snapshot = await pushed(v);
    expect(revOf(snapshot, "media-2")).toBe(1);
    expect(pushedIds()).toEqual(["media-2"]);
  });
});

/**
 * @test-id PROXY-REOPEN-QUIET-001
 * @level unit
 * @issue Bugsink BADGER-DESKTOP-35, BADGER-DESKTOP-11
 * @why A re-open of the open library (the renderer re-attaches it, e.g. when the network comes back) makes the
 *      runtime close its library before opening it again. A library frame answered in that gap failed its delta
 *      fetch and the fallback full fetch with "Library DB is not open"; both lines were warnings and became error
 *      reports. The open fetches the new library's snapshot itself, so those failures log at info and the doomed
 *      fallback fetch is not sent; the same failure with no open in flight still warns and falls back.
 * @covers apps/badger/desktop/src/main/libraryDbRuntimeProxy.ts
 *         (`sendOpenCommand`, `lostToLibraryReopen`, `runDeltaFetch`, `runSnapshotFetch`)
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock("../src/main/libraryDbAccessor", () => ({ setLibraryDbAccessorToken: vi.fn() }));
const proxyLog = vi.hoisted(() => {
  const events: Array<{ event: string; fields: Record<string, unknown>; level: string }> = [];
  const record = (args: unknown[], level = "info") => {
    const fields = (args[0] ?? {}) as Record<string, unknown>;
    if (typeof fields.event === "string") events.push({ event: fields.event, fields, level });
  };
  return { events, record };
});
vi.mock("../src/main/logger", () => ({
  scopeLogger: () => ({
    info: (...args: unknown[]) => proxyLog.record(args),
    warn: (...args: unknown[]) => proxyLog.record(args, "warn"),
    error: (...args: unknown[]) => proxyLog.record(args, "error"),
    debug: vi.fn(),
  }),
}));
const streamState = vi.hoisted(() => ({ subscriber: null as ((frame: unknown) => void) | null }));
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

type IpcHandler = (event: unknown, payload: unknown) => Promise<unknown>;

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const ok = (result: unknown) => json({ requestId: "r", ok: true, result, error: null });
const notOpen = () =>
  json({
    requestId: "r",
    ok: false,
    result: null,
    error: { code: "internal_error", message: "Library DB is not open", retryable: false, details: {} },
  });

/**
 * A runtime like `BadgerLibraryDbService`: `open` closes the library first, so snapshot reads answer
 * "Library DB is not open" until the open lands. `holdOpens()` parks the next opens until released.
 */
const createRuntime = () => {
  let libraryOpen = false;
  let openGate: PromiseWithResolvers<void> | null = null;
  const version = 100;
  const snapshot = { media: [{ id: "media-0" }], playlists: [], mediaDetails: [{ id: "media-0" }], settings: {} };
  const commands: string[] = [];
  const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const urlStr = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;
    if (urlStr.includes("/runtime/session/login")) {
      return json({ ok: true, token: "rt", expiresAt: new Date(Date.now() + 60_000).toISOString(), capabilities: { apps: ["badger"] } });
    }
    if (!urlStr.includes("/modules/badger/commands")) return new Response("not found", { status: 404 });
    const body = init?.body ? (JSON.parse(String(init.body)) as { command?: string; payload?: Record<string, unknown> }) : {};
    const command = body.command ?? "";
    commands.push(command + (body.payload?.mediaIds ? ":delta" : ""));
    if (command === "badger.db.open") {
      libraryOpen = false;
      await openGate?.promise;
      libraryOpen = true;
      return ok({ version, mediaCount: 1 });
    }
    if (command === "badger.db.status") {
      return ok({ open: libraryOpen, version, publishedVersion: version, datasetStatus: { core: true, metadata: true, playback: true } });
    }
    if (command === "badger.db.snapshot") {
      if (!libraryOpen) return notOpen();
      return ok({ ...snapshot, version, ...(body.payload?.mediaIds ? { partial: true } : {}) });
    }
    return ok({});
  });
  return {
    fetchMock,
    commands,
    holdOpens: () => {
      openGate = Promise.withResolvers<void>();
      const gate = openGate;
      return () => {
        openGate = null;
        gate.resolve();
      };
    },
    closeLibrary: () => {
      libraryOpen = false;
    },
  };
};

/** A delta frame the proxy can merge: it continues version 100 and names one media. */
const publishDeltaFrame = () =>
  streamState.subscriber?.({
    eventId: "evt-1",
    sequence: 1,
    app: "badger",
    channel: "badger.library",
    event: "badger.library.updated",
    ts: "t",
    payload: { version: 101, previousVersion: 100, reason: "setProgress", changedMediaIds: ["media-0"] },
  });

const levelsOf = (event: string) => proxyLog.events.filter((e) => e.event === event).map((e) => e.level);

describe("library DB runtime proxy: snapshot fetches that race a library re-open", () => {
  let handlers: Map<string, IpcHandler>;
  const open = () => handlers.get("sf-library-db-open")!({}, { token: "backend-A", keyBase64: "key-A", userId: "user-A" });

  beforeEach(async () => {
    proxyLog.events.length = 0;
    await resetLibraryDbRuntimeProxyForTests().catch(() => {});
    handlers = new Map();
    registerLibraryDbRuntimeProxy({
      handle: (channel: string, handler: IpcHandler) => handlers.set(channel, handler),
    } as unknown as Parameters<typeof registerLibraryDbRuntimeProxy>[0]);
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await resetLibraryDbRuntimeProxyForTests().catch(() => {});
  });

  it("a delta fetch answered while the library re-opens logs at info and leaves the snapshot to the open", async () => {
    const runtime = createRuntime();
    vi.stubGlobal("fetch", runtime.fetchMock);
    await open();
    expect(streamState.subscriber).not.toBeNull();

    const releaseOpen = runtime.holdOpens();
    const reopening = open();
    await vi.waitFor(() => expect(runtime.commands.filter((c) => c === "badger.db.open")).toHaveLength(2));
    publishDeltaFrame();
    await vi.waitFor(() => expect(levelsOf("snapshot_delta_failed")).toHaveLength(1));
    releaseOpen();
    await reopening;

    console.info("[reopen-race] commands", JSON.stringify(runtime.commands));
    expect(levelsOf("snapshot_delta_failed")).toEqual(["info"]);
    expect(proxyLog.events.find((e) => e.event === "snapshot_delta_failed")?.fields.libraryReopening).toBe(true);
    // No doomed fallback fetch: the re-open's own full fetch is the only one after the failed delta.
    expect(levelsOf("snapshot_fetch_failed")).toEqual([]);
    const afterDelta = runtime.commands.slice(runtime.commands.indexOf("badger.db.snapshot:delta") + 1);
    expect(afterDelta.filter((c) => c === "badger.db.snapshot")).toHaveLength(1);
    expect(proxyLog.events.filter((e) => e.level !== "info")).toEqual([]);
  });

  it("the same delta failure with no open in flight still warns and falls back to a full fetch", async () => {
    const runtime = createRuntime();
    vi.stubGlobal("fetch", runtime.fetchMock);
    await open();

    runtime.closeLibrary();
    publishDeltaFrame();
    await vi.waitFor(() => expect(levelsOf("snapshot_fetch_failed")).toHaveLength(1));

    expect(levelsOf("snapshot_delta_failed")).toEqual(["warn"]);
    expect(levelsOf("snapshot_fetch_failed")).toEqual(["warn"]);
  });
});

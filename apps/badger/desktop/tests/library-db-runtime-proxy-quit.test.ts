/**
 * @test-id PROXY-QUIT-QUIET-001
 * @level unit
 * @issue Bugsink BADGER-DESKTOP-10, BADGER-DESKTOP-11
 * @why Quitting Badger desktop stops the runtime on purpose. A library open still
 *      in flight then fails its status and snapshot fetches; those lines were
 *      warnings and became error reports. Once main notes the quit they log at
 *      info; the same failures without a quit still warn.
 * @covers apps/badger/desktop/src/main/libraryDbRuntimeProxy.ts
 *         (`noteAppQuitting`, `logCallFailure`, `sf-library-db-open`, `runSnapshotFetch`)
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

process.env.SF_RUNTIME_BASE_URL = "http://mock-runtime:3020";

import {
  noteAppQuitting,
  registerLibraryDbRuntimeProxy,
  resetLibraryDbRuntimeProxyForTests,
} from "../src/main/libraryDbRuntimeProxy";

type IpcHandler = (event: unknown, payload: unknown) => Promise<unknown>;

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

/**
 * A runtime that opens the library, then dies like one stopped by the guardian
 * (connection refused) for every later status and snapshot call. `onOpen` runs
 * when the open lands, where main's before-quit would run in the field.
 */
const createStoppingRuntime = (onOpen: () => void) =>
  vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const urlStr = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;
    const body = init?.body ? (JSON.parse(String(init.body)) as { command?: string }) : {};
    if (urlStr.includes("/runtime/session/login")) {
      return json({ ok: true, token: "rt", expiresAt: new Date(Date.now() + 60_000).toISOString(), capabilities: { apps: ["badger"] } });
    }
    if (!urlStr.includes("/modules/badger/commands")) return new Response("not found", { status: 404 });
    if (body.command === "badger.db.open") {
      onOpen();
      return json({ requestId: "r", ok: true, result: {}, error: null });
    }
    if (body.command === "badger.db.status" || body.command === "badger.db.snapshot") {
      throw new TypeError("fetch failed");
    }
    return json({ requestId: "r", ok: true, result: {}, error: null });
  });

const levelsOf = (event: string) => proxyLog.events.filter((e) => e.event === event).map((e) => e.level);

describe("library DB runtime proxy: call failures while the app quits", () => {
  let handlers: Map<string, IpcHandler>;

  const register = () => {
    handlers = new Map();
    registerLibraryDbRuntimeProxy({
      handle: (channel: string, handler: IpcHandler) => handlers.set(channel, handler),
    } as unknown as Parameters<typeof registerLibraryDbRuntimeProxy>[0]);
  };

  beforeEach(async () => {
    proxyLog.events.length = 0;
    await resetLibraryDbRuntimeProxyForTests().catch(() => {});
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await resetLibraryDbRuntimeProxyForTests().catch(() => {});
  });

  it("an open racing the quit's runtime stop logs its failed status and snapshot fetches at info", async () => {
    vi.stubGlobal("fetch", createStoppingRuntime(noteAppQuitting));
    register();
    await handlers.get("sf-library-db-open")!({}, { token: "backend-A", keyBase64: "key-A" });

    expect(levelsOf("initial_status_fetch_failed")).toEqual(["info"]);
    expect(levelsOf("snapshot_fetch_failed")).toEqual(["info"]);
    expect(proxyLog.events.find((e) => e.event === "initial_status_fetch_failed")?.fields.appQuitting).toBe(true);
  });

  it("the same failures without a quit still warn", async () => {
    vi.stubGlobal("fetch", createStoppingRuntime(() => {}));
    register();
    await handlers.get("sf-library-db-open")!({}, { token: "backend-A", keyBase64: "key-A" });

    expect(levelsOf("initial_status_fetch_failed")).toEqual(["warn"]);
    expect(levelsOf("snapshot_fetch_failed")).toEqual(["warn"]);
  });
});

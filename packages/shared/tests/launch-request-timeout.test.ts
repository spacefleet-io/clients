/**
 * @test-id SHARED-LAUNCH-REQUEST-TIMEOUT-001
 * @level unit
 * @bugfix @regression-proof
 * @req OFFL-NET-01
 *
 * @why Chris 2026-12-10 (Pixel 10 Pro, train / bad signal): Parrot sat on its loading screen a long time before showing
 *   "Couldn't open your library", and Badger took long to fall back to its offline library. The launch reads
 *   (`getLibraryMeta` for the key check, `getLibraryDb`) had no bound: on a link that is attached but passes nothing,
 *   a request just hangs. The launch variants give up after LAUNCH_REQUEST_TIMEOUT_MS, abort the request, and fail with
 *   an error `isReachFailure` counts as "the server cannot be reached", so the app opens its offline copy. A refused
 *   session (401/403) or any other 4xx is an answer, never a reach failure.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ApiError,
  LAUNCH_REQUEST_TIMEOUT_MS,
  getLibraryDbForLaunch,
  getLibraryMetaForLaunch,
  isReachFailure,
  probeApiHealth,
  setApiBaseUrl,
} from "../src/api";

const SUITE = "launch-request-timeout";
const META = { exists: true, keyProbe: "probe", version: 3 };
const DB = { exists: true, version: 3, snapshotVersion: 3, hash: null, downloadUrl: null, manifestKey: null, updatedAt: null, blobEncoding: "binary" };

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const fetchMock = vi.fn<(input: Request) => Promise<Response>>();
const seenSignals: AbortSignal[] = [];

/** A request that never answers, like a weak link that is attached but passes nothing; it remembers its signal. */
const hang = (input: Request) => {
  seenSignals.push(input.signal);
  return new Promise<Response>(() => undefined);
};

const track = (promise: Promise<unknown>) => {
  const state: { settled: boolean; value: unknown; error: unknown } = { settled: false, value: null, error: null };
  promise.then(
    (value) => Object.assign(state, { settled: true, value }),
    (error: unknown) => Object.assign(state, { settled: true, error })
  );
  return state;
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetchMock);
  setApiBaseUrl("https://api.example.test");
  fetchMock.mockReset();
  seenSignals.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe(`[${SUITE}] launch reads are bounded @req OFFL-NET-01`, () => {
  for (const [name, read] of [
    ["library meta", () => getLibraryMetaForLaunch("token", "parrot")],
    ["library db", () => getLibraryDbForLaunch("token", "badger")],
  ] as const) {
    it(`${name}: a hung request fails at the bound, aborted, as a reach failure`, async () => {
      fetchMock.mockImplementation(hang);
      const state = track(read());
      await vi.advanceTimersByTimeAsync(LAUNCH_REQUEST_TIMEOUT_MS - 1);
      console.info(`[${SUITE}:${name}] before bound settled=${state.settled} aborted=${seenSignals[0]?.aborted}`);
      expect(state.settled).toBe(false);
      await vi.advanceTimersByTimeAsync(2);
      console.info(`[${SUITE}:${name}] at bound settled=${state.settled} error=${String(state.error)} aborted=${seenSignals[0]?.aborted}`);
      expect(state.settled).toBe(true);
      expect(state.error).toBeInstanceOf(ApiError);
      expect((state.error as ApiError).payload.error).toBe("timeout");
      expect(seenSignals).toHaveLength(1);
      expect(seenSignals[0]!.aborted).toBe(true);
      expect(isReachFailure(state.error)).toBe(true);
    });
  }

  it("answers normally inside the bound", async () => {
    fetchMock.mockImplementation(async (input) =>
      new URL(input.url).pathname.endsWith("/meta") ? json(200, META) : json(200, DB)
    );
    const meta = track(getLibraryMetaForLaunch("token", "parrot", { timeoutMs: 1_000 }));
    const db = track(getLibraryDbForLaunch("token", "parrot", { timeoutMs: 1_000 }));
    await vi.advanceTimersByTimeAsync(0);
    console.info(`[${SUITE}:ok] meta=${JSON.stringify(meta.value)} db=${JSON.stringify(db.value)}`);
    expect(meta.value).toMatchObject(META);
    expect(db.value).toMatchObject({ exists: true, version: 3 });
  });

  it("a refused session stays an answer: 401 is not a reach failure", async () => {
    fetchMock.mockImplementation(async () => json(401, { error: "unauthorized" }));
    const state = track(getLibraryMetaForLaunch("token", "parrot"));
    await vi.advanceTimersByTimeAsync(0);
    console.info(`[${SUITE}:401] error=${String(state.error)}`);
    expect((state.error as ApiError).status).toBe(401);
    expect(isReachFailure(state.error)).toBe(false);
  });
});

describe(`[${SUITE}] isReachFailure: network-class failures only @req OFFL-NET-01`, () => {
  const named = (name: string, message = name) => Object.assign(new Error(message), { name });
  const cases: [string, unknown, boolean][] = [
    ["timeout", new ApiError(0, { error: "timeout" }), true],
    ["no_response", new ApiError(0, { error: "no_response" }), true],
    ["captive portal (invalid_response)", new ApiError(200, { error: "invalid_response" }), true],
    ["502", new ApiError(502, {}), true],
    ["503", new ApiError(503, { error: "storage_gateway_unavailable" }), true],
    ["504", new ApiError(504, {}), true],
    ["AbortError", named("AbortError"), true],
    ["TimeoutError", named("TimeoutError"), true],
    ["RN fetch failure", new TypeError("Network request failed"), true],
    ["stalled tunnel read", new Error("Network request failed: storage read timed out"), true],
    ["Badger sync stalled", new Error("LIBRARY_SYNC_STALLED"), true],
    ["401", new ApiError(401, { error: "unauthorized" }), false],
    ["403", new ApiError(403, { error: "forbidden" }), false],
    ["404", new ApiError(404, { error: "not_found" }), false],
    ["429", new ApiError(429, { error: "rate_limited" }), false],
    ["500", new ApiError(500, { error: "internal" }), false],
    ["app error", new Error("LIBRARY_KEY_MISMATCH"), false],
    ["not an error", "nope", false],
  ];
  for (const [name, err, expected] of cases) {
    it(`${name} -> ${expected}`, () => {
      console.info(`[${SUITE}:classify] ${name} -> ${isReachFailure(err)}`);
      expect(isReachFailure(err)).toBe(expected);
    });
  }
});

describe(`[${SUITE}] probeApiHealth @req OFFL-NET-01`, () => {
  it("ok on the API's own {ok:true}", async () => {
    fetchMock.mockImplementation(async () => json(200, { ok: true, schemaReady: true }));
    const state = track(probeApiHealth(1_000));
    await vi.advanceTimersByTimeAsync(0);
    expect(state.value).toBe(true);
    expect(new URL(fetchMock.mock.calls[0]![0].url).pathname).toBe("/health");
  });

  it("fails on a captive portal page, and on a hung link at its bound", async () => {
    fetchMock.mockImplementation(async () => new Response("<html>login</html>", { status: 200, headers: { "Content-Type": "text/html" } }));
    const portal = track(probeApiHealth(1_000));
    await vi.advanceTimersByTimeAsync(0);
    console.info(`[${SUITE}:probe] portal error=${String(portal.error)}`);
    expect(portal.settled).toBe(true);
    expect(isReachFailure(portal.error)).toBe(true);

    fetchMock.mockImplementation(hang);
    const hung = track(probeApiHealth(1_000));
    await vi.advanceTimersByTimeAsync(1_001);
    console.info(`[${SUITE}:probe] hung error=${String(hung.error)} aborted=${seenSignals[0]?.aborted}`);
    expect(isReachFailure(hung.error)).toBe(true);
    expect(seenSignals[0]!.aborted).toBe(true);
  });
});

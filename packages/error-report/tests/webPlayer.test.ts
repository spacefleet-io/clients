/**
 * @test-id error-report-web-player
 * @level unit
 *
 * The web players' answer to "send error reports": off until the user turns it on, kept per browser and per app,
 * applied at once; and the console lines a web player logs, which reach the report trail and, once reporting is on,
 * the log-line reports.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ErrorReporting } from "../src/controller";
import { setLogReportSink } from "../src/logReports";
import { createReportTrail } from "../src/reportDetails";
import { createWebErrorReports, errorReportsStorageKey, teeConsoleToReports } from "../src/webPlayer";

const P = "[web-player-test]";
const DSN = "https://key@errors.example.test/17";

const memoryStorage = () => {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    values,
  };
};

const fakeReporting = () => {
  const reporting = { enabled: false, setEnabled: vi.fn(async (next: boolean) => void (reporting.enabled = next)), isEnabled: () => reporting.enabled };
  return reporting;
};

describe("web player error reports answer", () => {
  // @req REL-LOG-06[badger-web-player,parrot-web-player]
  it("@req REL-LOG-06[badger-web-player,parrot-web-player] is off by default and loads no reporter", async () => {
    const storage = memoryStorage();
    const createReporting = vi.fn();
    const reports = createWebErrorReports({ app: "badger", dsn: DSN, release: "2026.1208.1200", storage, createReporting });
    const state = await reports.boot();
    console.info(P, "phase=default", JSON.stringify(state));
    expect(reports.hasBridge()).toBe(true);
    expect(state).toEqual({ decision: "undecided", available: true, release: "2026.1208.1200" });
    expect(createReporting).not.toHaveBeenCalled();
  });

  // @req REL-LOG-06[badger-web-player,parrot-web-player]
  it("@req REL-LOG-06[badger-web-player,parrot-web-player] stores the answer in this browser, per app, and starts and stops reporting at once", async () => {
    const storage = memoryStorage();
    const reporting = fakeReporting();
    const createReporting = vi.fn(async () => reporting as ErrorReporting);
    const badger = createWebErrorReports({ app: "badger", dsn: DSN, release: "1", storage, createReporting });

    expect(await badger.set("on")).toEqual({ decision: "on", available: true, release: "1" });
    console.info(P, "phase=on stored", JSON.stringify([...storage.values]));
    expect(storage.getItem(errorReportsStorageKey("badger"))).toBe("on");
    expect(storage.getItem(errorReportsStorageKey("parrot"))).toBeNull();
    expect(createReporting).toHaveBeenCalledWith("1");
    expect(reporting.enabled).toBe(true);

    await badger.set("off");
    expect(storage.getItem(errorReportsStorageKey("badger"))).toBe("off");
    expect(reporting.enabled).toBe(false);

    // A new page load of the same player in the same browser reads the stored answer and starts reporting.
    await badger.set("on");
    const reload = fakeReporting();
    const again = createWebErrorReports({ app: "badger", dsn: DSN, release: "1", storage, createReporting: async () => reload as ErrorReporting });
    expect((await again.boot())?.decision).toBe("on");
    expect(reload.enabled).toBe(true);
    const parrot = createWebErrorReports({ app: "parrot", dsn: DSN, release: "1", storage, createReporting: vi.fn() });
    expect((await parrot.get())?.decision).toBe("undecided");
  });

  // @req REL-LOG-06[badger-web-player,parrot-web-player]
  it("@req REL-LOG-06[badger-web-player,parrot-web-player] keeps the answer but never reports from a build without a DSN", async () => {
    const storage = memoryStorage();
    const createReporting = vi.fn();
    const reports = createWebErrorReports({ app: "parrot", dsn: undefined, release: "dev", storage, createReporting });
    const state = await reports.set("on");
    console.info(P, "phase=no-dsn", JSON.stringify(state));
    expect(state).toEqual({ decision: "on", available: false, release: "dev" });
    expect(createReporting).not.toHaveBeenCalled();
  });

  it("keeps working when the browser refuses storage (private window)", async () => {
    const reports = createWebErrorReports({
      app: "badger",
      dsn: DSN,
      release: "1",
      storage: { getItem: () => { throw new Error("SecurityError"); }, setItem: () => { throw new Error("QuotaExceededError"); } },
      createReporting: async () => fakeReporting() as ErrorReporting,
    });
    expect((await reports.boot())?.decision).toBe("undecided");
    expect((await reports.set("on"))?.decision).toBe("on");
  });
});

describe("web player console lines", () => {
  const sink = vi.fn();
  let restore: (() => void) | undefined;
  const target = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

  beforeEach(() => {
    sink.mockReset();
    for (const fn of Object.values(target)) fn.mockReset();
  });
  afterEach(() => {
    restore?.();
    restore = undefined;
    setLogReportSink(undefined);
  });

  // @req REL-LOG-06[badger-web-player,parrot-web-player]
  it("@req REL-LOG-06[badger-web-player,parrot-web-player] hands warning and error lines to the log-line reports, scope from the leading tag", () => {
    const trail = createReportTrail();
    const pageWarn = target.warn;
    restore = teeConsoleToReports(target, trail);
    setLogReportSink(sink);
    const error = new Error("decode failed");

    target.info("[player] started", { codec: "aac" });
    target.warn("[playback] playback ended early", { at: 41 });
    target.warn("[api] request failed", { status: 503, code: "E_TRACK", url: "https://host/Some Title.mkv" });
    target.error("[player] could not decode audio", error);
    target.error("plain line without a tag");
    target.error(new Error("thrown alone"));
    console.info(P, "phase=tee sink calls", JSON.stringify(sink.mock.calls.map((c) => c.slice(0, 3))));

    // Only the fixed words and the code fields are reported; other fields (an address, a title) never are.
    expect(sink.mock.calls.map((c) => c.slice(0, 3))).toEqual([
      ["warning", "playback", "playback ended early"],
      ["warning", "api", "request failed code=E_TRACK status=503"],
      ["error", "player", "could not decode audio errorName=Error"],
      ["error", "app", "plain line without a tag"],
      ["error", "app", "thrown alone errorName=Error"],
    ]);
    expect(sink.mock.calls[2][3]).toBe(error);
    // The page's own console still gets every line, with all its arguments.
    expect(pageWarn).toHaveBeenCalledWith("[playback] playback ended early", { at: 41 });
    expect(trail.breadcrumbs().map((b) => `${b.level} ${b.message}`)).toEqual([
      "info [player] started",
      "warning [playback] playback ended early",
      "warning [api] request failed code=E_TRACK status=503",
      "error [player] could not decode audio errorName=Error",
      "error [app] plain line without a tag",
      "error [app] thrown alone errorName=Error",
    ]);
  });

  it("puts the console back as it was", () => {
    const warn = target.warn;
    restore = teeConsoleToReports(target, createReportTrail());
    expect(target.warn).not.toBe(warn);
    restore();
    restore = undefined;
    expect(target.warn).toBe(warn);
  });
});

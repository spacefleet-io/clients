/**
 * @test-id error-report-browser
 * @level unit
 *
 * The browser adapter of the web players (Badger, Parrot): off until the user opts in, every report tagged with its
 * app and platform `web`, the crash guards' caught errors and the logged warning and error lines plugged in only while
 * reporting is on, nothing passed on once the user turns it off.
 */
import type * as SentryBrowser from "@sentry/browser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sdk = vi.hoisted(() => ({
  init: vi.fn(),
  close: vi.fn(),
  captureException: vi.fn(),
  captureMessage: vi.fn(),
}));

vi.mock("@sentry/browser", () => sdk);

import { BROWSER_INTEGRATIONS, createBrowserReporting } from "../src/browser";
import { reportCaughtError } from "../src/caught";
import { reportLogLine } from "../src/logReports";

const P = "[browser-test]";
const DSN = "https://key@errors.example.test/17";
const event = { event_id: "abcdef0123456789abcdef0123456789", platform: "javascript", level: "error", message: "boom" };

beforeEach(() => {
  for (const fn of Object.values(sdk)) fn.mockReset();
  sdk.close.mockResolvedValue(true);
});

let stopAfter: (() => Promise<void>) | undefined;
afterEach(async () => {
  await stopAfter?.();
  stopAfter = undefined;
});

const started = async (app: "badger" | "parrot" = "badger") => {
  const reporting = createBrowserReporting({ dsn: DSN, release: "2026.1208.1200", app });
  await reporting.setEnabled(true);
  stopAfter = () => reporting.setEnabled(false);
  return reporting;
};

describe("browser reporting", () => {
  // @req REL-LOG-06[badger-web-player,parrot-web-player]
  it("@req REL-LOG-06[badger-web-player,parrot-web-player] loads nothing before the opt-in, then tags every report with its app and platform web", async () => {
    const reporting = createBrowserReporting({ dsn: DSN, release: "2026.1208.1200", app: "parrot" });
    reportCaughtError(new Error("before opt-in"), "screen");
    reportLogLine("error", "library", "could not read the library");
    console.info(P, "phase=off init calls", sdk.init.mock.calls.length);
    expect(sdk.init).not.toHaveBeenCalled();
    expect(sdk.captureException).not.toHaveBeenCalled();
    expect(sdk.captureMessage).not.toHaveBeenCalled();

    await reporting.setEnabled(true);
    stopAfter = () => reporting.setEnabled(false);
    const options = sdk.init.mock.calls[0][0];
    console.info(P, "phase=on tags", JSON.stringify(options.initialScope));
    expect(options.dsn).toBe(DSN);
    expect(options.release).toBe("2026.1208.1200");
    expect(options.initialScope.tags).toEqual({ app: "parrot", platform: "web" });
    expect(options.sendDefaultPii).toBe(false);
    expect(options.dataCollection.userInfo).toBe(false);
    expect(options.maxBreadcrumbs).toBe(0);
  });

  // @req REL-LOG-06[badger-web-player,parrot-web-player]
  it("@req REL-LOG-06[badger-web-player,parrot-web-player] keeps only the error-catching integrations (no breadcrumbs, no page address)", async () => {
    await started();
    const keep = sdk.init.mock.calls[0][0].integrations;
    // SDK 11's defaults: console breadcrumbs moved from Breadcrumbs to their own Console integration.
    const actual = await vi.importActual<typeof SentryBrowser>("@sentry/browser");
    const defaults = actual.getDefaultIntegrations({});
    const kept = keep(defaults).map((i: { name: string }) => i.name);
    console.info(P, "phase=integrations", defaults.map((i) => i.name), "kept", kept);
    expect(defaults.map((i) => i.name)).toContain("Console");
    expect(kept).toEqual(["EventFilters", "FunctionToString", "BrowserApiErrors", "GlobalHandlers", "LinkedErrors", "Dedupe"]);
    expect([...BROWSER_INTEGRATIONS]).not.toContain("Breadcrumbs");
  });

  // @req REL-LOG-06[badger-web-player,parrot-web-player]
  it("@req REL-LOG-06[badger-web-player,parrot-web-player] reports a crash guard's error while on, and nothing once turned off", async () => {
    const reporting = await started();
    const error = new Error("render failed");
    reportCaughtError(error, "screen");
    expect(sdk.captureException).toHaveBeenCalledWith(error, { tags: { guard: "screen" } });

    await reporting.setEnabled(false);
    reportCaughtError(new Error("after off"), "screen");
    console.info(P, "phase=off-again captures", sdk.captureException.mock.calls.length);
    expect(sdk.captureException).toHaveBeenCalledTimes(1);
    expect(sdk.init.mock.calls[0][0].beforeSend(event, {})).toBeNull();
  });

  // @req REL-LOG-06[badger-web-player,parrot-web-player]
  it("@req REL-LOG-06[badger-web-player,parrot-web-player] reports a logged warning line once, at level warning, grouped by its scope and text", async () => {
    await started();
    reportLogLine("warn", "playback", "playback ended early at 41 of 258 s");
    reportLogLine("warn", "playback", "playback ended early at 12 of 258 s");
    console.info(P, "phase=log-line messages", JSON.stringify(sdk.captureMessage.mock.calls));
    expect(sdk.captureMessage).toHaveBeenCalledTimes(1);
    const [message, context] = sdk.captureMessage.mock.calls[0];
    expect(message).toBe("[playback] playback ended early at 41 of 258 s");
    expect(context).toEqual({ level: "warning", fingerprint: ["playback", "playback ended early at <n> of <n> s"] });

    const error = new Error("decode failed");
    reportLogLine("error", "player", "could not decode audio", error);
    expect(sdk.captureException).toHaveBeenCalledWith(error, { level: "error", fingerprint: ["player", "could not decode audio"] });
  });

  // @req REL-LOG-06[badger-web-player,parrot-web-player]
  it("@req REL-LOG-06[badger-web-player,parrot-web-player] stays off in a build without a valid DSN", async () => {
    const reporting = createBrowserReporting({ dsn: "", release: "dev", app: "badger" });
    await reporting.setEnabled(true);
    reportLogLine("error", "app", "something broke");
    console.info(P, "phase=no-dsn init calls", sdk.init.mock.calls.length);
    expect(sdk.init).not.toHaveBeenCalled();
    expect(sdk.captureMessage).not.toHaveBeenCalled();
    await reporting.setEnabled(false);
  });
});

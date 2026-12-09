import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLogReportSink } from "@space/error-report/log-reports";

/**
 * @bugfix mpv-renderer-stop-reported-as-warning
 * @regression-proof
 *
 * Bugsink BADGER-DESKTOP-7 (release 0.1.149, 2026-12-09): with error reports on, every warn line is a report
 * (REL-LOG-06). The `sf-mpv-external-stop` handler logged at warn, and the renderer sends that stop at the end of
 * every playback (the viewer closes the player, or the video ended: end-file, mpv exits code 0, the renderer closes
 * playback), so a normal playback end sent "[mpv-external] renderer requested external mpv stop; …" to Bugsink and
 * posted an alert. The stop now logs at info.
 *
 * The real main logger on purpose: the line goes through `scopeLogger`'s tee that hands warn lines to the report sink.
 */

const TAG = "[mpv-stop-log-level]";

const hoisted = vi.hoisted(() => ({ handlers: new Map<string, (...args: unknown[]) => unknown>() }));

vi.mock("electron", () => ({
  app: { getPath: () => "/tmp/sf-test-userdata" },
  ipcMain: { handle: vi.fn() },
}));
vi.mock("@space/mpv", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@space/mpv")>()),
  resolveExternalMpvTarget: () => ({ bin: "/usr/bin/mpv", kind: "system", libDirs: [] }),
}));
vi.mock("../src/main/mpvSocketClient", () => ({
  UnixSocketMpvClient: class {
    constructor() {
      throw new Error("mpv spawned");
    }
  },
  initializeOscActionFile: vi.fn(),
}));

import { registerExternalMpv } from "../src/main/externalMpv";

const ipc = {
  handle: (channel: string, handler: (...args: unknown[]) => unknown) => {
    hoisted.handlers.set(channel, handler);
  },
  on: (channel: string, handler: (...args: unknown[]) => unknown) => {
    hoisted.handlers.set(channel, handler);
  },
} as unknown as Parameters<typeof registerExternalMpv>[0];

describe("renderer stop log level (BADGER-DESKTOP-7)", () => {
  let reports: Array<{ level: string; scope: string; line: string }> = [];

  beforeEach(() => {
    hoisted.handlers.clear();
    reports = [];
    setLogReportSink((level, scope, line) => {
      console.info(`${TAG} report level=${level} scope=${scope} line=${line}`);
      reports.push({ level, scope, line });
    });
  });

  afterEach(() => {
    setLogReportSink(undefined);
  });

  it("@bugfix @regression-proof the stop that ends every playback is not reported", async () => {
    const closed: string[] = [];
    registerExternalMpv(ipc, () => null, () => {}, { onPlaybackClosed: (reason) => closed.push(reason) });
    const stop = hoisted.handlers.get("sf-mpv-external-stop");
    expect(stop).toBeTruthy();
    await stop!({});
    const stopReports = reports.filter((r) => r.line.includes("renderer requested external mpv stop"));
    console.info(`${TAG} closed=${JSON.stringify(closed)} all reports=${JSON.stringify(reports)}`);
    expect(closed).toEqual(["renderer_stop"]);
    expect(stopReports).toEqual([]);
  });
});

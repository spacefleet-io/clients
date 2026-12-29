/**
 * @test-id MOBILE-SHELL-REPORT-DETAILS-001
 * @level unit
 * @why REL-LOG-06: an opted-in error report from a phone or TV app must be diagnosable without asking the user: it
 *   carries the app's last log lines (info and up, in production builds too, scrubbed), the route shape the app was on
 *   (route names only, never params), anonymous device facts (OS version, model, language, install source, free disk
 *   as a coarse bucket) and the background job as a fixed word.
 * @covers packages/mobile-shell/src/logger.ts packages/mobile-shell/src/reportScreen.ts packages/mobile-shell/src/errorReporting.ts packages/mobile-shell/src/feedback-device.ts packages/mobile-shell/src/reportJob.ts
 */
import { describe, expect, it, vi } from "vitest";

const native = vi.hoisted(() => {
  const GB = 1024 ** 3;
  const disk = { freeBytes: 12 * GB, fails: false, reads: 0 };
  const appState: Array<(state: string) => void> = [];
  return {
    GB,
    disk,
    appState,
    modules: {
      SpaceAppInfo: { appVersion: "1.0.0", installer: "com.android.vending" },
      DownloadsBridge: {
        getStatus: async () => {
          disk.reads += 1;
          if (disk.fails) throw new Error("engine gone");
          return JSON.stringify({ networkType: "wifi", freeBytes: disk.freeBytes });
        },
      },
    } as Record<string, unknown>,
    platform: {
      OS: "android",
      isTV: false,
      Version: 35,
      constants: { Model: "Pixel 8", Manufacturer: "Google", Release: "15" },
    } as Record<string, unknown>,
  };
});

vi.mock("react-native", () => ({
  get NativeModules() {
    return native.modules;
  },
  get Platform() {
    return native.platform;
  },
  AppState: {
    addEventListener: (_event: string, listener: (state: string) => void) => {
      native.appState.push(listener);
      return { remove: () => native.appState.splice(native.appState.indexOf(listener), 1) };
    },
  },
  DeviceEventEmitter: { addListener: () => ({ remove: () => undefined }) },
  Linking: { openURL: async () => undefined },
}));

import { prepareReport } from "@space/error-report/report-details";
import { scopeLogger } from "../src/logger";
import { followReportScreen, reportScreenShape, type ReportNavState } from "../src/reportScreen";
import { followPhoneDiskFree, setPhoneReportDetails } from "../src/errorReporting";
import { downloadsRunning, followReportJob } from "../src/reportJob";
import type { DownloadStatus } from "@space/mobile-media-proxy/downloads";
import { initI18n } from "../src/i18n";

const SUITE = "mobile-report-details";
const log = (testId: string, phase: string, data?: unknown) =>
  console.info(`[${SUITE}] ${testId} phase=${phase}`, data === undefined ? "" : JSON.stringify(data));

type Report = { contexts?: { spacefleet?: Record<string, string> }; breadcrumbs?: { values: Array<{ level: string; message: string }> } };
const report = (): Report => prepareReport({ message: "boom" }) as Report;

const tabsOnLibraryDetails: ReportNavState = {
  index: 1,
  routes: [
    { name: "Login" },
    {
      name: "Main",
      state: {
        index: 2,
        routes: [{ name: "Home" }, { name: "Search" }, { name: "LibraryTab", state: { index: 0, routes: [{ name: "MovieDetails" }] } }],
      },
    },
  ],
};

describe("phone: what an opted-in error report carries (REL-LOG-06)", () => {
  /** @req REL-LOG-06[badger-mobile,badger-tv,parrot] */
  it("names the focused route shape, root first, kebab-cased, from route names only", () => {
    const testId = "MOBILE-SHELL-REPORT-DETAILS-001a";
    const shapes = {
      nested: reportScreenShape(tabsOnLibraryDetails),
      single: reportScreenShape({ index: 0, routes: [{ name: "PairDevice" }] }),
      acronym: reportScreenShape({ index: 0, routes: [{ name: "TVHome" }] }),
      none: reportScreenShape(undefined),
    };
    log(testId, "shapes", shapes);
    expect(shapes).toEqual({ nested: "main/library-tab/movie-details", single: "pair-device", acronym: "tv-home", none: undefined });
  });

  /** @req REL-LOG-06[badger-mobile,badger-tv,parrot] */
  it("puts the screen the navigator is on into the report, and none before it is ready", () => {
    const testId = "MOBILE-SHELL-REPORT-DETAILS-001b";
    let ready = false;
    followReportScreen({ isReady: () => ready, getRootState: () => tabsOnLibraryDetails });
    const before = report().contexts?.spacefleet?.screen;
    ready = true;
    const after = report().contexts?.spacefleet?.screen;
    log(testId, "screen", { before, after });
    expect(before).toBeUndefined();
    expect(after).toBe("main/library-tab/movie-details");
  });

  /** @req REL-LOG-06[badger-mobile,badger-tv,parrot] */
  it("carries the logger's info, warn and error lines, scrubbed, but not debug lines", () => {
    const testId = "MOBILE-SHELL-REPORT-DETAILS-001c";
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const library = scopeLogger("library");
    library.debug("scan.tick", { n: 1 });
    library.info("scan.start", { requestId: "3f2c9a1e-7b4d-4e8f-9a0b-1c2d3e4f5a6b" });
    library.warn("scan.slow", { ms: 900 });
    library.error("scan.failed", { status: 500 });
    const lines = report().breadcrumbs?.values.map((line) => `${line.level} ${line.message}`) ?? [];
    vi.restoreAllMocks();
    log(testId, "breadcrumbs", lines);
    expect(lines.some((line) => line.includes("scan.tick"))).toBe(false);
    expect(lines.filter((line) => line.includes("[library] scan.")).map((line) => line.split(" ")[0])).toEqual(["info", "warning", "error"]);
    expect(lines.join("\n")).not.toContain("3f2c9a1e");
  });

  /** @req REL-LOG-06[badger-mobile,badger-tv,parrot] */
  it("names the OS version, the phone model, the app language and the install source", async () => {
    const testId = "MOBILE-SHELL-REPORT-DETAILS-001d";
    await initI18n("fr");
    setPhoneReportDetails("badger");
    const facts = report().contexts?.spacefleet ?? {};
    log(testId, "facts", facts);
    expect(facts).toMatchObject({ os_version: "15", model: "Google Pixel 8", language: "fr", install: "play" });
  });

  // A detail set once stays for the process: this runs on its own copy of the module's state.
  it("names no install source for Dodo, which no store or download page offers", async () => {
    vi.resetModules();
    const { setPhoneReportDetails: setDetails } = await import("../src/errorReporting");
    const { prepareReport: prepare } = await import("@space/error-report/report-details");
    setDetails("dodo");
    const facts = (prepare({ message: "boom" }) as Report).contexts?.spacefleet ?? {};
    expect(facts).toMatchObject({ os_version: "15", model: "Google Pixel 8" });
    expect(facts).not.toHaveProperty("install");
  });

  /** @req REL-LOG-06[badger-mobile,badger-tv,parrot] */
  it("names the free disk as a bucket once the engine answered, refreshes it when the app comes back, and drops it when the read fails", async () => {
    const testId = "MOBILE-SHELL-REPORT-DETAILS-001e";
    const disk = () => report().contexts?.spacefleet?.disk_free;
    // The engine's answer lands a few promise hops later; flush them instead of waiting on the clock.
    const settle = async () => {
      for (let hop = 0; hop < 10; hop += 1) await Promise.resolve();
    };
    const stop = followPhoneDiskFree();
    const beforeAnswer = disk();
    await settle();
    const first = disk();
    native.disk.freeBytes = 3 * native.GB;
    native.appState.forEach((listener) => listener("background"));
    await settle();
    const inBackground = disk();
    native.appState.forEach((listener) => listener("active"));
    await settle();
    const back = disk();
    native.disk.fails = true;
    native.appState.forEach((listener) => listener("active"));
    await settle();
    const failed = disk();
    stop();
    log(testId, "disk", { beforeAnswer, first, inBackground, back, failed, reads: native.disk.reads, listeners: native.appState.length });
    expect({ beforeAnswer, first, inBackground, back, failed }).toEqual({
      beforeAnswer: undefined,
      first: "under 16 GB",
      inBackground: "under 16 GB",
      back: "under 4 GB",
      failed: undefined,
    });
    expect(native.disk.reads).toBe(3);
    expect(native.appState).toHaveLength(0);
  });

  /** @req REL-LOG-06[badger-mobile,badger-tv,parrot] */
  it("names the background job as a fixed word read at report time, and only while a download runs", () => {
    const testId = "MOBILE-SHELL-REPORT-DETAILS-001f";
    const items = (...statuses: DownloadStatus[]) => ({ items: statuses.map((status) => ({ status })) }) as Parameters<typeof downloadsRunning>[0];
    const running = {
      transferring: downloadsRunning(items("completed", "downloading")),
      queued: downloadsRunning(items("queued")),
      waitingNetwork: downloadsRunning(items("waiting_network", "failed", "completed")),
      empty: downloadsRunning(items()),
    };
    let state = items("completed");
    followReportJob(() => (downloadsRunning(state) ? "download" : undefined));
    const idle = report().contexts?.spacefleet?.job;
    state = items("downloading");
    const busy = report().contexts?.spacefleet?.job;
    log(testId, "job", { running, idle, busy });
    expect(running).toEqual({ transferring: true, queued: true, waitingNetwork: false, empty: false });
    expect({ idle, busy }).toEqual({ idle: undefined, busy: "download" });
  });
});

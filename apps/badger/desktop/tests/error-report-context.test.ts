/**
 * @req REL-LOG-06[badger-desktop]
 * @why An opted-in error report must say enough to find the bug without asking the user: main's last log lines
 *   (main's own and the window's console, scrubbed), anonymous facts about the computer and the app, and the screen
 *   the window shows as a route shape. Nothing that names the user, a file, a title or an address may travel.
 */
import { afterEach, describe, expect, it } from "vitest";
import { createLogger } from "@space/logger";
import { createErrorLog } from "@space/error-report/error-log";
import {
  createReportTrail,
  prepareReport,
  REPORT_DETAIL_KEYS,
  setReportDetail,
  setReportTrail,
} from "@space/error-report/report-details";
import {
  currentJob,
  setMainReportDetails,
  teeLoggerToTrail,
  trailLineOf,
} from "../src/main/reportContext";
import { logFieldsLineOf, setLogReportSink } from "@space/error-report/log-reports";
import { recordRendererConsole } from "../src/main/feedbackIpc";
import { screenOf } from "../src/renderer/src/lib/reportScreen";

const P = "[badger-error-report-context]";

const silentLogger = () => createLogger({ service: "t", pretty: false, level: "debug", destination: { write() {} } });

afterEach(() => {
  setReportTrail(undefined);
  setLogReportSink(undefined);
  for (const key of REPORT_DETAIL_KEYS) setReportDetail(key, undefined);
});

describe("@req REL-LOG-06[badger-desktop] main's log lines in the report trail", () => {
  it("keeps a pino call's message and its code fields, never its other fields", () => {
    const cases: Array<[unknown[], string | undefined]> = [
      [["plain line"], "plain line"],
      [[{ event: "api_call_failed", status: 503, url: "https://x.test/a", title: "Secret" }, "api: call failed"],
        "api: call failed event=api_call_failed status=503"],
      [[new TypeError("at /home/alice/x"), "boom"], "boom errorName=TypeError"],
      [[{ url: "https://x.test" }], undefined],
      [[""], undefined],
    ];
    for (const [args, expected] of cases) {
      const line = trailLineOf(args);
      console.info(P, "phase=trail-line", JSON.stringify(args), "->", line);
      expect(line).toBe(expected);
    }
  });

  it("records info, warn, error and fatal of a scoped logger, not debug, and still logs them", () => {
    const trail = createReportTrail();
    const written: string[] = [];
    const base = createLogger({ service: "t", pretty: false, level: "debug", destination: { write: (s: string) => void written.push(s) } });
    const log = teeLoggerToTrail(base.child({ scope: "player" }), "player", trail);
    log.debug("debug line");
    log.info({ path: "/home/alice/Videos/Secret Film.mkv" }, "player: started");
    log.warn("player: slow");
    log.error(new Error("x"), "player: crashed");
    log.fatal("player: gone");
    const lines = trail.breadcrumbs().map((b) => `${b.level} ${b.message}`);
    console.info(P, "phase=tee lines", JSON.stringify(lines), "written", written.length);
    expect(lines).toEqual([
      "info [player] player: started",
      "warning [player] player: slow",
      "error [player] player: crashed errorName=Error",
      "error [player] player: gone",
    ]);
    expect(written).toHaveLength(5);
    expect(JSON.stringify(lines)).not.toContain("Secret");
  });

  it("follows a level change of the logger", () => {
    const trail = createReportTrail();
    const log = teeLoggerToTrail(silentLogger().child({ scope: "api" }), "api", trail);
    log.level = "warn";
    log.info("dropped by level");
    log.warn("kept");
    const lines = trail.breadcrumbs().map((b) => b.message);
    console.info(P, "phase=tee-level lines", JSON.stringify(lines));
    expect(lines).toContain("[api] kept");
  });

  it("@req REL-LOG-06[badger-desktop] reports each warn, error and fatal line on its own while reports are on, with its error", () => {
    const reported: Array<[string, string, string, unknown]> = [];
    setLogReportSink((level, scope, line, error) => void reported.push([level, scope, line, error]));
    const log = teeLoggerToTrail(silentLogger().child({ scope: "player" }), "player", createReportTrail());
    const failure = new TypeError("no audio track");
    log.info("player: started");
    log.warn({ event: "audio_switch_failed", path: "/home/alice/x.mkv" }, "player: audio switch failed");
    log.error({ err: failure }, "player: subtitle load failed");
    log.fatal("player: gone");
    console.info(P, "phase=tee-report", JSON.stringify(reported.map(([l, s, line]) => [l, s, line])));
    expect(reported).toEqual([
      ["warning", "player", "player: audio switch failed event=audio_switch_failed", undefined],
      ["error", "player", "player: subtitle load failed", failure],
      ["error", "player", "player: gone", undefined],
    ]);
  });

  it("@req REL-LOG-31[badger-desktop] a logger teed with reported off keeps its trail but reports nothing on its own", () => {
    const reported: unknown[] = [];
    setLogReportSink((...args) => void reported.push(args));
    const trail = createReportTrail();
    const log = teeLoggerToTrail(silentLogger().child({ scope: "app-main" }), "app-main", trail, { reported: false });
    log.warn({ event: "api_call_failed", status: 426, code: "app_update_required" }, "api: call failed");
    const lines = trail.breadcrumbs().map((b) => b.message);
    console.info(P, "phase=tee-unreported", JSON.stringify({ lines, reported: reported.length }));
    expect(reported).toHaveLength(0);
    expect(lines.some((line) => line.includes("api: call failed"))).toBe(true);
  });

  it("@req UX-SUP-02[badger-desktop] a logger teed with the feedback log puts its info, warn and error lines there, scrubbed, not debug", () => {
    const errorLog = createErrorLog();
    const log = teeLoggerToTrail(silentLogger().child({ scope: "player" }), "player", createReportTrail(), { errorLog });
    log.debug("player: frame");
    log.info({ event: "track_picked", path: "/home/alice/Videos/Secret Film (2024).mkv" }, "player: audio track picked");
    log.warn("player: slow start");
    log.fatal("player: gone");
    const text = errorLog.read();
    console.info(P, "phase=tee-feedback-log", JSON.stringify(text));
    expect(text).toContain("[INFO] [player] player: audio track picked event=track_picked");
    expect(text).toContain("[WARN] [player] player: slow start");
    expect(text).toContain("[ERROR] [player] player: gone");
    expect(text).not.toContain("frame");
    expect(text).not.toContain("Secret Film");
  });

  it("@bugfix @regression-proof @req UX-SUP-05[badger-desktop] the feedback log keeps a main line's other fields, scrubbed; the trail keeps only the code ones", () => {
    const errorLog = createErrorLog();
    const trail = createReportTrail();
    const log = teeLoggerToTrail(silentLogger().child({ scope: "mpv" }), "mpv", trail, { errorLog });
    log.info({ audioSource: "prefs", aid: 2, file: "/home/nadege/Séries/Secret Show/S01E02.mkv", title: "Secret Show" }, "mpv: loadfile track options");
    log.warn(new TypeError("aid out of range"), "mpv: set aid failed");
    const text = errorLog.read();
    const trailText = trail.breadcrumbs().map((b) => b.message).join("\n");
    console.info(P, "phase=tee-feedback-fields", JSON.stringify({ text, trailText }));
    expect(text).toContain("[INFO] [mpv] mpv: loadfile track options audioSource=prefs aid=2 file=");
    expect(text).toContain("title=<redacted>");
    expect(text).toContain("errorName=TypeError errorMessage=aid out of range");
    expect(text).not.toContain("Secret");
    expect(text).not.toContain("nadege");
    expect(text).not.toContain("[object");
    expect(trailText).not.toContain("audioSource=prefs");
  });

  it("@req REL-LOG-06[badger-desktop] does not report the window's forwarded console lines in main (the window reports its own)", () => {
    const reported: unknown[] = [];
    setLogReportSink((...args) => void reported.push(args));
    recordRendererConsole(createErrorLog(), createReportTrail(), "error", "player: subtitle load failed");
    console.info(P, "phase=renderer-console-not-reported", reported.length);
    expect(reported).toHaveLength(0);
  });

  it("@req UX-SUP-02[badger-desktop] records the window's info, warning and error console lines, not debug, in the trail and the feedback log", () => {
    const trail = createReportTrail();
    const errorLog = createErrorLog();
    const selection = { mediaId: "3f2c9a1e-7b4d-4e8f-9a0b-1c2d3e4f5a6b", prefs: { audio: "original" }, audioDefault: 2, audioSource: "original", subDefault: null };
    recordRendererConsole(errorLog, trail, "debug", "debug line");
    recordRendererConsole(errorLog, trail, "info", logFieldsLineOf("[track-prefs] play-start selection", selection));
    recordRendererConsole(errorLog, trail, "warning", "[library] slow");
    recordRendererConsole(errorLog, trail, "error", "fetch failed for /home/alice/Videos/Secret Film (2024).mkv");
    const lines = trail.breadcrumbs().map((b) => `${b.level} ${b.message}`);
    const feedback = errorLog.read().split("\n");
    console.info(P, "phase=renderer-console lines", JSON.stringify({ lines, feedback }));
    expect(lines.map((l) => l.split(" ")[0])).toEqual(["info", "warning", "error"]);
    expect(lines.every((l) => l.includes("[renderer]"))).toBe(true);
    expect(JSON.stringify(lines)).not.toContain("Secret Film");
    expect(feedback.map((l) => l.split(" ")[1])).toEqual(["[INFO]", "[WARN]", "[ERROR]"]);
    expect(feedback[0]).toContain("prefs.audio=original audioDefault=2 audioSource=original subDefault=null");
    expect(feedback[0]).not.toContain(selection.mediaId);
    expect(feedback.join("\n")).not.toContain("Secret Film");
  });
});

describe("@req REL-LOG-06[badger-desktop] what the app is doing and the facts it reports", () => {
  it("says what the app is busy with", () => {
    expect(currentJob({ processing: true, playing: true })).toBe("processing playback");
    expect(currentJob({ processing: true, playing: false })).toBe("processing");
    expect(currentJob({ processing: false, playing: true })).toBe("playback");
    expect(currentJob({ processing: false, playing: false })).toBeUndefined();
  });

  it("puts main's facts and trail on a report, read when the report is made", () => {
    const trail = createReportTrail();
    trail.record("info", "api", "api: signed in requestId=abc-123");
    setReportTrail(trail);
    const reads: string[] = [];
    let playing = false;
    setMainReportDetails({
      os: "linux",
      arch: "x64",
      packaged: true,
      env: {},
      resourcesPath: "/opt/Badger/resources",
      dataDir: "/home/alice/.config/Badger",
      systemVersion: () => "6.12.1-arch1-1",
      language: () => "de",
      processing: () => false,
      playing: () => playing,
      readText: (path) => {
        reads.push(path);
        if (path === "/opt/Badger/resources/package-type") return "pacman";
        if (path === "/usr/lib/os-release") return 'NAME="Arch Linux"\n';
        return undefined;
      },
      freeDisk: () => 3 * 1024 ** 3,
      freeMemory: () => 700 * 1024 ** 2,
    });
    expect(reads).toEqual([]);
    playing = true;
    const event = prepareReport({ exception: { values: [{ type: "Error", value: "boom" }] } }) as unknown as {
      contexts: { spacefleet: Record<string, string> };
      breadcrumbs: { values: Array<{ message: string }> };
    };
    console.info(P, "phase=report details", JSON.stringify(event.contexts.spacefleet), "reads", JSON.stringify(reads),
      "breadcrumbs", JSON.stringify(event.breadcrumbs.values));
    expect(event.contexts.spacefleet).toEqual({
      arch: "x64",
      install: "pacman",
      os_version: "6.12.1-arch1-1",
      distro: "Arch Linux",
      language: "de",
      job: "playback",
      memory_free: "under 1 GB",
      disk_free: "under 4 GB",
    });
    expect(event.breadcrumbs.values.map((b) => b.message)).toEqual(["[api] api: signed in"]);
    expect(JSON.stringify(event)).not.toContain("alice");
  });
});

describe("@req REL-LOG-06[badger-desktop] the screen the window shows", () => {
  it("is a route shape, never an id or a path", () => {
    const cases: Array<[{ protocol: string; pathname: string }, string]> = [
      [{ protocol: "http:", pathname: "/home" }, "home"],
      [{ protocol: "file:", pathname: "/C:/home" }, "home"],
      [{ protocol: "file:", pathname: "/Settings/" }, "settings"],
      [{ protocol: "http:", pathname: "/media-library/add" }, "media-library/add"],
      [{ protocol: "http:", pathname: "/onboarding/key" }, "onboarding/key"],
      [{ protocol: "http:", pathname: "/media/3f2a9c1e-7b4d-4e8a-9c1f-0a1b2c3d4e5f" }, "media/details"],
      [{ protocol: "file:", pathname: "/C:/Users/alice/AppData/Local/Programs/Badger/resources/app.asar/out/renderer/index.html" }, "other"],
      [{ protocol: "file:", pathname: "/opt/Badger/resources/app.asar/out/renderer/index.html" }, "other"],
      [{ protocol: "http:", pathname: "/" }, "other"],
      [{ protocol: "http:", pathname: "/constructor" }, "other"],
    ];
    for (const [location, expected] of cases) {
      const screen = screenOf(location);
      console.info(P, "phase=screen", location.protocol, location.pathname, "->", screen);
      expect(screen).toBe(expected);
    }
  });
});

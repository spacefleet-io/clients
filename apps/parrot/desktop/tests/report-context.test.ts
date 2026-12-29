/**
 * @level unit
 * REL-LOG-06: an opted-in report from Parrot desktop carries the main process's last log lines (its own and the
 * window's), the window's screen as a route shape, and anonymous facts about the computer: arch, install kind, Linux
 * distribution, language, the background job, free memory and disk. Driven through the shared `prepareReport`, the
 * adapters' beforeSend, so what is asserted is what would be sent.
 */
import { afterEach, describe, expect, it } from "vitest";
import { appScreenShape, prepareReport, REPORT_DETAIL_KEYS, setReportDetail, setReportTrail } from "@space/error-report/report-details";
import { setLogReportSink } from "@space/error-report/log-reports";
import { plugReportContext, reportWindowConsole, trailLevelOf } from "@space/error-report/desktop-report-context";
import { backgroundJob } from "../src/main/reportContext";
import { libraryScreenShape, type ReportRoute } from "../src/renderer/src/reportScreen";

const SUITE = "[parrot-report-context]";
const GB = 1024 ** 3;

type Sent = {
  breadcrumbs?: { values: Array<{ level: string; message: string }> };
  contexts?: { spacefleet?: Record<string, string> };
};

const sdkEvent = (spacefleet?: Record<string, string>) => ({
  event_id: "0123456789abcdef0123456789abcdef",
  platform: "javascript",
  level: "error",
  exception: { values: [{ type: "Error", value: "LIBRARY_NOT_READY" }] },
  ...(spacefleet ? { contexts: { spacefleet } } : {}),
});

afterEach(() => {
  setReportTrail(undefined);
  setLogReportSink(undefined);
  for (const key of REPORT_DETAIL_KEYS) setReportDetail(key, undefined);
});

describe(`${SUITE} @req REL-LOG-06[parrot] background job, window console levels`, () => {
  it("names what runs in the background, nothing when idle", () => {
    expect(backgroundJob({ importPhase: "idle", exports: [{ phase: "done" }] })).toBeUndefined();
    expect(backgroundJob({ importPhase: "uploading", exports: [] })).toBe("import uploading");
    expect(backgroundJob({ importPhase: "failed", exports: [{ phase: "queued" }, { phase: "running" }] })).toBe("export");
    expect(backgroundJob({ importPhase: "review", exports: [{ phase: "running" }] })).toBe("import review + export");
  });

  it("keeps the window's info, warning and error lines, never debug", () => {
    expect(["info", "warning", "error", "debug", "verbose"].map(trailLevelOf)).toEqual(["info", "warn", "error", null, null]);
  });
});

describe(`${SUITE} @req REL-LOG-06[parrot] a report carries main's trail and the computer's facts`, () => {
  it("sends the main and window lines scrubbed, and every fact in its allowed shape", () => {
    let importPhase: "idle" | "uploading" = "idle";
    const trail = plugReportContext({
      os: "linux",
      arch: "x64",
      packaged: true,
      env: { APPIMAGE: "/home/chris/Applications/Parrot.AppImage" },
      resourcesPath: "/tmp/.mount_ParrotXYZ/resources",
      dataDir: "/home/chris/.config/spaceparrot",
      systemVersion: () => "6.8.0-49-generic",
      language: () => "fr",
      freeMemory: () => 3 * GB,
      freeDisk: (dir) => (dir === "/home/chris/.config/spaceparrot" ? 40 * GB : 0),
      readText: (path) => (path === "/etc/os-release" ? 'NAME="Ubuntu"\nVERSION_ID="24.04"\n' : undefined),
    });
    setReportDetail("job", () => backgroundJob({ importPhase, exports: [] }));
    trail.record("info", "main", "[api] call failed status=503 code=UNAVAILABLE requestId=req_7f3a9c2e1b");
    trail.record("info", "main", "[parrot] start v0.1.131 linux-x64 userData=/home/chris/.config/spaceparrot");
    trail.record("error", "window", 'Failed to load "Paranoid Android" from /home/chris/Music/Radiohead/02 Paranoid Android.flac');
    importPhase = "uploading";

    // The window's report arrives with its screen set; main adds the rest and keeps that screen.
    const sent = prepareReport(sdkEvent({ screen: "library/album" })) as Sent;
    console.info(`${SUITE} phase=report details=${JSON.stringify(sent.contexts?.spacefleet)} crumbs=${JSON.stringify(sent.breadcrumbs)}`);

    expect(sent.contexts?.spacefleet).toEqual({
      screen: "library/album",
      arch: "x64",
      install: "appimage",
      os_version: "6.8.0-49-generic",
      distro: "Ubuntu 24.04",
      language: "fr",
      job: "import uploading",
      memory_free: "under 4 GB",
      disk_free: "over 32 GB",
    });
    const messages = sent.breadcrumbs?.values.map((crumb) => crumb.message) ?? [];
    expect(messages).toHaveLength(3);
    expect(messages[0]).toMatch(/^\[main\] \[api\] call failed/);
    expect(messages[2]).toMatch(/^\[window\] /);
    expect(sent.breadcrumbs?.values.map((crumb) => crumb.level)).toEqual(["info", "info", "error"]);
    for (const leak of ["req_7f3a9c2e1b", "requestId", "/home/chris", "Paranoid", "Radiohead", ".flac"]) {
      expect(messages.join("\n")).not.toContain(leak);
    }
  });

  it("leaves the distro out on Windows and macOS, and a fact it cannot read", () => {
    plugReportContext({
      os: "macos",
      arch: "arm64",
      packaged: true,
      env: {},
      resourcesPath: "/Applications/Parrot.app/Contents/Resources",
      dataDir: "/Users/chris/Library/Application Support/spaceparrot",
      systemVersion: () => "15.2.0",
      language: () => undefined,
      freeMemory: () => GB / 4,
      freeDisk: () => {
        throw new Error("ENOENT");
      },
      readText: (path) => (path.includes("os-release") ? 'NAME="Should not be read"\n' : undefined),
    });
    const sent = prepareReport(sdkEvent()) as Sent;
    console.info(`${SUITE} phase=macos details=${JSON.stringify(sent.contexts?.spacefleet)}`);
    expect(sent.contexts?.spacefleet).toEqual({ arch: "arm64", install: "dmg", os_version: "15.2.0", memory_free: "under 512 MB" });
  });
});

describe(`${SUITE} @req REL-LOG-06[parrot] the window's screen is a route shape with no ids`, () => {
  const LIBRARY: Array<[ReportRoute & { id?: string; path?: string[] }, Parameters<typeof libraryScreenShape>[1], string]> = [
    [{ kind: "home" }, "albums", "home"],
    [{ kind: "library" }, "albums", "library/albums"],
    [{ kind: "library" }, "genres", "library/genres"],
    [{ kind: "album", id: "6f1c2b3a-9d8e-4f00-8a1b-2c3d4e5f6a7b" }, "songs", "library/album"],
    [{ kind: "artist", id: "Radiohead" }, "artists", "library/artist"],
    [{ kind: "genre", path: ["Rock", "Alternative"] }, "genres", "library/genre"],
    [{ kind: "playlists" }, "albums", "playlists"],
    [{ kind: "playlist", id: "0123456789abcdef" }, "albums", "playlists/playlist"],
    [{ kind: "nowPlaying", tab: "lyrics" }, "albums", "now-playing/lyrics"],
    [{ kind: "settings" }, "albums", "settings/general"],
    [{ kind: "settings", section: "account", addProfile: true }, "albums", "settings/account/add-profile"],
  ];
  for (const [route, list, expected] of LIBRARY) {
    it(`${JSON.stringify(route)} → ${expected}, and it is sent`, () => {
      const screen = libraryScreenShape(route, list);
      setReportDetail("screen", screen);
      const sent = prepareReport(sdkEvent()) as Sent;
      console.info(`${SUITE} phase=screen route=${JSON.stringify(route)} shape=${screen} sent=${sent.contexts?.spacefleet?.screen}`);
      expect(screen).toBe(expected);
      expect(sent.contexts?.spacefleet?.screen).toBe(expected);
    });
  }

  it("names sign-in, and setup at its step", () => {
    expect(appScreenShape("sign-in", "language")).toBe("sign-in");
    expect(appScreenShape("setup", "libraryKey")).toBe("setup/library-key");
    expect(appScreenShape("setup", "errorReports")).toBe("setup/error-reports");
  });
});

describe("@req REL-LOG-06[parrot] the window's warning and error lines", () => {
  it("reports each warning and error console line of the window on its own, never info or debug", () => {
    const reported: unknown[] = [];
    setLogReportSink((level, scope, line) => void reported.push([level, scope, line]));
    reportWindowConsole("debug", "trace");
    reportWindowConsole("info", "library ready");
    reportWindowConsole("warning", "[player] waveform load failed");
    reportWindowConsole("error", "[library] sync failed status=503");
    console.info(SUITE, "phase=window-console-reports", JSON.stringify(reported));
    expect(reported).toEqual([
      ["warning", "window", "[player] waveform load failed"],
      ["error", "window", "[library] sync failed status=503"],
    ]);
  });
});

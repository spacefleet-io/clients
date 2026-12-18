/**
 * @test-id error-report-details
 * @level unit
 *
 * REL-LOG-06: an opted-in report carries enough to diagnose it without asking the user anything: the app's last log
 * lines, the screen it was on and a few facts about the device. All of it stays anonymous.
 */
import { afterEach, describe, expect, it } from "vitest";
import {
  createReportTrail,
  REPORT_TRAIL_LINES,
  setReportDetail,
  setReportTrail,
  sizeBucket,
  withReportDetails,
} from "../src/reportDetails";
import { scrubErrorEvent } from "../src/scrub";

const P = "[report-details]";
const APPS = "[badger-desktop,badger-mobile,badger-tv,parrot]";
const at = (iso: string) => () => new Date(iso);

type Crumb = { timestamp: number; level: string; category: string; message: string };
type Sent = { breadcrumbs?: { values: Crumb[] }; contexts?: Record<string, Record<string, unknown>>; exception?: unknown };

const sdkEvent = () => ({
  event_id: "0123456789abcdef0123456789abcdef",
  platform: "javascript",
  level: "error",
  exception: { values: [{ type: "Error", value: "LIBRARY_NOT_READY" }] },
  contexts: { os: { name: "macOS", version: "26.6.2" } },
});

afterEach(() => {
  setReportTrail(undefined);
  for (const key of ["arch", "install", "screen", "job", "model", "memory_free", "language"] as const) setReportDetail(key, undefined);
});

describe(`@req REL-LOG-06${APPS} an opted-in report carries the last log lines`, () => {
  it("attaches the newest lines, oldest first, as the report's log", () => {
    const trail = createReportTrail({ now: at("2026-12-08T10:00:00.000Z") });
    trail.record("info", "library", "sync started");
    trail.record("warn", "library", "sync failed: LIBRARY_NOT_READY after 1200 ms");
    setReportTrail(trail);

    const sent = scrubErrorEvent(withReportDetails(sdkEvent())) as Sent;
    console.info(`${P} phase=trail crumbs=${JSON.stringify(sent.breadcrumbs)}`);
    expect(sent.breadcrumbs?.values).toEqual([
      { timestamp: 1796724000, level: "info", category: "log", message: "[library] sync started" },
      { timestamp: 1796724000, level: "warning", category: "log", message: "[library] sync failed: LIBRARY_NOT_READY after <n> ms" },
    ]);
  });

  it("names the scope once when the line already opens with it", () => {
    const trail = createReportTrail({ now: at("2026-12-08T10:00:00.000Z") });
    trail.record("info", "transcode-default", "[transcode-default] hardware probed");
    trail.record("info", "transcode-default", "[uploads-playback-default] recommendation applied");
    setReportTrail(trail);

    const sent = scrubErrorEvent(withReportDetails(sdkEvent())) as Sent;
    console.info(`${P} phase=scope-once crumbs=${JSON.stringify(sent.breadcrumbs)}`);
    expect(sent.breadcrumbs?.values?.map((crumb) => crumb.message)).toEqual([
      "[transcode-default] hardware probed",
      "[transcode-default] [uploads-playback-default] recommendation applied",
    ]);
  });

  it(`keeps only the newest ${REPORT_TRAIL_LINES} lines`, () => {
    const trail = createReportTrail();
    for (let i = 1; i <= REPORT_TRAIL_LINES + 7; i += 1) trail.record("info", "loop", `step ${i % 900}`);
    setReportTrail(trail);
    const crumbs = (scrubErrorEvent(withReportDetails(sdkEvent())) as Sent).breadcrumbs?.values ?? [];
    expect(crumbs).toHaveLength(REPORT_TRAIL_LINES);
    expect(crumbs[0]?.message).toBe("[loop] step 8");
    expect(crumbs.at(-1)?.message).toBe(`[loop] step ${REPORT_TRAIL_LINES + 7}`);
  });

  it(`keeps ${REPORT_TRAIL_LINES} lines, enough for an app's start and the lines before an error`, () => {
    expect(REPORT_TRAIL_LINES).toBe(100);
  });

  /** @bugfix @regression-proof (#6999: the META-ANON-17 report's warnings had been pushed out by repeated lines) */
  it("keeps a repeated line once with its count, at its latest time", () => {
    let t = Date.parse("2026-12-18T10:00:00.000Z");
    const trail = createReportTrail({ now: () => new Date(t) });
    trail.record("info", "renderer", "show refresh tick");
    t += 1000;
    trail.record("info", "renderer", "library opened");
    for (let i = 0; i < 3; i += 1) {
      t += 1000;
      trail.record("info", "renderer", "show refresh tick");
    }
    setReportTrail(trail);
    const crumbs = (scrubErrorEvent(withReportDetails(sdkEvent())) as Sent).breadcrumbs?.values ?? [];
    console.info(`${P} phase=fold crumbs=${JSON.stringify(crumbs)}`);
    expect(crumbs.map((c) => [c.message, c.timestamp])).toEqual([
      ["[renderer] library opened", 1797588001],
      ["[renderer] show refresh tick (4 times)", 1797588004],
    ]);
  });

  it("drops the logger's level and service fields and the [object …] a logged object leaves, so equal lines fold", () => {
    const trail = createReportTrail();
    trail.record("info", "renderer", "[badger-desktop-renderer] skip markers checked level=info service=badger-desktop-renderer scope=skip");
    trail.record("info", "renderer", "[badger-desktop-renderer] skip markers checked level=info service=badger-desktop-renderer scope=skip");
    trail.record("info", "preload", "[object Object] preload ready");
    trail.record("info", "preload", "[object Object]");
    setReportTrail(trail);
    const crumbs = (scrubErrorEvent(withReportDetails(sdkEvent())) as Sent).breadcrumbs?.values ?? [];
    console.info(`${P} phase=normalize crumbs=${JSON.stringify(crumbs)}`);
    expect(crumbs.map((c) => c.message)).toEqual([
      "[renderer] [badger-desktop-renderer] skip markers checked scope=skip (2 times)",
      "[preload] preload ready",
    ]);
  });

  /** @bugfix @regression-proof (#6999) */
  it("keeps the warnings and errors apart, so a burst of info lines cannot push them out", () => {
    const trail = createReportTrail();
    trail.record("info", "main", "app started version=0.1.185");
    trail.record("warn", "renderer", "tickets lookup refused=53 provenSpent=50 recovered=no");
    for (let i = 1; i <= 150; i += 1) trail.record("info", "loop", `step ${i}`);
    for (let i = 1; i <= 60; i += 1) trail.record("error", "loop", `failure ${i}`);
    setReportTrail(trail);
    const crumbs = (scrubErrorEvent(withReportDetails(sdkEvent())) as Sent).breadcrumbs?.values ?? [];
    const warnings = crumbs.filter((c) => c.level !== "info");
    console.info(`${P} phase=buckets total=${crumbs.length} warnings=${warnings.length} first=${crumbs[0]?.message}`);
    expect(crumbs).toHaveLength(REPORT_TRAIL_LINES);
    expect(warnings).toHaveLength(40);
    expect(warnings[0]?.message).toBe("[loop] failure 21");
    expect(crumbs.filter((c) => c.level === "info").at(-1)?.message).toBe("[loop] step 150");
    // Oldest first across both kinds: the info lines kept come before the errors logged after them.
    expect(crumbs.at(-1)?.message).toBe("[loop] failure 60");
    expect(crumbs[0]?.message).toBe("[loop] step 91");
  });

  it("keeps a lone early warning even after many info lines", () => {
    const trail = createReportTrail();
    trail.record("warn", "renderer", "tickets lookup refused=53 provenSpent=50 recovered=no");
    for (let i = 1; i <= 300; i += 1) trail.record("info", "loop", `step ${i}`);
    setReportTrail(trail);
    const crumbs = (scrubErrorEvent(withReportDetails(sdkEvent())) as Sent).breadcrumbs?.values ?? [];
    expect(crumbs).toHaveLength(REPORT_TRAIL_LINES);
    expect(crumbs[0]?.message).toBe("[renderer] tickets lookup refused=53 provenSpent=50 recovered=no");
    expect(crumbs[1]?.message).toBe("[loop] step 202");
  });

  it("never carries a request id, a title, a path, an address or an account", () => {
    const trail = createReportTrail();
    trail.record("warn", "api", "call failed status=503 code=UNAVAILABLE requestId=req_7Hq2LmZpX9");
    trail.record("warn", "api", "call failed x-request-id: 4f1e2d3c-1111-2222-3333-444455556666");
    trail.record("info", "player", "playing 'Hybrid Theory' from /home/chris/Music/Linkin Park/Numb.flac");
    trail.record("error", "net", "GET https://api.spacefleet.io/v1/media?token=abc failed for chris@example.com at 192.168.0.20");
    trail.record("info", "Chris Laptop", "ready");
    setReportTrail(trail);

    const sent = scrubErrorEvent(withReportDetails(sdkEvent())) as Sent;
    const json = JSON.stringify(sent.breadcrumbs);
    console.info(`${P} phase=anonymous crumbs=${json}`);
    for (const leaked of ["req_7Hq2LmZpX9", "4f1e2d3c", "Hybrid Theory", "Linkin", "Numb", "/home/chris", "api.spacefleet.io", "token=abc", "chris@example.com", "192.168.0.20", "Chris Laptop"]) {
      expect(json, `leaked ${leaked}`).not.toContain(leaked);
    }
    expect(json).toContain("status=503 code=UNAVAILABLE");
  });

  it("drops breadcrumbs the SDK made itself, and scrubs a log line again on the way out", () => {
    const event = {
      ...sdkEvent(),
      breadcrumbs: [
        { category: "navigation", message: "to /library/movies/Heat", timestamp: 1 },
        { category: "log", level: "error", message: "open /home/chris/Heat.mkv failed", timestamp: 2, data: { title: "Heat" } },
      ],
    };
    const sent = scrubErrorEvent<object>(event) as Sent;
    console.info(`${P} phase=sdk-crumbs crumbs=${JSON.stringify(sent.breadcrumbs)}`);
    expect(sent.breadcrumbs?.values).toEqual([{ timestamp: 2, level: "error", category: "log", message: "open <path>" }]);
  });

  it("sends no log while no trail is plugged in", () => {
    expect((scrubErrorEvent(withReportDetails(sdkEvent())) as Sent).breadcrumbs).toBeUndefined();
  });
});

describe(`@req REL-LOG-06${APPS} an opted-in report says where the user was and what device it ran on`, () => {
  it("adds the screen and the device facts, computed when the report is made", () => {
    let free = 700 * 1024 ** 2;
    setReportDetail("screen", "library/details");
    setReportDetail("arch", "arm64");
    setReportDetail("install", "appimage");
    setReportDetail("model", "Pixel 8 Pro");
    setReportDetail("memory_free", () => sizeBucket(free));
    free = 3 * 1024 ** 3;

    const sent = scrubErrorEvent(withReportDetails(sdkEvent())) as Sent;
    console.info(`${P} phase=context contexts=${JSON.stringify(sent.contexts)}`);
    expect(sent.contexts).toEqual({
      os: { name: "macOS", version: "26.6.2" },
      spacefleet: { screen: "library/details", arch: "arm64", install: "appimage", model: "Pixel 8 Pro", memory_free: "under 4 GB" },
    });
  });

  it("keeps what an earlier process already set (a window's screen survives the main process adding its own facts)", () => {
    setReportDetail("screen", "settings");
    setReportDetail("arch", "x64");
    const fromWindow = { ...sdkEvent(), contexts: { spacefleet: { screen: "player" } } };
    const sent = scrubErrorEvent(withReportDetails(fromWindow)) as Sent;
    expect(sent.contexts?.spacefleet).toEqual({ screen: "player", arch: "x64" });
  });

  it("drops a value shaped like a path, an id or free text, and any key it does not know", () => {
    const event = {
      ...sdkEvent(),
      contexts: {
        spacefleet: {
          screen: "/home/chris/Videos",
          model: "Chris's phone",
          job: "upload 4f1e2d3c-1111-2222-3333-444455556666",
          language: "fr",
          title: "Numb",
        },
      },
    };
    const sent = scrubErrorEvent(event) as Sent;
    console.info(`${P} phase=context-scrub contexts=${JSON.stringify(sent.contexts)}`);
    expect(sent.contexts?.spacefleet).toEqual({ language: "fr" });
  });

  it("keeps the digits of a fact the system reports, and still drops a screen or job holding a long number", () => {
    const event = {
      ...sdkEvent(),
      contexts: { spacefleet: { model: "samsung SM-G9910", ffmpeg: "7.1-20241010", screen: "movie/12345", job: "scan 20481" } },
    };
    const sent = scrubErrorEvent(event) as Sent;
    console.info(`${P} phase=system-facts contexts=${JSON.stringify(sent.contexts)}`);
    expect(sent.contexts?.spacefleet).toEqual({ model: "samsung SM-G9910", ffmpeg: "7.1-20241010" });
  });

  it("buckets free memory and disk so no exact size travels", () => {
    expect(sizeBucket(100 * 1024 ** 2)).toBe("under 512 MB");
    expect(sizeBucket(900 * 1024 ** 2)).toBe("under 1 GB");
    expect(sizeBucket(5 * 1024 ** 3)).toBe("under 8 GB");
    expect(sizeBucket(40 * 1024 ** 3)).toBe("over 32 GB");
    expect(sizeBucket(Number.NaN)).toBeUndefined();
  });

  it("a fact whose reader throws is left out, the report still goes", () => {
    setReportDetail("memory_free", () => {
      throw new Error("no statfs");
    });
    const sent = scrubErrorEvent(withReportDetails(sdkEvent())) as Sent;
    expect(sent.exception).toBeDefined();
    expect(sent.contexts?.spacefleet).toBeUndefined();
  });
});

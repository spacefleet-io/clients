/**
 * @test-id SHARED-SCREEN-FALLBACK-001
 * @level unit
 * @bugfix @regression-proof
 * @req UX-CRASH-02[badger-desktop] @req UX-CRASH-03[badger-desktop]
 * @why Chris 2026-12-17 (chat): Badger desktop 0.1.185 reopened a deleted title at launch and showed only the top bar,
 *   with no message, no way out and nothing reported. "the user should never be presented with an empty screen…
 *   That should always trigger an error that gets to the server. But for the user they get back to the previous
 *   screen … And if that isn't available then up the breadcrumb path". Checks the platform-neutral parts every app
 *   shares: where a user is sent (previous, parent, Home; never a screen just reported blank; a second fallback goes
 *   straight Home; no loop when Home is blank), and the watchdog that waits for a screen to settle, ignores loading,
 *   reports each blank route shape once with a line the report scrubber keeps, and moves the user. Main's review
 *   2026-12-17: a screen busy with nothing else on it for 60 s (an endless spinner) is the same dead end and is
 *   reported and left too; an open dialog never counts, however long.
 */
import { describe, expect, it } from "vitest";
import { scrubLogLine } from "../../error-report/src/reportDetails";
import {
  blankScreenLine,
  chooseScreenFallback,
  createScreenWatchdog,
  SCREEN_STUCK_MS,
  stuckLoadingLine,
  type BlankScreen,
  type ScreenFallback,
  type ScreenProbe,
} from "../src/screenFallback";

const ID = "SHARED-SCREEN-FALLBACK-001";
const log = (step: string, detail?: unknown) => console.info(`[${ID}] ${step}`, JSON.stringify(detail ?? null));

const shapeOf = (path: string) => (/^\/media\/[^/]+$/.test(path) ? "media/details" : path.replace(/^\/+/, "") || "other");
const parentOf = (path: string) => (shapeOf(path) === "media/details" ? "/media-library" : path === "/home" ? null : "/home");
const routes = { shapeOf, parentOf, home: "/home" };

describe("chooseScreenFallback (UX-CRASH-02, UX-CRASH-03)", () => {
  it("goes back to the previous screen when there is one", () => {
    const choice = chooseScreenFallback({ ...routes, current: "/media/gone-1", previous: "/playlists" });
    log("previous", choice);
    expect(choice).toEqual({ path: "/playlists", kind: "previous" });
  });

  it("goes up the route path when nothing is behind: a title goes to the Library, any other screen Home", () => {
    const title = chooseScreenFallback({ ...routes, current: "/media/gone-1", previous: null });
    const settings = chooseScreenFallback({ ...routes, current: "/settings" });
    log("parent", { title, settings });
    expect(title).toEqual({ path: "/media-library", kind: "parent" });
    expect(settings).toEqual({ path: "/home", kind: "home" });
  });

  it("never sends the user to a screen just reported blank, nor back to the same screen", () => {
    const avoid = new Set(["playlists", "media-library"]);
    const choice = chooseScreenFallback({ ...routes, current: "/media/gone-1", previous: "/playlists", avoidShapes: avoid });
    const same = chooseScreenFallback({ ...routes, current: "/settings", previous: "/settings" });
    log("avoid", { choice, same });
    expect(choice).toEqual({ path: "/home", kind: "home" });
    expect(same).toEqual({ path: "/home", kind: "home" });
  });

  it("goes straight Home when asked (a second fallback), and nowhere when Home itself is the blank one", () => {
    const homeOnly = chooseScreenFallback({ ...routes, current: "/media-library", previous: "/playlists", homeOnly: true });
    const stuck = chooseScreenFallback({ ...routes, current: "/home", previous: "/settings", homeOnly: true });
    const homeBlank = chooseScreenFallback({ ...routes, current: "/settings", avoidShapes: new Set(["home"]) });
    log("home only", { homeOnly, stuck, homeBlank });
    expect(homeOnly).toEqual({ path: "/home", kind: "home" });
    expect(stuck).toBeNull();
    expect(homeBlank).toBeNull();
  });
});

describe("blankScreenLine (REL-LOG-06)", () => {
  it("names the route shape in a form the report scrubber keeps, never an id or a path", () => {
    const line = blankScreenLine("media/details", true);
    const scrubbed = scrubLogLine(line);
    log("line", { line, scrubbed });
    expect(line).toBe("blank screen route=media-details restored=true");
    expect(scrubbed).toBe(line);
  });

  it("the stuck-loading line is as safe, and distinct", () => {
    const line = stuckLoadingLine("media-library/add", false);
    log("stuck line", { line, scrubbed: scrubLogLine(line) });
    expect(line).toBe("stuck loading route=media-library-add restored=false");
    expect(scrubLogLine(line)).toBe(line);
  });
});

/** A manual clock: the watchdog's checks run only when the test says time has passed. */
const harness = (probeOf: (path: string) => ScreenProbe) => {
  let now = 0;
  let timers: { at: number; fn: () => void; id: number }[] = [];
  let nextId = 0;
  let path = "";
  const reports: BlankScreen[] = [];
  const leaves: { fallback: ScreenFallback | null; blank: BlankScreen }[] = [];
  const watchdog = createScreenWatchdog({
    ...routes,
    settleMs: 5000,
    probe: () => probeOf(path),
    report: (blank) => reports.push(blank),
    leave: (fallback, blank) => {
      leaves.push({ fallback, blank });
      // The app navigates; the router then tells the watchdog the new route.
      if (fallback) go(fallback.path);
    },
    schedule: (fn, ms) => {
      const id = nextId++;
      timers.push({ at: now + ms, fn, id });
      return () => {
        timers = timers.filter((timer) => timer.id !== id);
      };
    },
  });
  const go = (next: string, restored = false) => {
    path = next;
    watchdog.route(next, { restored });
  };
  const advance = (ms: number) => {
    const until = now + ms;
    for (;;) {
      const due = timers.filter((timer) => timer.at <= until).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      timers = timers.filter((timer) => timer.id !== due.id);
      now = due.at;
      due.fn();
    }
    now = until;
  };
  return { go, advance, reports, leaves, watchdog, path: () => path };
};

describe("createScreenWatchdog (UX-CRASH-03)", () => {
  it("reports a settled blank screen once, with its shape and whether it was reopened at launch, and moves the user", () => {
    const h = harness((path) => (path.startsWith("/media/") ? "blank" : "content"));
    h.go("/media/gone-1", true);
    h.advance(4999);
    log("before settle", { reports: h.reports.length });
    expect(h.reports).toHaveLength(0);
    h.advance(1);
    log("after settle", { reports: h.reports, leaves: h.leaves, path: h.path() });
    expect(h.reports).toEqual([{ shape: "media/details", restored: true, reason: "blank", line: "blank screen route=media-details restored=true" }]);
    expect(h.leaves[0]?.fallback).toEqual({ path: "/media-library", kind: "parent" });
    expect(h.path()).toBe("/media-library");
  });

  it("never counts a screen that is still loading, and checks again later", () => {
    let loading = true;
    const h = harness(() => (loading ? "loading" : "blank"));
    h.go("/settings");
    h.advance(30_000);
    log("while loading", { reports: h.reports.length });
    expect(h.reports).toHaveLength(0);
    loading = false;
    h.advance(5000);
    log("after loading", { reports: h.reports.length, path: h.path() });
    expect(h.reports).toHaveLength(1);
    expect(h.path()).toBe("/home");
  });

  it("a screen with content is left alone, and a route left before it settled is never checked", () => {
    const h = harness((path) => (path === "/playlists" ? "blank" : "content"));
    h.go("/home");
    h.go("/playlists");
    h.advance(1000);
    h.go("/settings");
    h.advance(60_000);
    log("quick navigation", { reports: h.reports.length, leaves: h.leaves.length });
    expect(h.reports).toHaveLength(0);
    expect(h.leaves).toHaveLength(0);
  });

  it("reports each route shape once per run, but still moves the user every time", () => {
    const h = harness((path) => (path.startsWith("/media/") ? "blank" : "content"));
    h.go("/media-library");
    h.go("/media/a");
    h.advance(5000);
    h.go("/media/b");
    h.advance(5000);
    log("twice", { reports: h.reports.length, leaves: h.leaves.map((l) => l.fallback) });
    expect(h.reports).toHaveLength(1);
    expect(h.leaves).toHaveLength(2);
    expect(h.path()).toBe("/media-library");
  });

  it("a second fallback in a row goes straight Home, and a blank Home stops there without a loop", () => {
    const h = harness((path) => (path === "/home" || path === "/media-library" ? "blank" : path.startsWith("/media/") ? "blank" : "content"));
    h.go("/media/gone-1", true);
    h.advance(5000);
    log("first fallback", { path: h.path() });
    expect(h.path()).toBe("/media-library");
    h.advance(5000);
    log("second fallback", { path: h.path(), leaves: h.leaves.map((l) => l.fallback) });
    expect(h.leaves[1]?.fallback).toEqual({ path: "/home", kind: "home" });
    h.advance(5000);
    log("home blank", { path: h.path(), leaves: h.leaves.map((l) => l.fallback), reports: h.reports.map((r) => r.shape) });
    expect(h.leaves[2]?.fallback).toBeNull();
    expect(h.reports.map((r) => r.shape)).toEqual(["media/details", "media-library", "home"]);
    h.advance(60_000);
    expect(h.leaves).toHaveLength(3);
  });

  it("the bug's other shape: a screen busy with nothing else for 60 s straight is reported as stuck and left", () => {
    expect(SCREEN_STUCK_MS).toBe(60_000);
    const h = harness((path) => (path.startsWith("/media/") ? "loading" : "content"));
    h.go("/media/gone-1", true);
    h.advance(59_999);
    log("stuck: before 60 s", { reports: h.reports.length, path: h.path() });
    expect(h.reports).toHaveLength(0);
    expect(h.path()).toBe("/media/gone-1");
    h.advance(1);
    log("stuck: at 60 s", { reports: h.reports, leaves: h.leaves.map((l) => l.fallback), path: h.path() });
    expect(h.reports).toEqual([{ shape: "media/details", restored: true, reason: "stuck-loading", line: "stuck loading route=media-details restored=true" }]);
    expect(h.leaves[0]?.fallback).toEqual({ path: "/media-library", kind: "parent" });
    expect(h.path()).toBe("/media-library");
  });

  it("a stuck shape is reported once per run, and the user still leaves every time", () => {
    const h = harness((path) => (path.startsWith("/media/") ? "loading" : "content"));
    h.go("/media-library");
    h.go("/media/a");
    h.advance(60_000);
    h.go("/media/b");
    h.advance(60_000);
    log("stuck twice", { reports: h.reports.length, leaves: h.leaves.length, path: h.path() });
    expect(h.reports).toHaveLength(1);
    expect(h.leaves).toHaveLength(2);
    expect(h.path()).toBe("/media-library");
  });

  it("an open dialog never counts, however long, and restarts the 60 s", () => {
    let seen: ScreenProbe = "dialog";
    const h = harness((path) => (path === "/settings" ? seen : "content"));
    h.go("/settings");
    h.advance(300_000);
    log("dialog: 5 min", { reports: h.reports.length });
    expect(h.reports).toHaveLength(0);
    seen = "loading";
    h.advance(50_000);
    seen = "dialog";
    h.advance(20_000);
    seen = "loading";
    h.advance(50_000);
    log("dialog: busy 50 s, dialog, busy 50 s", { reports: h.reports.length });
    expect(h.reports).toHaveLength(0);
    h.advance(10_000);
    log("dialog: busy 60 s straight", { reports: h.reports });
    expect(h.reports.map((r) => r.reason)).toEqual(["stuck-loading"]);
  });

  it("a screen that shows content while busy is done, never stuck", () => {
    const h = harness(() => "content");
    h.go("/media-library/add");
    h.advance(600_000);
    expect(h.reports).toHaveLength(0);
    expect(h.leaves).toHaveLength(0);
  });

  it("stops checking once disposed", () => {
    const h = harness(() => "blank");
    h.go("/settings");
    h.watchdog.dispose();
    h.advance(60_000);
    expect(h.reports).toHaveLength(0);
  });
});

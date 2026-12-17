// @vitest-environment jsdom
/**
 * @test-id UI-SCREEN-FALLBACK-001
 * @level component
 * @why Chris 2026-12-17 (chat, #6909): no user is ever left on a blank screen. The web apps share the standard answers
 *   to a blank screen (ERROR line, notice, fallback) and to a screen whose subject is gone (INFO, notice, leave once),
 *   and the two Parrot apps share one path for each of their screens.
 */
import * as React from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLeaveGoneScreen, useScreenFallback } from "../src/screen-watchdog";
import { parrotParentScreen, parrotScreenOfPath, parrotScreenPath, parrotScreenShape, type ParrotScreen } from "../src/parrot/screen-routes";

const ID = "UI-SCREEN-FALLBACK-001";
const log = (step: string, detail?: unknown) => console.info(`[${ID}] ${step}`, JSON.stringify(detail ?? null));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("useScreenFallback", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function Screen({ path, notice, go }: { path: string; notice: () => void; go: (path: string) => void }) {
    const rootRef = React.useRef<HTMLDivElement>(null);
    useScreenFallback({ rootRef, path, shapeOf: parrotScreenShape, parentOf: parrotParentScreen, home: "/home", notice, go });
    return (
      <div ref={rootRef}>
        <header data-screen-chrome>Bar</header>
      </div>
    );
  }

  it("logs the blank line at ERROR (shape only), shows the notice, then goes to the parent screen", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const notice = vi.fn();
    const go = vi.fn();
    render(<Screen path="/library/album/Secret%20Album" notice={notice} go={go} />);
    act(() => vi.advanceTimersByTime(5000));
    log("after settle", { error: error.mock.calls, notice: notice.mock.calls.length, go: go.mock.calls });
    expect(error).toHaveBeenCalledWith("[screen] blank screen route=library-album restored=false");
    expect(JSON.stringify(error.mock.calls)).not.toContain("Secret");
    expect(notice).toHaveBeenCalledTimes(1);
    expect(go).toHaveBeenCalledWith("/library/albums");
  });
});

describe("useLeaveGoneScreen", () => {
  function Gone({ gone, path, notice, leave }: { gone: boolean; path: string; notice: () => void; leave: () => void }) {
    useLeaveGoneScreen({ gone, path, shape: parrotScreenShape(path), notice, leave });
    return <p>page</p>;
  }

  it("leaves once per path, even under StrictMode, logging at INFO only", () => {
    const info = vi.spyOn(console, "info");
    const error = vi.spyOn(console, "error");
    const notice = vi.fn();
    const leave = vi.fn();
    const view = render(
      <React.StrictMode>
        <Gone gone={false} path="/library/album/a" notice={notice} leave={leave} />
      </React.StrictMode>,
    );
    log("loading: not gone yet", { leave: leave.mock.calls.length });
    expect(leave).not.toHaveBeenCalled();
    view.rerender(
      <React.StrictMode>
        <Gone gone path="/library/album/a" notice={notice} leave={leave} />
      </React.StrictMode>,
    );
    view.rerender(
      <React.StrictMode>
        <Gone gone path="/library/album/a" notice={notice} leave={leave} />
      </React.StrictMode>,
    );
    log("gone", { notice: notice.mock.calls.length, leave: leave.mock.calls.length });
    expect(notice).toHaveBeenCalledTimes(1);
    expect(leave).toHaveBeenCalledTimes(1);
    expect(info).toHaveBeenCalledWith("[screen] the screen's subject is gone; leaving", { shape: "library/album" });
    expect(error).not.toHaveBeenCalled();
  });
});

describe("parrot screen paths", () => {
  const screens: ParrotScreen[] = [
    { kind: "home" },
    { kind: "library", list: "genres" },
    { kind: "playlists" },
    { kind: "album", id: "a/b c" },
    { kind: "artist", id: "x" },
    { kind: "playlist", id: "liked" },
    { kind: "genre", path: ["Rock", "Hard/Heavy"] },
    { kind: "nowPlaying", tab: "queue" },
    { kind: "settings" },
    { kind: "settings", section: "account", addProfile: true },
  ];

  it("round-trips every screen; shapes never carry an id or a genre", () => {
    const rows = screens.map((screen) => {
      const path = parrotScreenPath(screen);
      return { path, back: parrotScreenOfPath(path), shape: parrotScreenShape(path), parent: parrotParentScreen(path) };
    });
    log("rows", rows);
    expect(rows.map((row) => row.back)).toEqual(screens);
    expect(rows.map((row) => row.shape)).toEqual([
      "home",
      "library/genres",
      "playlists",
      "library/album",
      "library/artist",
      "playlists/playlist",
      "library/genre",
      "now-playing/queue",
      "settings",
      "settings/account/add-profile",
    ]);
    expect(rows.map((row) => row.parent)).toEqual([
      null,
      "/home",
      "/home",
      "/library/albums",
      "/library/artists",
      "/playlists",
      "/library/genres",
      "/home",
      "/home",
      "/home",
    ]);
    expect(parrotScreenOfPath("/nowhere")).toBeNull();
  });
});

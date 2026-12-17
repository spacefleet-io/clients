// @vitest-environment jsdom
/**
 * @test-id UI-SCREEN-WATCHDOG-001
 * @level component
 * @bugfix @regression-proof
 * @req UX-CRASH-03[badger-desktop]
 * @why Chris 2026-12-17 (chat): Badger desktop showed only its top bar over the starfield after reopening a deleted
 *   title, with nothing reported. "the user should never be presented with an empty screen… That should always
 *   trigger an error that gets to the server." The web apps' probe and hook: a screen whose content area holds no
 *   visible text, picture or control once it settled is blank (the top bar never counts; a loading screen, an open
 *   dialog or an explicit empty state with words never do), is reported once per route shape and left. Main's review
 *   2026-12-17: a spinner with nothing else on the screen is the same dead end once it lasts 60 s, so the probe tells
 *   "busy and nothing else" (`loading`) from "busy but showing something" (`content`) and from "a dialog is open"
 *   (`dialog`, never counts).
 */
import * as React from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { probeScreenContent, useScreenWatchdog } from "../src/screen-watchdog";
import type { BlankScreen, ScreenFallback } from "@space/shared/screenFallback";

const ID = "UI-SCREEN-WATCHDOG-001";
const log = (step: string, detail?: unknown) => console.info(`[${ID}] ${step}`, JSON.stringify(detail ?? null));

const mount = (html: string) => {
  const root = document.createElement("div");
  root.innerHTML = html;
  document.body.appendChild(root);
  return root;
};

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("probeScreenContent", () => {
  it("the bug: only the top bar over an empty content area is blank", () => {
    const root = mount(`<div><header data-screen-chrome><a href="/home">Home</a><button>Account</button></header><div class="min-h-screen"></div></div>`);
    const seen = probeScreenContent(root);
    log("top bar only", seen);
    expect(seen).toBe("blank");
  });

  it("text, a picture or a control in the content area is content; an explicit empty state with words counts", () => {
    const text = probeScreenContent(mount(`<header data-screen-chrome>Bar</header><main><p>Your library is empty.</p></main>`));
    const picture = probeScreenContent(mount(`<main><img src="poster.jpg" alt=""></main>`));
    const control = probeScreenContent(mount(`<main><button aria-label="Play"></button></main>`));
    log("content", { text, picture, control });
    expect([text, picture, control]).toEqual(["content", "content", "content"]);
  });

  it("hidden things never count as content", () => {
    const seen = probeScreenContent(
      mount(
        `<main><p hidden>hidden</p><p aria-hidden="true">decor</p><span class="sr-only">screen reader</span>` +
          `<div style="display:none"><button>x</button></div><div style="visibility:hidden">y</div><div inert><a href="/x">z</a></div><p>   </p></main>`,
      ),
    );
    log("hidden", seen);
    expect(seen).toBe("blank");
  });

  it("busy with nothing else on the screen is loading, never blank; a spinner's own label is part of the spinner", () => {
    const busy = probeScreenContent(mount(`<main><div aria-busy="true"></div></main>`));
    const progress = probeScreenContent(mount(`<main><div role="progressbar"></div></main>`));
    const marked = probeScreenContent(mount(`<main><div data-loading><span>Loading…</span></div></main>`));
    log("loading", { busy, progress, marked });
    expect([busy, progress, marked]).toEqual(["loading", "loading", "loading"]);
  });

  it("busy but showing something else is content (an upload page with its progress bar and its words)", () => {
    const seen = probeScreenContent(mount(`<main><h1>Add to library</h1><div role="progressbar" aria-valuenow="40"></div></main>`));
    const pressable = probeScreenContent(mount(`<main><ul aria-busy="true"><li><button>Play</button></li></ul></main>`));
    log("busy with content", { seen, pressable });
    expect([seen, pressable]).toEqual(["content", "content"]);
  });

  it("an open dialog anywhere on the page is its own state, whatever is under it", () => {
    const root = mount(`<main><div aria-busy="true"></div></main>`);
    const portal = mount(`<div role="dialog">Loading…</div>`);
    const dialog = probeScreenContent(root);
    portal.remove();
    log("dialog", dialog);
    expect(dialog).toBe("dialog");
  });
});

describe("useScreenWatchdog", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const shapeOf = (path: string) => (path.startsWith("/media/") ? "media/details" : path.slice(1));
  const parentOf = (path: string) => (path.startsWith("/media/") ? "/media-library" : path === "/home" ? null : "/home");

  function Screen({
    path,
    empty,
    spinner = false,
    onBlank,
    onLeave,
  }: {
    path: string;
    empty: boolean;
    spinner?: boolean;
    onBlank: (b: BlankScreen) => void;
    onLeave: (f: ScreenFallback | null, b: BlankScreen) => void;
  }) {
    const rootRef = React.useRef<HTMLDivElement>(null);
    useScreenWatchdog({ rootRef, path, restored: path === "/media/gone-1", shapeOf, parentOf, home: "/home", onBlank, onLeave });
    return (
      <div ref={rootRef}>
        <header data-screen-chrome>
          <a href="/home">Home</a>
        </header>
        {empty ? null : <p>A screen</p>}
        {spinner ? <div aria-busy="true" data-loading="screen" /> : null}
      </div>
    );
  }

  it("reports a blank screen once it settled and leaves it for the parent screen", () => {
    const onBlank = vi.fn();
    const onLeave = vi.fn();
    render(<Screen path="/media/gone-1" empty onBlank={onBlank} onLeave={onLeave} />);
    act(() => vi.advanceTimersByTime(4999));
    log("before settle", { blank: onBlank.mock.calls.length });
    expect(onBlank).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    log("after settle", { blank: onBlank.mock.calls, leave: onLeave.mock.calls });
    expect(onBlank).toHaveBeenCalledWith({ shape: "media/details", restored: true, reason: "blank", line: "blank screen route=media-details restored=true" });
    expect(onLeave).toHaveBeenCalledWith({ path: "/media-library", kind: "parent" }, expect.objectContaining({ shape: "media/details" }));
  });

  it("a spinner alone for 60 s is reported as stuck loading and left", () => {
    const onBlank = vi.fn();
    const onLeave = vi.fn();
    render(<Screen path="/media/gone-1" empty spinner onBlank={onBlank} onLeave={onLeave} />);
    act(() => vi.advanceTimersByTime(59_999));
    log("spinner: before 60 s", { blank: onBlank.mock.calls.length });
    expect(onBlank).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    log("spinner: at 60 s", { blank: onBlank.mock.calls, leave: onLeave.mock.calls });
    expect(onBlank).toHaveBeenCalledWith({ shape: "media/details", restored: true, reason: "stuck-loading", line: "stuck loading route=media-details restored=true" });
    expect(onLeave).toHaveBeenCalledWith({ path: "/media-library", kind: "parent" }, expect.objectContaining({ reason: "stuck-loading" }));
  });

  it("a screen with content is never reported", () => {
    const onBlank = vi.fn();
    const onLeave = vi.fn();
    render(<Screen path="/home" empty={false} onBlank={onBlank} onLeave={onLeave} />);
    act(() => vi.advanceTimersByTime(60_000));
    log("content", { blank: onBlank.mock.calls.length });
    expect(onBlank).not.toHaveBeenCalled();
    expect(onLeave).not.toHaveBeenCalled();
  });
});

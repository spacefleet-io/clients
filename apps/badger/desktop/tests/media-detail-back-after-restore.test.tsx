// @vitest-environment jsdom
/**
 * @test-id DESKTOP-MEDIA-DETAIL-BACK-AFTER-RESTORE-001
 * @level unit
 * @bugfix @regression-proof @req LIB-DETAIL-05
 * @why 2026-12-08 (Chris, Badger 0.1.139 on Linux): with "The Odyssey"'s detail page open right after launch,
 *      "← Library" did nothing. On launch the app reopens the last page with a replacing redirect
 *      (`<Navigate replace>` in AuthenticatedApp), so the detail page is the only entry of the window's history but its
 *      location key is no longer "default". The back link took it for a page opened from somewhere and went back one
 *      entry, which does not exist.
 * @covers apps/badger/desktop/src/renderer/src/lib/mediaDetailHistory.ts
 */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Navigate, Route, Routes, useLocation, useSearchParams } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRouter } from "../src/renderer/src/lib/AppRouter";
import { useMediaDetailHistory } from "../src/renderer/src/lib/mediaDetailHistory";
import { mediaDetailPath } from "../src/renderer/src/lib/mediaDetailRoute";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const TAG = "[DESKTOP-MEDIA-DETAIL-BACK-AFTER-RESTORE-001]";

function LocationProbe() {
  const location = useLocation();
  return <span data-testid="url">{`${location.pathname}${location.search}`}</span>;
}

/** What AuthenticatedApp does on launch: the first page rendered redirects (replace) to the last route it remembers. */
function RestoreLastRoute({ to }: { to: string }) {
  return <Navigate replace to={to} />;
}

/** The Library opens a title the way the real page does: push `?media=<id>`, then redirect (replace) to the page. */
function Library() {
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedId = searchParams.get("media");
  return (
    <div data-testid="library">
      <button data-testid="open-film" onClick={() => setSearchParams({ media: "the-odyssey" })}>
        film
      </button>
      {selectedId ? <Navigate replace to={mediaDetailPath(selectedId, searchParams)} /> : null}
    </div>
  );
}

function DetailPage() {
  const { back } = useMediaDetailHistory();
  return (
    <div data-testid="detail">
      <button data-testid="back-link" onClick={back}>
        ← Library
      </button>
    </div>
  );
}

describe("media detail page: the back link works on a page restored at launch", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    // A fresh window history for each case: one entry, no router state, like a window that just loaded.
    window.history.replaceState(null, "", "/");
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const text = (testId: string) => container.querySelector(`[data-testid="${testId}"]`)?.textContent ?? null;
  const has = (testId: string) => container.querySelector(`[data-testid="${testId}"]`) !== null;
  const dump = (label: string) =>
    console.info(
      `${TAG} ${label}: url=${text("url")} window=${window.location.pathname}${window.location.search} ` +
        `historyLength=${window.history.length} historyState=${JSON.stringify(window.history.state)}`
    );

  const click = (testId: string) => {
    const el = container.querySelector(`[data-testid="${testId}"]`) as HTMLButtonElement | null;
    if (!el) {
      dump(`missing ${testId}`);
      throw new Error(`${TAG} no element ${testId}`);
    }
    act(() => {
      el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    dump(`clicked ${testId}`);
  };

  /** Going back through the window history lands asynchronously (popstate); wait for the URL to settle. */
  const waitForUrl = async (expected: string) => {
    for (let i = 0; i < 40 && text("url") !== expected; i += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
    dump(`waited for ${expected}`);
  };

  const mount = (restoreTo: string | null) => {
    act(() => {
      root.render(
        <AppRouter>
          <LocationProbe />
          <Routes>
            <Route path="/" element={restoreTo ? <RestoreLastRoute to={restoreTo} /> : <Navigate replace to="/media-library" />} />
            <Route path="/media-library" element={<Library />} />
            <Route path="/media/:id" element={<DetailPage />} />
          </Routes>
        </AppRouter>
      );
    });
    dump(`mounted, restore=${restoreTo}`);
  };

  it("a detail page reopened at launch: ← Library shows the library", async () => {
    mount("/media/the-odyssey");
    expect(text("url")).toBe("/media/the-odyssey");
    click("back-link");
    await waitForUrl("/media-library");
    expect(text("url")).toBe("/media-library");
    expect(has("library")).toBe(true);
    expect(has("detail")).toBe(false);
  });

  it("a detail page opened from the Library still goes back to it", async () => {
    mount(null);
    expect(text("url")).toBe("/media-library");
    click("open-film");
    expect(text("url")).toBe("/media/the-odyssey");
    click("back-link");
    await waitForUrl("/media-library");
    expect(text("url")).toBe("/media-library");
    expect(has("library")).toBe(true);
    // Went back rather than forward: the window has no extra entry on top of the library.
    expect(window.history.state?.idx).toBe(0);
  });
});

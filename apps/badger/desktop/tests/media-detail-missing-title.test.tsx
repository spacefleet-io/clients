// @vitest-environment jsdom
/**
 * @test-id DESKTOP-MEDIA-DETAIL-MISSING-TITLE-001
 * @level unit
 * @bugfix @regression-proof
 * @req UX-CRASH-02[badger-desktop]
 * @why 2026-12-17 (Chris, Badger desktop 0.1.185, #6909): the app relaunched onto its stored route `/media/<id>` for a
 *      title deleted from the library. The detail page waited for details that never came and drew nothing under the
 *      top bar: no message, no way out. "The issue is that the issue isn't being handled and the user is left on a
 *      blank screen with no actions available, no error message, nothing." A title that is gone is a handled state:
 *      the page says so, takes the user back (or up to the Library when nothing is behind) and forgets the stored
 *      route so the next launch does not reopen it.
 * @covers apps/badger/desktop/src/renderer/src/pages/MediaDetail.tsx
 */
import React, { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LAST_AUTHENTICATED_ROUTE_KEY } from "../src/shared/sessionKeys";
import { AppRouter } from "../src/renderer/src/lib/AppRouter";
import MediaDetail from "../src/renderer/src/pages/MediaDetail";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const TAG = "[DESKTOP-MEDIA-DETAIL-MISSING-TITLE-001]";

const h = vi.hoisted(() => ({
  toastInfo: [] as unknown[],
  logged: [] as { level: string; fields: unknown; msg?: unknown }[],
}));

vi.mock("@space/ui", () => ({
  toast: Object.assign(() => undefined, {
    info: (message: unknown) => {
      h.toastInfo.push(message);
    },
    error: () => undefined,
    success: () => undefined,
  }),
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@/components/TopNav", () => ({ default: () => <header data-screen-chrome>top bar</header> }));
vi.mock("@/lib/sessionMirror", () => ({ persistSessionToMain: async () => undefined }));
vi.mock("@/logger", () => {
  const at = (level: string) => (fields: unknown, msg?: unknown) => {
    h.logged.push({ level, fields, msg });
  };
  const log = { info: at("info"), warn: at("warn"), error: at("error"), debug: at("debug") };
  return { rendererLogger: { child: () => log, ...log } };
});
/** The real dialog needs the whole library; this one finds titles whose id starts with "gone" missing, like it. */
vi.mock("@/components/MediaDetailsDialog", () => ({
  default: ({ selectedId, onMissing }: { selectedId: string | null; onMissing?: () => void }) => {
    useEffect(() => {
      if (selectedId?.startsWith("gone")) onMissing?.();
    }, [selectedId, onMissing]);
    return selectedId?.startsWith("gone") ? null : <p data-testid="detail">{selectedId}</p>;
  },
}));

function LocationProbe() {
  const location = useLocation();
  return <span data-testid="url">{location.pathname}</span>;
}

describe("media detail page: a title no longer in the library (UX-CRASH-02)", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    window.history.replaceState(null, "", "/");
    localStorage.clear();
    h.toastInfo.length = 0;
    h.logged.length = 0;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const text = (testId: string) => container.querySelector(`[data-testid="${testId}"]`)?.textContent ?? null;
  const waitForUrl = async (expected: string) => {
    for (let i = 0; i < 40 && text("url") !== expected; i += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
    console.info(`${TAG} waited for ${expected}: url=${text("url")} stored=${localStorage.getItem(LAST_AUTHENTICATED_ROUTE_KEY)}`);
  };

  const mount = (from: string, to: string) => {
    act(() => {
      root.render(
        <AppRouter>
          <LocationProbe />
          <Routes>
            <Route path="/" element={<Navigate replace to={to} />} />
            <Route path="/media-library" element={<p data-testid="library">library</p>} />
            <Route path="/media/:id" element={<MediaDetail />} />
          </Routes>
        </AppRouter>
      );
    });
    console.info(`${TAG} mounted from=${from} to=${to}: url=${text("url")}`);
  };

  it("reopened at launch: says the title is gone, shows the Library and forgets the stored route", async () => {
    localStorage.setItem(LAST_AUTHENTICATED_ROUTE_KEY, "/media/gone-1");
    mount("/", "/media/gone-1");
    await waitForUrl("/media-library");
    console.info(`${TAG} toasts=${JSON.stringify(h.toastInfo)} logged=${JSON.stringify(h.logged)}`);
    expect(text("url")).toBe("/media-library");
    expect(text("library")).toBe("library");
    expect(h.toastInfo).toEqual(["notify.screen.titleGone"]);
    expect(localStorage.getItem(LAST_AUTHENTICATED_ROUTE_KEY)).toBeNull();
    // A handled state, not an error: logged at info only, so no error report is sent.
    expect(h.logged.filter((entry) => entry.level === "warn" || entry.level === "error")).toEqual([]);
    expect(h.logged.some((entry) => entry.level === "info" && String(entry.msg).includes("no longer in the library"))).toBe(true);
  });

  it("a title that is still there stays open", async () => {
    mount("/", "/media/here-1");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    console.info(`${TAG} present title: url=${text("url")} toasts=${JSON.stringify(h.toastInfo)}`);
    expect(text("url")).toBe("/media/here-1");
    expect(text("detail")).toBe("here-1");
    expect(h.toastInfo).toEqual([]);
  });
});

// @vitest-environment jsdom
/**
 * @test-id PARROT-DESKTOP-LIBRARY-LOAD-ERROR-001
 * @level integration (real Library shell; `window.parrot` mocked)
 * @why After the 0.1.129 update Chris saw "Could not load your library: fetch failed" above a library that had loaded.
 *   Two library reads were in flight at start-up; the later one answered first and showed the library, then the
 *   earlier one failed (no network yet) and put its error up over it, for good.
 * @covers apps/parrot/desktop/src/renderer/src/Library.tsx
 * @bugfix @regression-proof
 */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { streamBridgeStub } from "./streamBridge";
import { exportBridgeStub } from "./exportBridge";
import type { ParrotImportStatus, ParrotLibrary, ParrotLibraryResult, ParrotState } from "../src/shared/ipc";
import Library from "../src/renderer/src/Library";
import { translator } from "../src/renderer/src/i18n";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SUITE = "[PARROT-DESKTOP-LIBRARY-LOAD-ERROR-001]";
const state = {
  setup: { step: "errorReports", done: true, language: "en", folders: [], startAtLogin: false, errorReports: false },
  user: { id: "u1", email: "parrot-test@example.test" },
  hasLibraryKey: true,
  asksKeySavedBeforeSignOut: false,
  apiBaseUrl: "http://localhost:11000",
  isDevBuild: true,
  musicFolder: null,
  appVersion: "0.0.0",
} as ParrotState;
const library = {
  snapshotVersion: 1,
  artists: [{ id: "art-1", name: "Hollow Machine", albumCount: 1, trackCount: 1, pictureUrl: null, pictureThumbUrl: null, pictureCredit: null }],
  albums: [{ id: "alb-1", title: "NULLREDUX_EXE", artistId: "art-1", artistName: "Hollow Machine", year: 2025, trackCount: 1, coverUrl: null, coverThumbUrl: null }],
  tracks: [
    { id: "t-1", title: "Last Light", albumId: "alb-1", albumTitle: "NULLREDUX_EXE", artistId: "art-1", artistName: "Hollow Machine", disc: 1, number: 1, durationMs: 190_000, fileId: "file-t-1", mime: "audio/flac", sizeBytes: 1000 },
  ],
  playlists: [],
} as unknown as ParrotLibrary;
const idle = { running: false, phase: "idle", done: 0, total: 0, imported: 0, skipped: 0, failed: 0, published: 0 } as ParrotImportStatus;

describe("a library read that fails after a later one showed the library", () => {
  let container: HTMLDivElement;
  let root: Root;
  let answerFirst: (result: ParrotLibraryResult) => void;
  const flush = async () => {
    await act(async () => {
      for (let i = 0; i < 5; i += 1) await new Promise((r) => setTimeout(r, 0));
    });
  };
  const text = () => document.body.textContent ?? "";

  beforeEach(async () => {
    localStorage.clear();
    let calls = 0;
    Object.defineProperty(window, "parrot", {
      configurable: true,
      value: {
        ...streamBridgeStub(),
        ...exportBridgeStub(),
        // The first read hangs until the test answers it; every later read shows the library at once.
        getLibrary: vi.fn((refresh: boolean) => {
          calls += 1;
          console.info(SUITE, "getLibrary", JSON.stringify({ call: calls, refresh }));
          if (calls === 1) {
            const first = Promise.withResolvers<ParrotLibraryResult>();
            answerFirst = first.resolve;
            return first.promise;
          }
          return Promise.resolve({ ok: true, library });
        }),
        getImportStatus: vi.fn(async () => idle),
        getImportScan: vi.fn(async () => null),
        getLyrics: vi.fn(async () => null),
        onLyricsChanged: vi.fn(() => () => undefined),
        onLibraryChanged: vi.fn(() => () => undefined),
        onLibraryPatch: vi.fn(() => () => undefined),
        getCoversWaiting: vi.fn(async () => []),
        onCoversWaiting: vi.fn(() => () => undefined),
        getBackgroundWork: vi.fn(async () => []),
        onBackgroundWork: vi.fn(() => () => undefined),
        onImportStatus: vi.fn(() => () => undefined),
        getImportJobs: vi.fn(async () => []),
        onImportJobs: vi.fn(() => () => undefined),
        dismissImportJob: vi.fn(async () => []),
        getKept: vi.fn(async () => ({ entries: [], songs: [], downloading: false })),
        onKept: vi.fn(() => () => undefined),
        playbackUrl: vi.fn(async () => "blob:none"),
      },
    });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(async () => undefined);
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(<Library t={translator("en")} state={state} onState={() => undefined} />));
    await flush();
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  it("keeps the library shown and puts up no error", async () => {
    // A second read starts (main says the library changed) and answers first.
    const onLibraryChanged = vi.mocked(window.parrot.onLibraryChanged).mock.calls[0]![0];
    await act(async () => onLibraryChanged());
    await flush();
    console.info(SUITE, "after second read", JSON.stringify({ calls: vi.mocked(window.parrot.getLibrary).mock.calls, text: text().slice(0, 300) }));
    expect(text()).not.toContain("Could not load your library");

    // The first read fails now: it is older than what the window shows, so it changes nothing.
    await act(async () => answerFirst({ ok: false, error: "fetch failed" }));
    await flush();
    console.info(SUITE, "after first read failed", JSON.stringify({ text: text().slice(0, 300) }));
    expect(text()).not.toContain("Could not load your library");
  });

  it("still shows the error when the newest read is the one that fails", async () => {
    await act(async () => answerFirst({ ok: false, error: "fetch failed" }));
    await flush();
    console.info(SUITE, "only read failed", JSON.stringify({ text: text().slice(0, 300) }));
    expect(text()).toContain("Could not load your library: fetch failed");
  });
});

// @vitest-environment jsdom
/**
 * @test-id PARROT-DESKTOP-WINDOW-DROP-IMPORT-001
 * @level integration (real Library shell and shared window drop; `window.parrot` mocked)
 * @why UX-ADD-01 [@bugfix][@regression-proof] (Chris 2026-11-26, KDE Plasma Wayland): dragging songs from Dolphin onto
 *   Parrot sometimes showed a forbidden cursor and releasing did nothing. The window stood aside while an import was
 *   scanning, uploading or in its review (log: "file drag not taken: the app asked it to stand aside"), and a review
 *   whose confirm dialog was gone kept refusing every drop with nothing on screen. A drop during an import now goes to
 *   main, which keeps it waiting behind the import; a review with no dialog reopens it or ends.
 * @why UX-ADD-01 [@bugfix][@regression-proof] (Chris 2026-12-02, "I tried to drag and drop a new album and got a 🚫
 *   cursor"; reproduced 2026-12-04 on the released 0.1.122 in a nested KWin): with the import's confirm dialog open, a
 *   dragged album was refused (log: "file drag not taken: stands aside for <div role="dialog"
 *   data-testid="import-review"> on screen"). The confirm dialog takes no file drop: it lets the window take it, the
 *   songs wait behind the import, and its own song rows still move by drag.
 * @covers apps/parrot/desktop/src/renderer/src/Library.tsx apps/parrot/desktop/src/renderer/src/ImportReview.tsx
 */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { streamBridgeStub } from "./streamBridge";
import { exportBridgeStub } from "./exportBridge";
import type { ParrotImportScan, ParrotImportStatus, ParrotScanEntry, ParrotState } from "../src/shared/ipc";
import Library from "../src/renderer/src/Library";
import { translator } from "../src/renderer/src/i18n";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SUITE = "[PARROT-DESKTOP-WINDOW-DROP-IMPORT-001]";
const state: ParrotState = {
  setup: { step: "errorReports", done: true, language: "en", folders: [], startAtLogin: false, errorReports: false },
  user: { id: "u1", email: "parrot-test@example.test" },
  hasLibraryKey: true,
  asksKeySavedBeforeSignOut: false,
  apiBaseUrl: "http://localhost:11000",
  isDevBuild: true,
  musicFolder: null,
  appVersion: "0.0.0",
};
const library = { snapshotVersion: 1, artists: [], albums: [], tracks: [] };
const status = (change: Partial<ParrotImportStatus>): ParrotImportStatus => ({ running: false, phase: "idle", done: 0, total: 0, imported: 0, skipped: 0, failed: 0, published: 0, ...change }) as ParrotImportStatus;

/** jsdom has no DataTransfer: what a file manager's drag of one song carries, as the shared drop reads it. */
const songDrag = (): DataTransfer => {
  const file = new File(["x"], "song.flac", { type: "audio/flac" });
  return {
    types: ["Files"],
    files: Object.assign([file], { item: (i: number) => (i === 0 ? file : null) }),
    items: [{ kind: "file", type: file.type, getAsFile: () => file, webkitGetAsEntry: () => ({ isDirectory: false }) }],
    getData: () => "",
    dropEffect: "none",
  } as unknown as DataTransfer;
};
const dragEvent = (type: string, dataTransfer: DataTransfer) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
  return event;
};
/** What a scan of a dropped album holds: two songs of one album, read from their tags. */
const song = (file: string, number: number): ParrotScanEntry => ({ file, size: 1000, artist: "Drop Band", album: "Drop Album", title: `Song ${number}`, disc: 1, number, durationMs: 12_000 });
const albumScan: ParrotImportScan = {
  folders: ["/music/Drop Album"],
  entries: [song("/music/Drop Album/1.mp3", 1), song("/music/Drop Album/2.mp3", 2)],
  albums: 1,
  artists: 1,
  totalBytes: 2000,
  unreadable: [],
  lyrics: [],
};

describe("window drop during an import [@bugfix][@regression-proof]", () => {
  let container: HTMLDivElement;
  let root: Root;
  let mainStatus: ParrotImportStatus;
  const flush = async () => {
    await act(async () => {
      for (let i = 0; i < 5; i += 1) await new Promise((r) => setTimeout(r, 0));
    });
  };
  const send = async (next: ParrotImportStatus) => {
    mainStatus = next;
    const listener = vi.mocked(window.parrot.onImportStatus).mock.calls[0]![0];
    await act(async () => listener(next));
    await flush();
  };

  beforeEach(async () => {
    localStorage.clear();
    mainStatus = status({});
    Object.defineProperty(window, "parrot", {
      configurable: true,
      value: {
        ...streamBridgeStub(),
        ...exportBridgeStub(),
        getLibrary: vi.fn(async () => ({ ok: true, library })),
        getImportStatus: vi.fn(async () => mainStatus),
        getImportScan: vi.fn(async () => null),
        scanImport: vi.fn(async (paths: string[]) => ({ ...mainStatus, queuedSources: paths.length })),
        cancelImport: vi.fn(async () => (mainStatus = status({}))),
        getPathForFile: vi.fn((file: File) => `/music/${file.name}`),
        getLyrics: vi.fn(async () => null),
        onLyricsChanged: vi.fn(() => () => undefined),
        onLibraryChanged: vi.fn(() => () => undefined),
        onLibraryPatch: vi.fn(() => () => undefined),
        onImportStatus: vi.fn(() => () => undefined),
        getCoversWaiting: vi.fn(async () => []),
        onCoversWaiting: vi.fn(() => () => undefined),
        getImportJobs: vi.fn(async () => []),
        onImportJobs: vi.fn(() => () => undefined),
        dismissImportJob: vi.fn(async () => []),
        getBackgroundWork: vi.fn(async () => []),
        onBackgroundWork: vi.fn(() => () => undefined),
        getKept: vi.fn(async () => ({ entries: [], songs: [], downloading: false })),
        onKept: vi.fn(() => () => undefined),
        playbackUrl: vi.fn(async () => "blob:none"),
        // The confirm dialog's own calls (ImportReview): it shows the album from its tags, looked up as unidentified.
        matchImportAlbum: vi.fn(async () => ({ kind: "found", albums: [], unidentified: [] })),
        stopImportAlbumMatch: vi.fn(async () => undefined),
        importAlbumPictures: vi.fn(async () => []),
        importCover: vi.fn(async () => null),
        importArtistPhoto: vi.fn(async () => ({ photo: null, credit: null })),
        searchImportAlbums: vi.fn(async () => ({ kind: "found", results: [] })),
        pickImportCoverImage: vi.fn(async () => null),
        confirmImport: vi.fn(async () => undefined),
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

  // @req UX-ADD-01[parrot] @req PAR-UP-05
  it.each([
    ["uploading", status({ running: true, phase: "uploading" })],
    ["scanning", status({ running: true, phase: "scanning" })],
  ])("takes songs dropped while an import is %s and hands them to main to wait behind it", async (_label, during) => {
    await send(during);
    const warn = vi.spyOn(console, "warn");
    const drag = songDrag();
    await act(async () => {
      document.body.dispatchEvent(dragEvent("dragenter", drag));
      document.body.dispatchEvent(dragEvent("dragover", drag));
    });
    console.info(`${SUITE} ${during.phase}: dropEffect=${drag.dropEffect}`);
    expect(drag.dropEffect).toBe("copy");
    await act(async () => document.body.dispatchEvent(dragEvent("drop", drag)));
    await flush();
    const asides = warn.mock.calls.filter(([line]) => String(line).includes("stand aside"));
    console.info(`${SUITE} ${during.phase}: scanImport calls=${vi.mocked(window.parrot.scanImport).mock.calls.length}, stand-aside lines=${asides.length}`);
    expect(window.parrot.scanImport).toHaveBeenCalledWith(["/music/song.flac"]);
    expect(asides).toEqual([]);
    expect(document.body.textContent).toContain("Added once the current import is over");
  });

  // @req UX-ADD-01[parrot] @req PAR-UP-05
  it("ends a review that has no scan behind it, so it blocks nothing", async () => {
    await send(status({ phase: "review", total: 2 }));
    console.info(`${SUITE} orphan review: cancelImport calls=${vi.mocked(window.parrot.cancelImport).mock.calls.length}`);
    expect(window.parrot.cancelImport).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-testid="import-review"]')).toBeNull();
  });

  // @req UX-ADD-01[parrot] @req PAR-UP-05
  it("reads a review's scan again when its dialog is gone but main still holds it, and never cancels it", async () => {
    vi.mocked(window.parrot.getImportScan).mockResolvedValueOnce(null).mockResolvedValue({ entries: [], unreadable: [], lyrics: [], albums: 0, totalBytes: 0 } as never);
    await send(status({ phase: "review", total: 0 }));
    console.info(`${SUITE} review re-read: getImportScan calls=${vi.mocked(window.parrot.getImportScan).mock.calls.length}`);
    expect(window.parrot.cancelImport).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="import-review"]')).not.toBeNull();
  });

  // @req UX-ADD-01[parrot] @req PAR-UP-05
  it("takes an album dropped while the import's confirm dialog is open, and keeps the dialog [@bugfix][@regression-proof]", async () => {
    vi.mocked(window.parrot.getImportScan).mockResolvedValue(albumScan as never);
    await send(status({ phase: "review", total: 2 }));
    const review = document.querySelector('[data-testid="import-review"]');
    expect(review).not.toBeNull();
    const warn = vi.spyOn(console, "warn");
    const drag = songDrag();
    const over = dragEvent("dragover", drag);
    await act(async () => {
      review!.dispatchEvent(dragEvent("dragenter", drag));
      review!.dispatchEvent(over);
    });
    const asides = warn.mock.calls.filter(([line]) => String(line).includes("stands aside"));
    console.info(`${SUITE} review open: dropEffect=${drag.dropEffect}, stand-aside lines=${JSON.stringify(asides)}`);
    // 0.1.122: "file drag not taken: stands aside for <div role="dialog" data-testid="import-review"> on screen", 🚫.
    expect(asides).toEqual([]);
    expect(over.defaultPrevented).toBe(true);
    expect(drag.dropEffect).toBe("copy");
    expect(document.querySelector('[data-testid="window-drop-overlay"]')?.getAttribute("data-state")).toBe("dragging");
    await act(async () => review!.dispatchEvent(dragEvent("drop", drag)));
    await flush();
    console.info(`${SUITE} review open: scanImport calls=${JSON.stringify(vi.mocked(window.parrot.scanImport).mock.calls)}`);
    expect(window.parrot.scanImport).toHaveBeenCalledWith(["/music/song.flac"]);
    expect(document.body.textContent).toContain("Added once the current import is over");
    expect(document.querySelector('[data-testid="import-review"]')).not.toBeNull();
    expect(window.parrot.cancelImport).not.toHaveBeenCalled();
  });

  // @req UX-ADD-01[parrot] @req PAR-UP-05
  it("still lets a song row of the open confirm dialog be moved by drag", async () => {
    vi.mocked(window.parrot.getImportScan).mockResolvedValue(albumScan as never);
    await send(status({ phase: "review", total: 2 }));
    const rows = () => [...document.querySelectorAll<HTMLElement>('[data-testid="import-review-song"]')];
    expect(rows().map((row) => row.dataset.file)).toEqual(["/music/Drop Album/1.mp3", "/music/Drop Album/2.mp3"]);
    // Chromium starts each dragover with the drop effect the drag allows (the row handle allows "move").
    const move = { types: ["text/plain"], files: [], items: [], effectAllowed: "move", dropEffect: "move", getData: () => "", setData: () => undefined, setDragImage: () => undefined } as unknown as DataTransfer;
    const handle = rows()[0]!.querySelector<HTMLElement>('[draggable="true"]')!;
    await act(async () => handle.dispatchEvent(dragEvent("dragstart", move)));
    await flush();
    const target = rows()[1]!;
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue({ top: 0, height: 10, bottom: 10, left: 0, right: 100, width: 100, x: 0, y: 0, toJSON: () => ({}) });
    const over = dragEvent("dragover", move);
    Object.defineProperty(over, "clientY", { value: 9 });
    await act(async () => target.dispatchEvent(over));
    await flush();
    console.info(`${SUITE} row move: dragover prevented=${over.defaultPrevented}, dropEffect=${move.dropEffect}`);
    // The window drop leaves a drag started in the window to the row: it never says "nothing drops here".
    expect(move.dropEffect).not.toBe("none");
    expect(over.defaultPrevented).toBe(true);
    await act(async () => rows()[1]!.dispatchEvent(dragEvent("drop", move)));
    await flush();
    console.info(`${SUITE} row move: order ${JSON.stringify(rows().map((row) => row.dataset.file))}`);
    expect(rows().map((row) => row.dataset.file)).toEqual(["/music/Drop Album/2.mp3", "/music/Drop Album/1.mp3"]);
    expect(window.parrot.scanImport).not.toHaveBeenCalled();
  });
});

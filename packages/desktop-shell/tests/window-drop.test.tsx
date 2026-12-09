// @vitest-environment jsdom
/**
 * @test-id DESKTOP-SHELL-WINDOW-DROP-001
 * @why UX-ADD-01 (Chris 2026-11-09): "Parrot desktop should have the same drag and drop as Badger". Both apps take
 *   files or folders dropped anywhere on the window through this one hook and overlay; an open dialog (Parrot's edit
 *   dialog) or an own drop (Badger's poster field in edit mode) keeps its own drop in both apps.
 * @why UX-ADD-02 (Chris 2026-11-11): a cast photo or a website image dragged onto Badger showed the drop overlay and
 *   opened an empty import; "Ignoring images altogether could be a good option". Only real external files show the
 *   overlay, images are left out silently, other files the app cannot import get a toast.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  isExternalFileDrag,
  OWN_FILE_DROP,
  sortDrop,
  useWindowFileDrop,
  WindowDropOverlay,
  type WindowFileDrop,
  type WindowFileDropOptions,
} from "../src/window-drop";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** jsdom has no DataTransfer: the fields the drop code reads. */
const transfer = ({ files = [] as File[], uris = "", folders = [] as string[] } = {}): DataTransfer =>
  ({
    types: [...(files.length ? ["Files"] : []), ...(uris ? ["text/uri-list"] : [])],
    files: Object.assign([...files], { item: (i: number) => files[i] ?? null }),
    items: files.map((file) => ({
      kind: "file",
      type: file.type,
      getAsFile: () => file,
      webkitGetAsEntry: () => ({ isDirectory: folders.includes(file.name) }),
    })),
    getData: (type: string) => (type === "text/uri-list" ? uris : ""),
    dropEffect: "none",
  }) as unknown as DataTransfer;

const dragEvent = (type: string, dataTransfer: DataTransfer) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
  return event;
};

const fileAt = (name: string, path: string) => Object.assign(new File(["x"], name), { path });
const video = (name: string) => new File(["v"], name, { type: "video/x-matroska" });
const image = (name: string, type = "image/jpeg") => new File(["i"], name, { type });
/** Badger's filter: videos and subtitles. */
const isMedia = (path: string) => /\.(mkv|mp4|srt)$/i.test(path);
const onDisk = (file: File) => (file.name.startsWith("web-") ? "" : `/drop/${file.name}`);

// @req UX-ADD-02[badger-desktop,parrot]: the drop filter both apps' window drop uses.
describe("sortDrop", () => {
  it("reads each dropped file's path once, through the preload's getPathForFile first", () => {
    const files = [video("a.mkv"), new File(["b"], "Season 1"), video("a.mkv")];
    const sorted = sortDrop(transfer({ files, folders: ["Season 1"] }), isMedia, (file) => `/media/${file.name}`);
    console.log("[window-drop.test] sorted", JSON.stringify(sorted));
    expect(sorted).toEqual({ importable: ["/media/a.mkv", "/media/Season 1"], images: [], refused: [] });
  });

  it("falls back to File.path, then to file:// URIs (decoded, comments skipped, a name with no extension is a folder)", () => {
    expect(sortDrop(transfer({ files: [fileAt("x.mkv", "/old/x.mkv")] }), isMedia).importable).toEqual(["/old/x.mkv"]);
    const uris = "# comment\nfile:///home/me/My%20Show\nhttps://example.com/x\nfile:///home/me/ep.mkv\nfile:///home/me/notes.pdf";
    expect(sortDrop(transfer({ uris }), isMedia)).toEqual({ importable: ["/home/me/My Show", "/home/me/ep.mkv"], images: [], refused: ["/home/me/notes.pdf"] });
    expect(sortDrop(null, isMedia)).toEqual({ importable: [], images: [], refused: [] });
  });

  it("[@bugfix][@regression-proof] reads a Windows file:// URI as a drive or network path, never as /C:/…", () => {
    // Windows run 2026-11-13: a dropped folder's URI became /C:/Users/…, the scan found 0 songs.
    const uris = "file:///C:/Users/sf/AppData/Local/Temp/Drop%20Album\r\nfile:///c:/Videos/ep.mkv\r\nfile://nas/share/Live%20Set\r\nfile://localhost/D:/Videos/b.mkv";
    expect(sortDrop(transfer({ uris }), isMedia).importable).toEqual(["C:\\Users\\sf\\AppData\\Local\\Temp\\Drop Album", "c:\\Videos\\ep.mkv", "\\\\nas\\share\\Live Set", "D:\\Videos\\b.mkv"]);
    expect(sortDrop(transfer({ uris: "file://localhost/home/me/Show" }), isMedia).importable).toEqual(["/home/me/Show"]);
  });

  it("leaves images out silently: alone, mixed with media, by MIME type or by extension", () => {
    const onlyImages = sortDrop(transfer({ files: [image("cover.jpg"), image("poster", "image/png")] }), isMedia, onDisk);
    expect(onlyImages).toEqual({ importable: [], images: ["/drop/cover.jpg", "/drop/poster"], refused: [] });
    const mixed = sortDrop(transfer({ files: [video("ep1.mkv"), image("fanart.png", ""), new File(["s"], "ep1.srt")] }), isMedia, onDisk);
    expect(mixed).toEqual({ importable: ["/drop/ep1.mkv", "/drop/ep1.srt"], images: ["/drop/fanart.png"], refused: [] });
  });

  it("refuses other files, and a website file with no path on disk", () => {
    const pdf = new File(["p"], "manual.pdf", { type: "application/pdf" });
    expect(sortDrop(transfer({ files: [pdf, video("ep.mkv")] }), isMedia, onDisk)).toEqual({ importable: ["/drop/ep.mkv"], images: [], refused: ["/drop/manual.pdf"] });
    expect(sortDrop(transfer({ files: [new File(["v"], "web-clip.mkv")] }), isMedia, onDisk)).toEqual({ importable: [], images: [], refused: ["web-clip.mkv"] });
    // A website image has no path either: it is still only an image.
    expect(sortDrop(transfer({ files: [image("web-photo.jpg")] }), isMedia, onDisk).images).toEqual(["web-photo.jpg"]);
  });
});

describe("isExternalFileDrag", () => {
  it("takes real files and folders, never an image-only drag or a drag without files", () => {
    expect(isExternalFileDrag(transfer({ files: [video("a.mkv")] }))).toBe(true);
    expect(isExternalFileDrag(transfer({ files: [new File([""], "Season 1")] }))).toBe(true);
    expect(isExternalFileDrag(transfer({ files: [image("cast.jpg"), video("a.mkv")] }))).toBe(true);
    // A browser image (or a picture from the file manager): files, but only images.
    expect(isExternalFileDrag(transfer({ files: [image("photo.webp", "image/webp")] }))).toBe(false);
    // A link or image dragged from a page with no file: only URIs and text.
    expect(isExternalFileDrag(transfer({ uris: "https://example.com/photo.jpg" }))).toBe(false);
    expect(isExternalFileDrag({ types: ["text/plain"] } as unknown as DataTransfer)).toBe(false);
    expect(isExternalFileDrag(null)).toBe(false);
  });
});

describe("useWindowFileDrop + WindowDropOverlay", () => {
  let host: HTMLDivElement;
  let root: Root;

  const Harness = (props: Omit<WindowFileDropOptions, "isImportableFile"> & { isImportableFile?: WindowFileDropOptions["isImportableFile"] }) => {
    const options = { isImportableFile: isMedia, ...props };
    const drop = useWindowFileDrop(options);
    return (
      <>
        <div data-testid="own-drop" />
        <WindowDropOverlay drop={drop} labels={{ dropTitle: "Drop here", dropSubtitle: "Files or folders", processingTitle: "Reading", processingSubtitle: "Wait" }} />
      </>
    );
  };
  const overlay = () => host.querySelector<HTMLElement>('[data-testid="window-drop-overlay"]')!;

  beforeEach(() => {
    vi.useFakeTimers();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
  });

  it("shows the overlay while files are dragged over the window and hands the drop's paths over", () => {
    const onDrop = vi.fn();
    act(() => root.render(<Harness onDrop={onDrop} getPathForFile={(file) => `/drop/${file.name}`} />));
    expect(overlay().dataset.state).toBe("hidden");

    const dt = transfer({ files: [new File(["a"], "Album")], folders: ["Album"] });
    act(() => {
      document.body.dispatchEvent(dragEvent("dragenter", dt));
    });
    expect(overlay().dataset.state).toBe("dragging");
    expect(overlay().textContent).toContain("Drop here");

    const dropEvent = dragEvent("drop", dt);
    act(() => {
      document.body.dispatchEvent(dropEvent);
    });
    console.log("[window-drop.test] onDrop calls", JSON.stringify(onDrop.mock.calls));
    expect(dropEvent.defaultPrevented).toBe(true);
    expect(onDrop).toHaveBeenCalledWith(["/drop/Album"]);
    expect(overlay().dataset.state).toBe("processing");
    expect(overlay().textContent).toContain("Reading");

    // Never stuck: the overlay goes on its own if nothing says the next screen is up.
    act(() => vi.advanceTimersByTime(10_000));
    expect(overlay().dataset.state).toBe("hidden");
  });

  it("[@bugfix][@regression-proof] takes a file manager drag that lists only text/uri-list, deciding at the drop", () => {
    // Parrot 0.1.70 on KDE Wayland, 2026-11-26: drops of a music folder did nothing, about 9 tries in 10, with no log line.
    const onDrop = vi.fn();
    act(() => root.render(<Harness onDrop={onDrop} />));
    const folder = transfer({ uris: "file:///home/me/Musique/Ella%20and%20Louis" });
    const over = dragEvent("dragover", folder);
    act(() => {
      document.body.dispatchEvent(dragEvent("dragenter", folder));
      document.body.dispatchEvent(over);
    });
    expect(over.defaultPrevented).toBe(true);
    expect(folder.dropEffect).toBe("copy");
    act(() => {
      document.body.dispatchEvent(dragEvent("drop", folder));
    });
    expect(onDrop).toHaveBeenCalledWith(["/home/me/Musique/Ella and Louis"]);

    // A web link still drops to nothing.
    onDrop.mockClear();
    act(() => {
      document.body.dispatchEvent(dragEvent("drop", transfer({ uris: "https://example.com/photo.jpg" })));
    });
    expect(onDrop).not.toHaveBeenCalled();
  });

  // @req UX-ADD-01[parrot,badger-desktop]
  it("[@bugfix][@regression-proof] takes a file manager drag whose types are still empty while it moves, deciding at the drop", () => {
    // Parrot 0.1.73 on KDE Wayland, 2026-11-26: a folder dragged from Dolphin showed the forbidden cursor and dropped to
    // nothing, with no window-drop line in the log: the drag listed no type at all, so the window said "none" silently.
    const onDrop = vi.fn();
    const warn = vi.spyOn(console, "info").mockImplementation(() => {});
    act(() => root.render(<Harness onDrop={onDrop} />));
    const uris = "file:///home/me/Musique/Ella%20and%20Louis";
    const moving = { types: [], files: [], items: [], getData: () => "", dropEffect: "none" } as unknown as DataTransfer;
    const enter = dragEvent("dragenter", moving);
    const over = dragEvent("dragover", moving);
    act(() => {
      document.body.dispatchEvent(enter);
      document.body.dispatchEvent(over);
      document.body.dispatchEvent(dragEvent("dragover", moving));
    });
    const lines = warn.mock.calls.map((call) => String(call[0]));
    console.log("[window-drop.test] empty-types drag", JSON.stringify({ enter: enter.defaultPrevented, over: over.defaultPrevented, dropEffect: moving.dropEffect, lines }));
    expect(over.defaultPrevented).toBe(true);
    expect(moving.dropEffect).toBe("copy");
    expect(lines).toEqual(['[window-drop] file drag not taken: no "Files" in the drag, deciding at the drop; types []']);
    act(() => {
      document.body.dispatchEvent(dragEvent("drop", transfer({ uris })));
    });
    console.log("[window-drop.test] empty-types drop", JSON.stringify(onDrop.mock.calls));
    expect(onDrop).toHaveBeenCalledWith(["/home/me/Musique/Ella and Louis"]);
    warn.mockRestore();
  });

  // @req UX-ADD-01[parrot,badger-desktop]
  it("[@bugfix][@regression-proof] leaves exactly one anonymous log line for each drag it does not take, drag after drag", () => {
    // Chris, 2026-11-26: drops refused again and again with no window-drop line: a file manager drag never gets a
    // dragend or a mousemove in the window, so the once-per-reason warning stayed silent, and a uri-list-only drag
    // the window stood aside for was never logged at all.
    const warn = vi.spyOn(console, "info").mockImplementation(() => {});
    act(() => root.render(<Harness onDrop={vi.fn()} standAside={() => true} />));
    const lines = () => warn.mock.calls.map((call) => String(call[0]));
    const folder = transfer({ uris: "file:///home/me/Musique/Secret%20Album" });
    const files = transfer({ files: [fileAt("track.mkv", "/home/me/Musique/track.mkv")] });
    for (const dt of [folder, folder, files, files]) {
      act(() => {
        document.body.dispatchEvent(dragEvent("dragenter", dt));
        document.body.dispatchEvent(dragEvent("dragover", dt));
        document.body.dispatchEvent(dragEvent("dragover", dt));
        // Back to the file manager: leaving the window ends this drag.
        document.body.dispatchEvent(dragEvent("dragleave", dt));
      });
    }
    console.log("[window-drop.test] one line per refused drag", JSON.stringify(lines()));
    expect(lines()).toHaveLength(4);
    expect(lines().every((line) => line.includes("the app asked it to stand aside"))).toBe(true);
    expect(lines()[0]).toContain('types ["text/uri-list"]');
    expect(lines()[2]).toContain('types ["Files"]');
    expect(lines().join("\n")).not.toMatch(/Musique|Secret|track|home/);
    warn.mockRestore();
  });

  it("hides the overlay once every dragenter has its dragleave, and ignores non-file drags", () => {
    const onDrop = vi.fn();
    act(() => root.render(<Harness onDrop={onDrop} />));
    const dt = transfer({ files: [video("a.mkv")] });
    act(() => {
      document.body.dispatchEvent(dragEvent("dragenter", dt));
      host.dispatchEvent(dragEvent("dragenter", dt));
      document.body.dispatchEvent(dragEvent("dragleave", dt));
    });
    expect(overlay().dataset.state).toBe("dragging");
    act(() => {
      host.dispatchEvent(dragEvent("dragleave", dt));
    });
    expect(overlay().dataset.state).toBe("hidden");

    const text = { types: ["text/plain"], getData: () => "hi" } as unknown as DataTransfer;
    act(() => {
      document.body.dispatchEvent(dragEvent("dragenter", text));
      document.body.dispatchEvent(dragEvent("drop", text));
    });
    expect(overlay().dataset.state).toBe("hidden");
    expect(onDrop).not.toHaveBeenCalled();
  });

  it("stands aside when the app says so: no overlay, and the element under the pointer still gets the drop", () => {
    const onDrop = vi.fn();
    act(() => root.render(<Harness onDrop={onDrop} standAside={() => true} />));
    const own = host.querySelector('[data-testid="own-drop"]')!;
    const ownDrop = vi.fn();
    own.addEventListener("drop", ownDrop);
    const dt = transfer({ files: [new File(["c"], "cover.png")] });
    const dropEvent = dragEvent("drop", dt);
    act(() => {
      own.dispatchEvent(dragEvent("dragenter", dt));
      own.dispatchEvent(dropEvent);
    });
    expect(overlay().dataset.state).toBe("hidden");
    expect(onDrop).not.toHaveBeenCalled();
    expect(ownDrop).toHaveBeenCalledTimes(1);
    // The window itself never opens the dropped file.
    expect(dropEvent.defaultPrevented).toBe(true);
  });

  it.each([
    ["an open dialog (Parrot's edit dialog)", { role: "dialog" }],
    ["an own drop on screen (Badger's poster field in edit mode)", OWN_FILE_DROP],
  ])("stands aside while %s is on screen, with no app option", (_name, attributes: Record<string, string>) => {
    const onDrop = vi.fn();
    act(() => root.render(<Harness onDrop={onDrop} getPathForFile={onDisk} />));
    const dialog = document.createElement("div");
    for (const [name, value] of Object.entries(attributes)) dialog.setAttribute(name, value);
    const poster = document.createElement("div");
    dialog.appendChild(poster);
    document.body.appendChild(dialog);
    const posterDrop = vi.fn();
    poster.addEventListener("drop", posterDrop);
    const dt = transfer({ files: [video("poster.mkv")] });
    const dropEvent = dragEvent("drop", dt);
    act(() => {
      poster.dispatchEvent(dragEvent("dragenter", dt));
      poster.dispatchEvent(dropEvent);
    });
    expect(overlay().dataset.state).toBe("hidden");
    expect(onDrop).not.toHaveBeenCalled();
    expect(posterDrop).toHaveBeenCalledTimes(1);
    expect(dropEvent.defaultPrevented).toBe(true);

    // Once it is gone, a drop on the window is the window's again.
    dialog.remove();
    act(() => {
      document.body.dispatchEvent(dragEvent("dragenter", dt));
      document.body.dispatchEvent(dragEvent("drop", dt));
    });
    expect(onDrop).toHaveBeenCalledTimes(1);
  });

  it("ignores an image-only drag completely: no overlay, no toast, nothing dropped, and the window never opens it", () => {
    const onDrop = vi.fn();
    const onRefused = vi.fn();
    act(() => root.render(<Harness onDrop={onDrop} onRefused={onRefused} getPathForFile={onDisk} />));
    const dt = transfer({ files: [image("web-photo.jpg")] });
    const over = dragEvent("dragover", dt);
    const dropEvent = dragEvent("drop", dt);
    act(() => {
      document.body.dispatchEvent(dragEvent("dragenter", dt));
      document.body.dispatchEvent(over);
    });
    expect(overlay().dataset.state).toBe("hidden");
    expect(dt.dropEffect).toBe("none");
    act(() => {
      document.body.dispatchEvent(dropEvent);
    });
    expect(dropEvent.defaultPrevented).toBe(true);
    expect(overlay().dataset.state).toBe("hidden");
    expect(onDrop).not.toHaveBeenCalled();
    expect(onRefused).not.toHaveBeenCalled();
  });

  it("drops images mixed with media silently, and says so for a PDF without opening anything", () => {
    const onDrop = vi.fn();
    const onRefused = vi.fn();
    act(() => root.render(<Harness onDrop={onDrop} onRefused={onRefused} getPathForFile={onDisk} />));
    const mixed = transfer({ files: [image("cover.jpg"), video("ep1.mkv")] });
    act(() => {
      document.body.dispatchEvent(dragEvent("dragenter", mixed));
      document.body.dispatchEvent(dragEvent("drop", mixed));
    });
    expect(onDrop).toHaveBeenCalledWith(["/drop/ep1.mkv"]);
    expect(onRefused).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(10_000));

    const pdf = transfer({ files: [new File(["p"], "manual.pdf", { type: "application/pdf" })] });
    act(() => {
      document.body.dispatchEvent(dragEvent("dragenter", pdf));
    });
    // A PDF is a real file: the overlay shows while it is dragged, the drop says it cannot be added.
    expect(overlay().dataset.state).toBe("dragging");
    act(() => {
      document.body.dispatchEvent(dragEvent("drop", pdf));
    });
    expect(onRefused).toHaveBeenCalledWith(["manual.pdf"]);
    expect(onDrop).toHaveBeenCalledTimes(1);
    expect(overlay().dataset.state).toBe("hidden");
  });

  it("never lets an in-app image or link be dragged, and ignores any other drag that starts inside the window", () => {
    const onDrop = vi.fn();
    act(() => root.render(<Harness onDrop={onDrop} />));
    const cast = document.createElement("img");
    const link = document.createElement("a");
    const label = document.createElement("span");
    link.appendChild(label);
    const row = document.createElement("div");
    document.body.append(cast, link, row);
    const start = (target: Element) => {
      const event = new Event("dragstart", { bubbles: true, cancelable: true });
      act(() => {
        target.dispatchEvent(event);
      });
      return event.defaultPrevented;
    };
    expect(start(cast)).toBe(true);
    expect(start(label)).toBe(true);

    // Chromium hands an in-app drag its own files: still not a drop for the window.
    expect(start(row)).toBe(false);
    const dt = transfer({ files: [video("inside.mkv")] });
    act(() => {
      row.dispatchEvent(dragEvent("dragenter", dt));
      row.dispatchEvent(dragEvent("drop", dt));
    });
    expect(overlay().dataset.state).toBe("hidden");
    expect(onDrop).not.toHaveBeenCalled();
    cast.remove();
    link.remove();
    row.remove();
  });

  it("[@bugfix][@regression-proof] takes a drop from the file manager after an in-app drag that never got its dragend (UX-ADD-01)", () => {
    // Chris, Parrot 0.1.69 on KDE Wayland: "drag and drop doesn't work anymore". A drag that starts in the window and
    // ends somewhere Chromium sends no dragend (outside the window, over a dialog, a compositor-cancelled drag) used
    // to leave the hook thinking every later drag was its own: the file manager's files got "none" and no drop.
    const onDrop = vi.fn();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    act(() => root.render(<Harness onDrop={onDrop} getPathForFile={(file) => `/drop/${file.name}`} />));
    const row = document.createElement("div");
    document.body.append(row);
    act(() => {
      row.dispatchEvent(new Event("dragstart", { bubbles: true, cancelable: true }));
    });
    // No dragend. The pointer moves again: mouse events never fire during a drag, so that drag is over.
    act(() => {
      document.body.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    });

    const dt = transfer({ files: [new File(["a"], "Album")], folders: ["Album"] });
    const over = dragEvent("dragover", dt);
    act(() => {
      document.body.dispatchEvent(dragEvent("dragenter", dt));
      document.body.dispatchEvent(over);
    });
    console.log("[window-drop.test] after stale dragstart: overlay", overlay().dataset.state, "dropEffect", dt.dropEffect);
    expect(overlay().dataset.state).toBe("dragging");
    expect(dt.dropEffect).toBe("copy");
    act(() => {
      document.body.dispatchEvent(dragEvent("drop", dt));
    });
    console.log("[window-drop.test] onDrop calls", JSON.stringify(onDrop.mock.calls), "warnings", JSON.stringify(warn.mock.calls));
    expect(onDrop).toHaveBeenCalledWith(["/drop/Album"]);
    warn.mockRestore();
    row.remove();
  });

  describe("a drop the compositor loses (KDE bug 484018)", () => {
    /** A drag event where the pointer is, never naming an element it comes from or goes to. */
    const dragAt = (type: string, dataTransfer: DataTransfer, x: number, y: number) => {
      const event = dragEvent(type, dataTransfer);
      Object.defineProperties(event, { clientX: { value: x }, clientY: { value: y }, relatedTarget: { value: null } });
      return event;
    };
    const mouseAt = (x: number, y: number, buttons: number) => new MouseEvent("mousemove", { bubbles: true, clientX: x, clientY: y, buttons });
    /** A file manager drag that comes in at the top right and moves to (x, y), 75 ms a step as Chromium sends them. */
    const dragIn = (dt: DataTransfer, x: number, y: number) => {
      act(() => {
        document.body.dispatchEvent(dragAt("dragenter", dt, 1000, 20));
        for (let step = 1; step <= 10; step++) {
          vi.advanceTimersByTime(75);
          document.body.dispatchEvent(dragAt("dragover", dt, 1000 + ((x - 1000) * step) / 10, 20 + ((y - 20) * step) / 10));
        }
      });
    };
    /** The drag leaves with no element to go to; Chromium gives the leave no position. */
    const leave = (dt: DataTransfer) =>
      act(() => {
        document.body.dispatchEvent(dragAt("dragleave", dt, 0, 0));
      });
    const move = (x: number, y: number, buttons = 0) =>
      act(() => {
        document.body.dispatchEvent(mouseAt(x, y, buttons));
      });

    // @req UX-ADD-01[parrot,badger-desktop]
    it("[@bugfix][@regression-proof] says the drop didn't arrive when the drag ends over the window without a drop", () => {
      // Chris, Parrot 0.1.115 on KDE Wayland (KWin 6.8.3), 2026-12-02: "I tried to drag and drop a new album and got a
      // 🚫 cursor". The overlay showed, the files never dropped and the log had no window-drop line. Replayed in a
      // nested KWin 6.8.3: KWin cancels the drop at the release, so the window gets a dragleave with no element to go
      // to, then at once a mousemove with the buttons up where the drag was, and no drop.
      const onDrop = vi.fn();
      const onDropLost = vi.fn();
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      act(() => root.render(<Harness onDrop={onDrop} onDropLost={onDropLost} getPathForFile={(file) => `/drop/${file.name}`} />));
      const files = transfer({ files: [video("01.mkv"), video("02.mkv")] });
      const uris = transfer({ uris: "file:///home/me/Musique/Hybrid%20Theory" });
      for (const dt of [files, uris]) {
        dragIn(dt, 650, 421);
        leave(dt);
        move(650, 421);
      }
      const lines = warn.mock.calls.map((call) => String(call[0]));
      console.log("[window-drop.test] lost drops", JSON.stringify({ lost: onDropLost.mock.calls.length, lines }));
      expect(onDropLost).toHaveBeenCalledTimes(2);
      expect(onDrop).not.toHaveBeenCalled();
      expect(overlay().dataset.state).toBe("hidden");
      const lost = lines.filter((line) => line.startsWith("[window-drop] drop lost: the drag ended over the window without a drop"));
      expect(lost).toHaveLength(2);
      expect(lost[0]).toContain("0 ms after it left, 0 px from its last position (650,421)");
      expect(lost[0]).toContain('types ["Files"]');
      expect(lost[1]).toContain('types ["text/uri-list"]');
      expect(lines.join("\n")).not.toMatch(/Musique|Hybrid|01\.mkv|home/);
      warn.mockRestore();
    });

    it("says nothing for a drag that crosses the window and leaves, or comes back after a drop elsewhere", () => {
      // Nested KWin 6.8.3: the drag left by the right edge, was dropped on the file manager, and the pointer came back
      // 2.4 s later at the edge, buttons up.
      const onDropLost = vi.fn();
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      act(() => root.render(<Harness onDrop={vi.fn()} onDropLost={onDropLost} />));
      const dt = transfer({ files: [video("01.mkv")] });
      dragIn(dt, 1000, 421);
      leave(dt);
      act(() => vi.advanceTimersByTime(2_400));
      move(1020, 491);
      // Left by an edge and back there at once: the user let go just outside the window.
      dragIn(dt, 1018, 300);
      leave(dt);
      act(() => vi.advanceTimersByTime(40));
      move(1022, 300);
      console.log("[window-drop.test] crossed and left", JSON.stringify(warn.mock.calls));
      expect(onDropLost).not.toHaveBeenCalled();
      expect(warn.mock.calls.map((call) => String(call[0])).join("\n")).not.toContain("drop lost");
      warn.mockRestore();
    });

    it("says nothing for a drag cancelled with Esc over the window, nor for a drop that arrived", () => {
      // Nested KWin 6.8.3: Esc ends the drag with a dragleave while the button is still held; the pointer's events come
      // back only when it is let go, here 1.5 s later.
      const onDrop = vi.fn();
      const onDropLost = vi.fn();
      act(() => root.render(<Harness onDrop={onDrop} onDropLost={onDropLost} getPathForFile={(file) => `/drop/${file.name}`} />));
      const dt = transfer({ files: [video("01.mkv")] });
      dragIn(dt, 650, 421);
      leave(dt);
      act(() => vi.advanceTimersByTime(1_550));
      move(650, 421);
      // The same Esc, with the pointer's events back while the button is still held.
      dragIn(dt, 650, 421);
      leave(dt);
      move(652, 423, 1);
      move(660, 430, 0);
      // A drop that arrives: the pointer is back where it dropped, with no leave before it.
      dragIn(dt, 650, 421);
      act(() => {
        document.body.dispatchEvent(dragAt("drop", dt, 650, 421));
      });
      move(650, 421);
      console.log("[window-drop.test] esc and a real drop", JSON.stringify({ lost: onDropLost.mock.calls.length, dropped: onDrop.mock.calls }));
      expect(onDropLost).not.toHaveBeenCalled();
      expect(onDrop).toHaveBeenCalledWith(["/drop/01.mkv"]);
    });

    it("says nothing when a drag the window does not take ends over it: images only, from inside the app, or while it stands aside", () => {
      // Chromium answers the release over a window that refused the drag the same way KWin's lost drop does (a leave
      // with no element, then the buttons up where it was), and UX-ADD-02 ignores image drags without a word.
      const onDropLost = vi.fn();
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      let aside = false;
      act(() => root.render(<Harness onDrop={vi.fn()} onDropLost={onDropLost} standAside={() => aside} />));
      const pictures = transfer({ files: [image("cover.jpg"), image("back.png", "image/png")], uris: "file:///home/me/cover.jpg" });
      dragIn(pictures, 650, 421);
      leave(pictures);
      move(650, 421);
      const row = document.createElement("div");
      document.body.append(row);
      act(() => {
        row.dispatchEvent(new Event("dragstart", { bubbles: true, cancelable: true }));
      });
      const own = transfer({ files: [video("01.mkv")], uris: "file:///home/me/01.mkv" });
      dragIn(own, 650, 421);
      leave(own);
      move(650, 421);
      aside = true;
      const files = transfer({ files: [video("02.mkv")] });
      dragIn(files, 650, 421);
      leave(files);
      move(650, 421);
      console.log("[window-drop.test] refused drags", JSON.stringify({ lost: onDropLost.mock.calls.length, warnings: warn.mock.calls }));
      expect(onDropLost).not.toHaveBeenCalled();
      expect(warn.mock.calls.map((call) => String(call[0])).join("\n")).not.toContain("drop lost");
      warn.mockRestore();
      row.remove();
    });
  });

  it("says in an info line (kept by Parrot's main log) why a file drag is not taken, once per reason, and what a drop held", () => {
    // Bugsink PARROT-DESKTOP, 0.1.141, 2026-12-09: "[window-drop] 2 importable, 0 image(s) left out, 0 refused" opened an
    // error report and an alert: every renderer warning is its own report (REL-LOG-06), and an ordinary drop warned.
    const onDrop = vi.fn();
    const warn = vi.spyOn(console, "info").mockImplementation(() => {});
    const realWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let aside = false;
    act(() => root.render(<Harness onDrop={onDrop} standAside={() => aside} getPathForFile={(file) => `/drop/${file.name}`} />));
    const dt = transfer({ files: [video("ep.mkv")] });
    const lines = () => warn.mock.calls.map((call) => String(call[0]));

    // A dialog that takes its own drops is on screen.
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.dataset.testid = "edit-dialog";
    document.body.append(dialog);
    act(() => {
      document.body.dispatchEvent(dragEvent("dragenter", dt));
      document.body.dispatchEvent(dragEvent("dragover", dt));
      document.body.dispatchEvent(dragEvent("dragover", dt));
    });
    console.log("[window-drop.test] dialog warnings", JSON.stringify(lines()));
    expect(lines().filter((line) => line.includes("stands aside"))).toHaveLength(1);
    expect(lines()[0]).toContain('role="dialog"');
    expect(lines()[0]).toContain("edit-dialog");
    dialog.remove();
    act(() => {
      document.body.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    });

    // The app asks the window drop to stand aside (an import already running).
    aside = true;
    act(() => {
      document.body.dispatchEvent(dragEvent("dragenter", dt));
    });
    console.log("[window-drop.test] standAside warnings", JSON.stringify(lines()));
    expect(lines().at(-1)).toContain("the app asked it to stand aside");
    aside = false;
    act(() => {
      document.body.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    });

    // A drag that started in the window.
    const row = document.createElement("div");
    document.body.append(row);
    act(() => {
      row.dispatchEvent(new Event("dragstart", { bubbles: true, cancelable: true }));
      row.dispatchEvent(dragEvent("dragenter", dt));
    });
    console.log("[window-drop.test] internal warnings", JSON.stringify(lines()));
    expect(lines().at(-1)).toContain("started inside the window");
    act(() => {
      row.dispatchEvent(new Event("dragend", { bubbles: true }));
    });
    row.remove();

    // A taken drop says what it held.
    act(() => {
      document.body.dispatchEvent(dragEvent("dragenter", dt));
      document.body.dispatchEvent(dragEvent("drop", dt));
    });
    console.log("[window-drop.test] drop warnings", JSON.stringify(lines()));
    expect(onDrop).toHaveBeenCalledWith(["/drop/ep.mkv"]);
    expect(lines().at(-1)).toContain("[window-drop] 1 importable");
    expect(realWarn.mock.calls.map((call) => String(call[0])).filter((line) => line.startsWith("[window-drop]"))).toEqual([]);
    warn.mockRestore();
    realWarn.mockRestore();
  });

  it("startProcessing/stopProcessing drive the overlay for drops that arrive another way", () => {
    let api: WindowFileDrop | null = null;
    const Probe = () => {
      api = useWindowFileDrop({ onDrop: () => {}, isImportableFile: isMedia });
      return <WindowDropOverlay drop={api} labels={{ dropTitle: "", dropSubtitle: "", processingTitle: "Reading", processingSubtitle: "" }} />;
    };
    act(() => root.render(<Probe />));
    act(() => api!.startProcessing());
    expect(overlay().dataset.state).toBe("processing");
    act(() => api!.stopProcessing());
    expect(overlay().dataset.state).toBe("hidden");
  });
});

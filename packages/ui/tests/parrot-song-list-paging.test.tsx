// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ParrotSongList } from "../src/parrot/library";
import { useParrotPlaylistEditor } from "../src/parrot/playlists";
import { PARROT_LIKED_PLAYLIST_ID, type ParrotAlbumRow, type ParrotListedTrack } from "@space/parrot-core";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TAG = "[parrot-song-list-window]";
type Song = { id: string; title: string; artistName: string; albumTitle: string; durationMs: number };
const songs = (n: number): Song[] => Array.from({ length: n }, (_, i) => ({ id: `s${i}`, title: `Song ${i}`, artistName: "Artist", albumTitle: "Album", durationMs: 1000 }));
const labels = { song: "Song", artist: "Artist", album: "Album", time: "Time", unknownArtist: "?", play: (title: string) => `Play ${title}`, pause: (title: string) => `Pause ${title}`, missing: "Missing" };

/**
 * A pretend layout, as jsdom draws none: a page that scrolls (`page`) `view` px tall, the list `HEADER` px below the
 * page's top, a song row `ROW` px tall and a missing song's row `MISSING_ROW` px. `scrollTo` moves the page and fires
 * its scroll event.
 */
const HEADER = 50;
const ROW = 40;
const MISSING_ROW = 30;
const layout = { scrolled: 0, view: 600 };
const realRect = Element.prototype.getBoundingClientRect;
const rect = (top: number, height: number, width = 800) => ({ top, bottom: top + height, height, left: 0, right: width, width, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
function fakeLayout() {
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const testId = this.getAttribute("data-testid");
    if (testId === "page") return rect(0, layout.view);
    if (testId === "library-tracks") return rect(HEADER - layout.scrolled, this.childElementCount * ROW);
    if (this.hasAttribute("data-row-index")) return rect(0, testId === "library-missing-track" ? MISSING_ROW : ROW);
    return rect(0, 0, 0);
  };
}

describe("[parrot] song list windowing on a big library (PAR-PERF-01, #5510)", () => {
  let container: HTMLDivElement;
  let page: HTMLDivElement;
  let root: Root;
  const realFrame = globalThis.requestAnimationFrame;
  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    // The page that scrolls, as the app's main area: the list is inside it, not a scroll box of its own.
    page = document.createElement("div");
    page.style.overflowY = "auto";
    page.setAttribute("data-testid", "page");
    container.appendChild(page);
    root = createRoot(page);
    layout.scrolled = 0;
    layout.view = 600;
    globalThis.requestAnimationFrame = (callback: FrameRequestCallback) => {
      callback(0);
      return 0;
    };
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    Element.prototype.getBoundingClientRect = realRect;
    globalThis.requestAnimationFrame = realFrame;
  });

  const drawn = () => [...page.querySelectorAll<HTMLElement>("[data-row-index]")];
  const indexes = () => drawn().map((row) => Number(row.getAttribute("data-row-index")));
  const spacer = (which: "before" | "after") => Number.parseFloat(page.querySelector<HTMLElement>(`[data-testid="library-tracks-${which}"]`)?.style.height || "0");
  const scrollTo = (y: number) =>
    act(() => {
      layout.scrolled = y;
      page.dispatchEvent(new Event("scroll"));
    });
  const snapshot = (step: string) => {
    const at = indexes();
    console.info(TAG, step, { rows: at.length, first: at[0], last: at.at(-1), before: spacer("before"), after: spacer("after"), drawnAttr: page.querySelector('[data-testid="library-tracks"]')?.getAttribute("data-rows-drawn") });
    return at;
  };
  const list = (tracks: Song[]) => <ParrotSongList tracks={tracks} labels={labels} playingId={undefined} playing={false} showAlbum={false} onPlay={() => undefined} onToggle={() => undefined} />;

  // @req PAR-PERF-01
  it("100,000 songs: about one screen of rows exists at the top, the middle and the end, and the spacers keep the full length", () => {
    fakeLayout();
    const all = songs(100_000);
    const started = performance.now();
    act(() => root.render(list(all)));
    console.info(TAG, "first draw of 100,000 in", Math.round(performance.now() - started), "ms");
    const screen = layout.view / ROW;
    const check = (step: string, first: number) => {
      const at = snapshot(step);
      // A screen (15 rows) plus 10 rows of overscan on each side, never more.
      expect(at.length).toBeGreaterThanOrEqual(screen);
      expect(at.length).toBeLessThanOrEqual(screen + 2 * 10 + 2);
      expect(at[0]).toBe(first);
      expect(at).toEqual(Array.from({ length: at.length }, (_, k) => first + k));
      expect(drawn()[0].textContent).toContain(`Song ${first}`);
      expect(spacer("before")).toBe(first * ROW);
      expect(spacer("before") + at.length * ROW + spacer("after")).toBe(100_000 * ROW);
    };
    check("top", 0);
    const middle = 50_000 * ROW + HEADER;
    const tick = performance.now();
    scrollTo(middle);
    console.info(TAG, "scroll to the middle drew in", Math.round(performance.now() - tick), "ms");
    check("middle", 50_000 - 10);
    scrollTo(100_000 * ROW + HEADER - layout.view);
    const end = snapshot("end");
    expect(end.at(-1)).toBe(99_999);
    expect(spacer("after")).toBe(0);
    expect(drawn().at(-1)?.textContent).toContain("Song 99999");
    scrollTo(0);
    check("back at the top", 0);
  });

  // @req PAR-PERF-01
  it("a new sort orders all 3,000 songs, not the rows drawn: the last song comes to the top", () => {
    fakeLayout();
    layout.view = 200;
    const all = songs(3_000);
    act(() => root.render(list(all)));
    const before = snapshot("sorted A to Z");
    expect(before.length).toBeLessThan(30);
    expect(drawn()[0].textContent).toContain("Song 0");
    expect(page.textContent).not.toContain("Song 2999");
    // The app sorts the whole list (parrot-core) and hands it over; the list draws the slice of the new order.
    act(() => root.render(list([...all].reverse())));
    snapshot("sorted Z to A");
    expect(drawn()[0].textContent).toContain("Song 2999");
    expect(drawn()[0].getAttribute("aria-rowindex")).toBe("1");
    expect(page.querySelector('[data-testid="library-tracks"]')?.getAttribute("aria-rowcount")).toBe("3000");
  });

  // @req PAR-PERF-01
  it("an album's greyed missing songs, shorter rows, are windowed with the others and the spacers add their measured heights", () => {
    fakeLayout();
    layout.view = 200;
    const owned = songs(400);
    // Every fifth row is a missing song, as an album page slots them in.
    const rows: ParrotAlbumRow<Song>[] = [];
    owned.forEach((track, index) => {
      rows.push({ kind: "owned", track, index });
      if (index % 4 === 3) rows.push({ kind: "missing", listed: { disc: 1, number: 1000 + index, title: `Gone ${index}`, durationMs: 1000 } as ParrotListedTrack });
    });
    act(() => root.render(<ParrotSongList tracks={owned} rows={rows} labels={labels} playingId={undefined} playing={false} showAlbum={false} onPlay={() => undefined} onToggle={() => undefined} />));
    snapshot("album top");
    expect(page.querySelectorAll('[data-testid="library-missing-track"]').length).toBeGreaterThan(0);
    // Scroll down a screen at a time, so each row is measured as it passes.
    const height = (i: number) => (rows[i].kind === "missing" ? MISSING_ROW : ROW);
    for (let y = 0; y < 5_000; y += 150) scrollTo(y);
    const at = snapshot("album after scrolling");
    // The screen holds at most 200 / 30 ≈ 7 rows; with 10 of overscan each side, never more than 29.
    expect(at.length).toBeLessThanOrEqual(Math.ceil(layout.view / MISSING_ROW) + 2 * 10 + 2);
    let above = 0;
    for (let i = 0; i < at[0]; i++) above += height(i);
    expect(spacer("before")).toBeCloseTo(above, 5);
    expect(drawn().some((row) => row.getAttribute("data-testid") === "library-missing-track")).toBe(true);
  });

  // @req PAR-PERF-01
  it("a fling through 100,000 rows of differing heights settles at each stop: no endless re-measure, the rows on screen drawn", () => {
    // Heights the first guess does not know (30–58 px, mixed), as a narrow window's wrapped titles. Chrome's scroll
    // anchoring then moved the page by every change of the spacer above, which moved the slice again, and so on until
    // React gave up (#185, the list vanished). The pretend layout does the same anchoring, unless the list opts out.
    const heightOf = (i: number) => 30 + ((i * 37) % 29);
    fakeLayout();
    // A short window (5 rows of 44 px or so, plus 10 of overscan each side), so each stop draws fewer rows.
    layout.view = 200;
    let lastBefore: number | undefined;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      const testId = this.getAttribute("data-testid");
      if (testId === "page") return rect(0, layout.view);
      if (testId === "library-tracks") {
        const before = spacer("before");
        const anchored = !(this as HTMLElement).style.overflowAnchor;
        if (anchored && lastBefore !== undefined && before !== lastBefore && layout.scrolled > 0) layout.scrolled += before - lastBefore;
        lastBefore = before;
        return rect(HEADER - layout.scrolled, this.childElementCount * ROW);
      }
      const mark = this.getAttribute("data-row-index");
      return mark === null ? rect(0, 0, 0) : rect(0, heightOf(Number(mark)));
    };
    const errors: unknown[] = [];
    const realError = console.error;
    console.error = (...args: unknown[]) => {
      errors.push(args[0]);
      realError(...args);
    };
    const started = performance.now();
    try {
      act(() => root.render(list(songs(100_000))));
      // 12 stops a long jump apart (90,000 px, about 2,000 rows): each stop draws only rows never measured, so the
      // spacer above changes at every stop, which is what set off the loop (with the list's anchoring left on, this
      // test still fails with React's "Maximum update depth exceeded"). More stops only add jsdom render time: 60 stops
      // of a 600 px window took 4–7 s against vitest's 5 s on a busy runner.
      let renders = 0;
      for (let y = 0; y < 7_500 * 12; y += 7_500) {
        scrollTo(y);
        renders++;
        const at = indexes();
        expect(at.length).toBeGreaterThan(0);
        expect(at).toEqual(Array.from({ length: at.length }, (_, k) => at[0] + k));
        // The drawn rows cover the visible area: the spacer above ends at or before the screen's top, and the rows
        // reach its bottom.
        const top = y - HEADER;
        let drawnHeight = 0;
        for (const i of at) drawnHeight += heightOf(i);
        expect(spacer("before")).toBeLessThanOrEqual(Math.max(top, 0) + 0.5);
        expect(spacer("before") + drawnHeight).toBeGreaterThanOrEqual(Math.min(top + layout.view, spacer("before") + drawnHeight + spacer("after")) - 0.5);
      }
      snapshot(`after a fling of ${renders} stops in ${Math.round(performance.now() - started)} ms`);
      expect(errors).toEqual([]);
    } finally {
      console.error = realError;
    }
    // 60 stops over 100,000 rows render synchronously: a loaded CI runner took over vitest's 5 s default
    // (quick checks 63120). The test proves correctness, not speed; the speed is measured on a real build.
  }, 30_000);

  it("with no layout to read, the list draws a bounded first slice, never the whole list", () => {
    act(() => root.render(list(songs(450))));
    const at = snapshot("no layout, 450 songs");
    expect(at).toHaveLength(100);
    expect(spacer("after")).toBeGreaterThan(0);
  });

  it("a short list is drawn whole, with no spacers", () => {
    act(() => root.render(list(songs(12))));
    expect(drawn()).toHaveLength(12);
    expect(page.querySelector('[data-testid="library-tracks-before"]')).toBeNull();
    expect(page.querySelector('[data-testid="library-tracks-after"]')).toBeNull();
  });

  // @req PAR-PL-04
  it("each row's heart reads Liked songs from one set: 2,000 liked of 10,000 draw the right hearts", () => {
    const all = songs(10_000);
    const liked = all.filter((_, i) => i % 5 === 0).map((song) => song.id);
    const playlists = [{ id: PARROT_LIKED_PLAYLIST_ID, name: "", trackIds: liked, trackCount: liked.length, createdAt: 0, updatedAt: 0 }];
    function Hearts() {
      const editor = useParrotPlaylistEditor({ playlists, save: async () => ({ ok: true }), t: (key) => key, detail: () => "", notify: () => undefined });
      return <ParrotSongList tracks={all} labels={labels} playingId={undefined} playing={false} showAlbum={false} onPlay={() => undefined} onToggle={() => undefined} actions={(track) => editor.heart(track.id, { size: "sm", testId: "song-like" })} />;
    }
    const started = performance.now();
    act(() => root.render(<Hearts />));
    console.info(TAG, "rows with hearts drawn in", Math.round(performance.now() - started), "ms");
    const hearts = [...page.querySelectorAll('[data-testid="song-like"]')];
    expect(hearts).toHaveLength(100);
    const pressed = hearts.map((heart) => heart.getAttribute("aria-pressed") === "true");
    expect(pressed.filter(Boolean)).toHaveLength(20);
    expect(pressed[0]).toBe(true);
    expect(pressed[1]).toBe(false);
  });
});

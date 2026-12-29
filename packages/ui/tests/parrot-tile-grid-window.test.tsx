// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PARROT_TILE_REM } from "../src/parrot/library";
import { tileColumns, WindowedTileGrid } from "../src/windowed-tile-grid";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TAG = "[parrot-tile-grid-window]";
type Album = { id: string; title: string };
const albums = (n: number): Album[] => Array.from({ length: n }, (_, i) => ({ id: `al-${i}`, title: `Album ${i}` }));

/**
 * A pretend layout, as jsdom draws none: a page that scrolls (`page`) `view` px tall, the grid `HEADER` px below the
 * page's top and `WIDTH` px wide (7 album columns at 16 px a rem: (1320 + 24) / (168 + 24) = 7), a row of tiles `ROW`
 * px tall with its gap. Scrolling moves the page and fires its scroll event.
 */
const HEADER = 50;
const ROW = 240;
const WIDTH = 1320;
const COLUMNS = 7;
const layout = { scrolled: 0, view: 900, width: WIDTH };
/** Three columns make wider, so taller, tiles than seven. */
const TALL_ROW = 500;
const realRect = Element.prototype.getBoundingClientRect;
const rect = (top: number, height: number, width = WIDTH) => ({ top, bottom: top + height, height, left: 0, right: width, width, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
function fakeLayout() {
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const testId = this.getAttribute("data-testid");
    if (testId === "page") return rect(0, layout.view);
    if (testId === "library-albums") return rect(HEADER - layout.scrolled, this.childElementCount * ROW, layout.width);
    if (this.hasAttribute("data-row-index")) return rect(0, this.parentElement?.getAttribute("data-columns") === "3" ? TALL_ROW : ROW);
    return rect(0, 0, 0);
  };
}

describe("[parrot] album grid windowing on a big library (PAR-PERF-01, #5510)", () => {
  let container: HTMLDivElement;
  let page: HTMLDivElement;
  let root: Root;
  const realFrame = globalThis.requestAnimationFrame;
  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    // The page that scrolls, as the app's main area: the grid is inside it, not a scroll box of its own.
    page = document.createElement("div");
    page.style.overflowY = "auto";
    page.setAttribute("data-testid", "page");
    container.appendChild(page);
    root = createRoot(page);
    layout.scrolled = 0;
    layout.view = 900;
    layout.width = WIDTH;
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

  const grid = () => page.querySelector<HTMLElement>('[data-testid="library-albums"]');
  const rows = () => [...page.querySelectorAll<HTMLElement>("[data-row-index]")].map((row) => Number(row.getAttribute("data-row-index")));
  const tiles = () => [...page.querySelectorAll<HTMLElement>('[data-testid="tile"]')].map((tile) => tile.textContent ?? "");
  const spacer = (which: "before" | "after") => Number.parseFloat(page.querySelector<HTMLElement>(`[data-testid="library-albums-${which}"]`)?.style.height || "0");
  const scrollTo = (y: number) =>
    act(() => {
      layout.scrolled = y;
      page.dispatchEvent(new Event("scroll"));
    });
  const snapshot = (step: string) => {
    const at = rows();
    const drawn = tiles();
    console.info(TAG, step, { rows: at.length, firstRow: at[0], lastRow: at.at(-1), tiles: drawn.length, firstTile: drawn[0], lastTile: drawn.at(-1), before: spacer("before"), after: spacer("after"), drawnAttr: grid()?.getAttribute("data-rows-drawn"), columns: grid()?.getAttribute("data-columns") });
    return at;
  };
  const draw = (list: Album[]) =>
    act(() =>
      root.render(
        <WindowedTileGrid
          minRem={PARROT_TILE_REM.album}
          guessedRowPx={ROW}
          tag="parrot-tile-grid"
          guardClassName="aspect-square"
          items={list}
          testId="library-albums"
          tile={(album) => (
            <button key={album.id} type="button" data-testid="tile">
              {album.title}
            </button>
          )}
        />
      )
    );

  it("the column count follows the CSS grid's auto-fill: 10.5rem album tiles, 9.5rem artist tiles, 1.5rem gaps", () => {
    expect(tileColumns(WIDTH, PARROT_TILE_REM.album, 16)).toBe(7);
    expect(tileColumns(600, PARROT_TILE_REM.album, 16)).toBe(3);
    expect(tileColumns(100, PARROT_TILE_REM.album, 16)).toBe(1);
    expect(tileColumns(WIDTH, PARROT_TILE_REM.artist, 16)).toBe(7);
    expect(tileColumns(1400, PARROT_TILE_REM.artist, 16)).toBe(8);
    // No layout yet: a 1440 px window's seven.
    expect(tileColumns(0, PARROT_TILE_REM.album, 16)).toBe(7);
  });

  // @req PAR-PERF-01
  it("3,000 albums: only the rows of tiles on screen exist, the right ones after a scroll, and the spacers keep the full length", () => {
    fakeLayout();
    const all = albums(3_000);
    const totalRows = Math.ceil(3_000 / COLUMNS);
    const started = performance.now();
    draw(all);
    console.info(TAG, "first draw of 3,000 in", Math.round(performance.now() - started), "ms");
    expect(grid()?.getAttribute("data-columns")).toBe(String(COLUMNS));
    const check = (step: string, firstRow: number) => {
      const at = snapshot(step);
      // The screen (900 px, under 4 rows) plus 2 rows of overscan on each side, never more.
      expect(at.length).toBeGreaterThanOrEqual(Math.ceil(layout.view / ROW));
      expect(at.length).toBeLessThanOrEqual(Math.ceil(layout.view / ROW) + 2 * 2 + 1);
      expect(at[0]).toBe(firstRow);
      expect(at).toEqual(Array.from({ length: at.length }, (_, k) => firstRow + k));
      expect(tiles()).toEqual(Array.from({ length: at.length * COLUMNS }, (_, k) => `Album ${firstRow * COLUMNS + k}`));
      expect(spacer("before")).toBe(firstRow * ROW);
      expect(spacer("before") + at.length * ROW + spacer("after")).toBe(totalRows * ROW);
    };
    check("top", 0);
    // Scroll to row 200 (album 1,400): the slice starts the overscan's 2 rows above it.
    scrollTo(200 * ROW + HEADER);
    check("middle", 198);
    scrollTo(totalRows * ROW + HEADER - layout.view);
    snapshot("end");
    expect(rows().at(-1)).toBe(totalRows - 1);
    expect(tiles().at(-1)).toBe("Album 2999");
    expect(spacer("after")).toBe(0);
    scrollTo(0);
    check("back at the top", 0);
  });

  // @bugfix @regression-proof
  it("a narrower page counts no row at the height it had with seven columns, so a place far down can be restored", () => {
    fakeLayout();
    layout.width = 600;
    draw(albums(300));
    expect(grid()?.getAttribute("data-columns")).toBe("3");
    const at = snapshot("three columns");
    expect(spacer("before") + at.length * TALL_ROW + spacer("after")).toBe(100 * TALL_ROW);
  });

  // @req PAR-PERF-01
  it("a sort and a filter cover all 3,000 albums, not the tiles drawn", () => {
    fakeLayout();
    const all = albums(3_000);
    draw(all);
    snapshot("A to Z");
    expect(tiles()[0]).toBe("Album 0");
    expect(page.textContent).not.toContain("Album 2999");
    // The app sorts the whole list and hands it over; the grid draws the first rows of the new order.
    draw([...all].reverse());
    snapshot("Z to A");
    expect(tiles()[0]).toBe("Album 2999");
    expect(tiles()[COLUMNS]).toBe(`Album ${2999 - COLUMNS}`);
    // A filter keeping every 7th album: the far end's matches are in the list, and scrolling reaches them.
    const kept = all.filter((_, i) => i % 7 === 0);
    draw(kept);
    snapshot("every 7th");
    expect(grid()?.getAttribute("data-tiles")).toBe(String(kept.length));
    expect(tiles().slice(0, 3)).toEqual(["Album 0", "Album 7", "Album 14"]);
    scrollTo(Math.ceil(kept.length / COLUMNS) * ROW + HEADER - layout.view);
    snapshot("every 7th, end");
    expect(tiles().at(-1)).toBe("Album 2996");
    // A filter matching only albums at the far end draws them from the top.
    draw(all.filter((_, i) => i >= 2_990));
    scrollTo(0);
    snapshot("last ten");
    expect(tiles()).toEqual(Array.from({ length: 10 }, (_, k) => `Album ${2_990 + k}`));
  });
});

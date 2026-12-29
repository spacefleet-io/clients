/**
 * Windowing for the apps' long lists (PAR-PERF-01): Parrot's song lists, and any grid of tiles by row of tiles
 * (`windowed-tile-grid.tsx`). Of a list of any length, only the rows on screen and a few around them exist in the page;
 * a spacer above and one below stand in for the rest, so the scrollbar keeps the whole list's length. The list scrolls
 * with its page (the nearest scrolling ancestor, or the window), not in a box of its own, so the hook reads where the
 * list sits in that scroller's visible area at each scroll and resize.
 *
 * Rows may differ in height (an album's greyed missing songs, the narrow layout's buttons line): each drawn row is
 * measured, and rows never drawn count as the average of those measured. The list hands over the whole sorted,
 * filtered list; this only picks which slice of it to draw, so sorting and filtering always cover every song.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

/** A song row's height before any row was measured: about 44 px (32 px button, 6 px above and below). */
const GUESSED_ROW_PX = 44;
/** Song rows drawn beyond each edge of the visible area, so a quick scroll does not show the spacer's blank. */
const OVERSCAN_ROWS = 10;
/** Song rows drawn when the page gives no layout to read (first draw, a hidden list, unit tests without layout). */
export const UNMEASURED_ROWS = 100;
/** The attribute each drawn row carries with its place in the list (`data-row-index`), so the hook can measure it. */
const ROW_INDEX_ATTR = "data-row-index";

export type WindowedRows = {
  /** First row drawn. */
  start: number;
  /** One past the last row drawn. */
  end: number;
  /** The spacers' heights in px: the rows not drawn above and below. */
  before: number;
  after: number;
};

export type WindowedRowsOptions = {
  /** The console tag of the hook's logs, naming the list. */
  tag?: string;
  /** A row's height in px before any row was measured. */
  guessedRowPx?: number;
  /** Rows drawn beyond each edge of the visible area. */
  overscanRows?: number;
  /** Rows drawn when the page gives no layout to read. */
  unmeasuredRows?: number;
  /** Items a row holds; when it changes, every height measured before is of another row and is forgotten. */
  perRow?: number;
};

/** The element the list scrolls with: its nearest scrolling ancestor; null: the window. */
const scrollerOf = (element: HTMLElement): HTMLElement | null => {
  let at = element.parentElement;
  while (at && at !== document.body && at !== document.documentElement) {
    if (/(auto|scroll|overlay)/.test(getComputedStyle(at).overflowY)) return at;
    at = at.parentElement;
  }
  return null;
};

/**
 * Which of `count` rows to draw. Put `ref` on the element that holds the rows (and the two spacers), mark each row
 * with `ROW_INDEX_ATTR`, and draw a `before`-high spacer above rows `start`…`end - 1` and an `after`-high one below.
 * The defaults suit a song list; a grid of tiles passes its own (rows of tiles are taller and each holds several).
 */
export function useWindowedRows(
  count: number,
  { tag = "parrot-song-list", guessedRowPx = GUESSED_ROW_PX, overscanRows = OVERSCAN_ROWS, unmeasuredRows = UNMEASURED_ROWS, perRow = 1 }: WindowedRowsOptions = {}
) {
  const [list, setList] = useState<HTMLElement | null>(null);
  const [range, setRange] = useState<WindowedRows>(() => {
    // The first draw, before any layout is read: only as many rows as the window's height can show (plus the
    // overscan), so a 100,000-song list's first frame draws and lays out a screenful, not `unmeasuredRows` (PAR-PERF-01).
    const fit = typeof window !== "undefined" && window.innerHeight > 0 ? Math.ceil(window.innerHeight / guessedRowPx) + 2 * overscanRows : unmeasuredRows;
    const end = Math.min(count, unmeasuredRows, fit);
    return { start: 0, end, before: 0, after: (count - end) * guessedRowPx };
  });
  // Measured heights by row; 0: never drawn. Their sum and number give the guess for the others.
  const sizes = useRef(new Float64Array(0));
  const measured = useRef({ sum: 0, n: 0 });
  const width = useRef(0);
  const scroller = useRef<HTMLElement | null>(null);
  const countRef = useRef(count);
  countRef.current = count;
  const measuredPerRow = useRef(perRow);
  const perRowRef = useRef(perRow);
  perRowRef.current = perRow;

  const update = useCallback(() => {
    if (!list) return;
    const total = countRef.current;
    if (measuredPerRow.current !== perRowRef.current) {
      measuredPerRow.current = perRowRef.current;
      sizes.current = new Float64Array(total);
      measured.current = { sum: 0, n: 0 };
    }
    if (sizes.current.length !== total) {
      const kept = new Float64Array(total);
      kept.set(sizes.current.subarray(0, Math.min(total, sizes.current.length)));
      sizes.current = kept;
      let sum = 0;
      let n = 0;
      for (const size of kept)
        if (size > 0) {
          sum += size;
          n++;
        }
      measured.current = { sum, n };
    }
    const heights = sizes.current;
    for (const row of list.children) {
      const mark = row.getAttribute(ROW_INDEX_ATTR);
      const at = Number(mark);
      if (mark === null || !(at < total)) continue;
      const height = row.getBoundingClientRect().height;
      if (height <= 0) continue;
      if (heights[at] > 0) measured.current.sum += height - heights[at];
      else {
        measured.current.sum += height;
        measured.current.n++;
      }
      heights[at] = height;
    }
    const guess = measured.current.n ? measured.current.sum / measured.current.n : guessedRowPx;
    const sizeOf = (i: number) => heights[i] || guess;

    const box = list.getBoundingClientRect();
    const view = scroller.current?.getBoundingClientRect();
    const viewTop = Math.max(view ? view.top : 0, 0);
    const viewBottom = Math.min(view ? view.bottom : window.innerHeight, window.innerHeight);
    let next: WindowedRows;
    if (!(viewBottom > viewTop) || (box.width === 0 && box.height === 0 && box.top === 0)) {
      // No layout to read: a bounded first slice, never the whole list.
      const end = Math.min(total, unmeasuredRows);
      let after = 0;
      for (let i = end; i < total; i++) after += sizeOf(i);
      next = { start: 0, end, before: 0, after };
    } else {
      // The visible area in the list's own coordinates, widened by the overscan.
      const over = overscanRows * guess;
      const from = viewTop - box.top - over;
      const to = viewBottom - box.top + over;
      let y = 0;
      let i = 0;
      while (i < total && y + sizeOf(i) <= from) y += sizeOf(i++);
      const start = i;
      const before = y;
      while (i < total && y < to) y += sizeOf(i++);
      const end = i;
      let after = 0;
      for (; i < total; i++) after += sizeOf(i);
      next = { start, end, before, after };
    }
    setRange((was) =>
      was.start === next.start && was.end === next.end && Math.abs(was.before - next.before) < 0.5 && Math.abs(was.after - next.after) < 0.5 ? was : next
    );
  }, [list, guessedRowPx, overscanRows, unmeasuredRows]);

  // After each draw: measure the rows just drawn and pick the slice again, before the browser paints.
  useLayoutEffect(update);

  useEffect(() => {
    if (!list) return;
    scroller.current = scrollerOf(list);
    const target: HTMLElement | Window = scroller.current ?? window;
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        update();
      });
    };
    target.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    // A new width (window resized, side panel opened) can change every row's height: measure again from scratch.
    const resized =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(() => {
            const now = list.getBoundingClientRect().width;
            if (Math.abs(now - width.current) >= 1) {
              if (width.current) {
                console.info(`[${tag}] width changed, measuring rows again`, { was: width.current, now });
                sizes.current = new Float64Array(countRef.current);
                measured.current = { sum: 0, n: 0 };
              }
              width.current = now;
            }
            onScroll();
          });
    resized?.observe(list);
    if (scroller.current) resized?.observe(scroller.current);
    console.info(`[${tag}] windowing on`, { rows: countRef.current, scroller: scroller.current ? "page" : "window" });
    update();
    return () => {
      target.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      resized?.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [list, update, tag]);

  // A shorter list (a filter) may leave the slice past its end until the next measure: clamp it for this draw.
  const end = Math.min(range.end, count);
  const start = Math.min(range.start, end);
  return { ...range, start, end, ref: setList };
}

/** A grid of tiles of any length, shared by the apps' libraries: Parrot's albums and artists, Dodo's books. */
import { useCallback, useLayoutEffect, useState, type ReactNode } from "react";
import { GuardedItems } from "./render-boundary";
import { useWindowedRows } from "./windowed-rows";

/** The gap between tiles, in rem (`gap-6`). */
const TILE_GAP_REM = 1.5;

/**
 * How many tiles a row of `width` px holds, as CSS grid's `repeat(auto-fill, minmax(<minRem>rem, 1fr))` with a 1.5rem
 * gap counts them. No width yet (first draw, no layout): seven, as a 1440 px window shows.
 */
export function tileColumns(width: number, minRem: number, remPx: number) {
  if (!(width > 0)) return 7;
  return Math.max(1, Math.floor((width + TILE_GAP_REM * remPx) / ((minRem + TILE_GAP_REM) * remPx)));
}

/**
 * Only the rows of tiles on screen and two around them exist in the page (PAR-PERF-01, #5510); spacers stand in for the
 * others, so the scrollbar keeps the whole grid's length. Mounting all of a 100,000-song library's ~5,000 album tiles
 * at once froze the window for a quarter of a second at each switch of tab. `items` is the whole sorted, filtered
 * list, so sorting and filtering always cover every tile; `tile` draws one (with its key) and gets its place in `items`.
 */
export function WindowedTileGrid<T>({
  items,
  tile,
  minRem,
  guessedRowPx,
  tag,
  guardClassName,
  testId,
}: {
  items: readonly T[];
  tile: (item: T, index: number) => ReactNode;
  /** A tile's least width in rem. */
  minRem: number;
  /** A row's height in px, its gap included, before any row was measured. */
  guessedRowPx: number;
  /** The console tag of the grid's logs, naming the app's grid. */
  tag: string;
  /** The shape of the placeholder a tile that throws leaves in its cell. */
  guardClassName: string;
  testId: string;
}) {
  const [box, setBox] = useState<HTMLElement | null>(null);
  const [columns, setColumns] = useState(7);
  const rowCount = Math.ceil(items.length / columns);
  // Two rows beyond each edge keep a keyboard's next tile in the page.
  const { start, end, before, after, ref: rowsRef } = useWindowedRows(rowCount, { tag, guessedRowPx, overscanRows: 2, unmeasuredRows: 6, perRow: columns });
  const ref = useCallback(
    (element: HTMLElement | null) => {
      setBox(element);
      rowsRef(element);
    },
    [rowsRef]
  );
  useLayoutEffect(() => {
    if (!box) return;
    const measure = () => {
      const remPx = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const next = tileColumns(box.getBoundingClientRect().width, minRem, remPx);
      setColumns((was) => {
        if (was !== next) console.info(`[${tag}] columns`, { grid: testId, was, now: next, tiles: items.length });
        return next;
      });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const resized = new ResizeObserver(measure);
    resized.observe(box);
    return () => resized.disconnect();
  }, [box, minRem, tag, testId, items.length]);

  const rows: ReactNode[] = [];
  for (let r = start; r < end; r++) {
    const first = r * columns;
    rows.push(
      <ul key={r} data-row-index={r} className="grid gap-6 pb-6" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
        {/* UX-CRASH-01: a tile that throws shows a placeholder in its cell; the other tiles stay. */}
        <GuardedItems name={testId} className={guardClassName}>
          {items.slice(first, first + columns).map((item, k) => tile(item, first + k))}
        </GuardedItems>
      </ul>
    );
  }
  return (
    <div ref={ref} style={{ overflowAnchor: "none" }} data-testid={testId} data-columns={columns} data-tiles={items.length} data-rows-drawn={end - start}>
      <div style={{ height: before }} aria-hidden data-testid={`${testId}-before`} />
      {rows}
      <div style={{ height: after }} aria-hidden data-testid={`${testId}-after`} />
    </div>
  );
}

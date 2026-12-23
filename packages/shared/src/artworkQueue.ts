/**
 * Which cover is downloaded next (UX-WAIT-07). Every Badger app downloads a cover from the user's storage only
 * when its decrypted copy is not on the device; those downloads, and only those, go through this queue, so a cover
 * already on the device never waits behind one that is not.
 *
 * A tile tells the queue where it stands with `watch`; the place is a function read each time a download may start, so
 * scrolling a cover into view is enough to bring it to the front. A cover no tile ever showed (the glow behind the hero,
 * a page's backdrop, the player's picture) starts at once, whatever is running. A cover whose tiles have all gone before
 * its turn is never downloaded; one whose tiles left even before the ask (a fast scroll, during the look in the local
 * cache) waits behind all the others, since something other than a tile may be what asks for it.
 */

/** Covers downloaded at once in a browser engine: more does not finish sooner there, fewer than 4 finishes later. */
export const ARTWORK_DOWNLOADS = 8;
/**
 * Covers downloaded at once on a phone or TV. Each download opens its own connection and those open side by side there,
 * so a low limit makes the whole Home slower and no limit makes the visible covers wait for all the others.
 */
export const ARTWORK_DOWNLOADS_NATIVE = 64;
/** A download still running after this long gives its place to the next cover, so a stuck one never holds up the rest. */
export const ARTWORK_SLOT_MS = 15_000;

export type ArtworkPlace = {
  /** Its row is within the height of the window. */
  onScreen: boolean;
  /** Not hidden by its row's sideways scroll. */
  inRow: boolean;
  /** Smaller comes first: the height on the page, or how far the row is from the window. */
  row: number;
  column: number;
};

export type ArtworkRect = { left: number; top: number; width: number; height: number };

const UNKNOWN_PLACE: ArtworkPlace = { onScreen: false, inRow: true, row: Number.MAX_SAFE_INTEGER, column: 0 };

/** Where a tile stands, from its box in the window and the sides of the row that scrolls it (the window by default). */
export const artworkPlaceIn = (
  box: ArtworkRect | null | undefined,
  view: { width: number; height: number },
  row: { left: number; right: number } = { left: 0, right: view.width },
): ArtworkPlace => {
  if (!box || box.width <= 0 || box.height <= 0) return UNKNOWN_PLACE;
  const bottom = box.top + box.height;
  const onScreen = bottom > 0 && box.top < view.height;
  const distance = box.top >= view.height ? box.top - view.height : -bottom;
  return {
    onScreen,
    // A pixel of tolerance: a tile that only touches the edge shows nothing.
    inRow: box.left + box.width > row.left + 1 && box.left < row.right - 1,
    row: Math.round(onScreen ? box.top : distance),
    column: Math.round(box.left),
  };
};

/** Covers in their row's visible part before the ones scrolled out of it; then the window's rows; then top to bottom. */
export const compareArtworkPlaces = (a: ArtworkPlace, b: ArtworkPlace): number =>
  Number(b.inRow) - Number(a.inRow) || Number(b.onScreen) - Number(a.onScreen) || a.row - b.row || a.column - b.column;

/** The cover's tiles all went away before its turn: nothing was downloaded. */
export class ArtworkDownloadDropped extends Error {
  constructor() {
    super("artwork download dropped");
    this.name = "ArtworkDownloadDropped";
  }
}

export type ArtworkQueueLog = (event: string, detail: Record<string, unknown>) => void;

export type ArtworkQueue = {
  /** Says where a tile showing `key` stands; the function is read again before each download. Returns the unwatch. */
  watch(key: string, place: () => ArtworkPlace): () => void;
  /** Downloads `key` when its turn comes. Two asks for one key share one download. */
  run<T>(key: string, download: () => Promise<T>): Promise<T>;
  /** Drops every waiting download (sign-out, another library). */
  release(): void;
};

type Waiting = { key: string; hadTile: boolean; start: () => void; drop: () => void };

export const createArtworkQueue = (options: { limit?: number; log?: ArtworkQueueLog } = {}): ArtworkQueue => {
  const limit = Math.max(1, options.limit ?? ARTWORK_DOWNLOADS);
  const { log } = options;
  const places = new Map<string, Set<() => ArtworkPlace>>();
  const everShown = new Set<string>();
  const asked = new Map<string, Promise<unknown>>();
  let waiting: Waiting[] = [];
  let running = 0;
  let pumpDue = false;
  // The current burst, for one summary line once nothing is left to download.
  let burst = { startedAt: 0, done: 0, failed: 0, dropped: 0 };

  const placeOf = (key: string): ArtworkPlace | null => {
    let best: ArtworkPlace | null = null;
    for (const read of places.get(key) ?? []) {
      const place = read();
      if (!best || compareArtworkPlaces(place, best) < 0) best = place;
    }
    return best;
  };

  const pump = () => {
    if (running < limit && waiting.length > 0) {
      const kept: Array<{ entry: Waiting; place: ArtworkPlace }> = [];
      for (const entry of waiting) {
        const place = placeOf(entry.key) ?? (entry.hadTile ? null : UNKNOWN_PLACE);
        if (place) kept.push({ entry, place });
        else entry.drop();
      }
      kept.sort((a, b) => compareArtworkPlaces(a.place, b.place));
      const next = kept.splice(0, limit - running);
      waiting = kept.map(({ entry }) => entry);
      for (const { entry } of next) entry.start();
    }
    if (running === 0 && waiting.length === 0 && burst.startedAt > 0) {
      const { startedAt, ...counts } = burst;
      log?.("artwork.queue.empty", { ...counts, ms: Date.now() - startedAt });
      burst = { startedAt: 0, done: 0, failed: 0, dropped: 0 };
    }
  };

  // Tiles mounted together ask within one turn: choose once they all have.
  const pumpSoon = () => {
    if (pumpDue) return;
    pumpDue = true;
    setTimeout(() => {
      pumpDue = false;
      pump();
    }, 0);
  };

  return {
    watch(key, place) {
      const watchers = places.get(key) ?? new Set();
      places.set(key, watchers);
      watchers.add(place);
      everShown.add(key);
      return () => {
        watchers.delete(place);
        if (watchers.size === 0 && places.get(key) === watchers) places.delete(key);
      };
    },

    run<T>(key: string, download: () => Promise<T>): Promise<T> {
      const shared = asked.get(key);
      if (shared) return shared as Promise<T>;
      const askedAt = Date.now();
      if (burst.startedAt === 0) burst.startedAt = askedAt;
      // `new Promise`, not `Promise.withResolvers`: the phone's JavaScript engine may lack the latter.
      const task = new Promise<T>((resolve, reject) => {
        const settle = () => {
          if (asked.get(key) === task) asked.delete(key);
        };
        const start = () => {
          const startedAt = Date.now();
          let holdsSlot = true;
          running += 1;
          const freeSlot = () => {
            if (!holdsSlot) return;
            holdsSlot = false;
            clearTimeout(slotTimer);
            running -= 1;
          };
          const slotTimer = setTimeout(() => {
            log?.("artwork.queue.slow", { key, ms: Date.now() - startedAt });
            freeSlot();
            pump();
          }, ARTWORK_SLOT_MS);
          const finish = (ok: boolean) => {
            freeSlot();
            settle();
            burst[ok ? "done" : "failed"] += 1;
            log?.("artwork.queue.downloaded", { key, ok, waitMs: startedAt - askedAt, downloadMs: Date.now() - startedAt, waiting: waiting.length });
            pump();
          };
          download().then(
            (value) => {
              finish(true);
              resolve(value);
            },
            (error: unknown) => {
              finish(false);
              reject(error);
            },
          );
        };
        const drop = () => {
          settle();
          burst.dropped += 1;
          reject(new ArtworkDownloadDropped());
        };
        if (everShown.has(key)) {
          waiting.push({ key, hadTile: places.has(key), start, drop });
          pumpSoon();
        } else {
          start();
        }
      });
      asked.set(key, task);
      return task;
    },

    release() {
      const dropped = waiting;
      waiting = [];
      // A download still running ends on its own; an ask made from now on is a new one.
      asked.clear();
      everShown.clear();
      for (const key of places.keys()) everShown.add(key);
      for (const entry of dropped) entry.drop();
    },
  };
};

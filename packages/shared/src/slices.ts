/**
 * Long work on a phone's screen thread, cut into slices (PAR-PERF-01): the work is a generator whose every `yield` is
 * a point where it may pause, so a tap, a scroll or a key is answered before it goes on. Run at once (`allAtOnce`) it
 * is the very same work with the very same result, without the pauses.
 */
export type Slices<T> = Generator<void, T, void>;

/**
 * How many `allAtOnce` runs are under way. Work run at once never pauses, so its steps use the engine's own map and
 * sort (native, and faster than the sliced loops) for the very same result (PAR-PERF-01).
 */
let atOnce = 0;

export const allAtOnce = <T>(steps: Slices<T>): T => {
  atOnce++;
  try {
    for (;;) {
      const next = steps.next();
      if (next.done) return next.value;
    }
  } finally {
    atOnce--;
  }
};

/** How long one slice may hold the screen's thread before it pauses: within a 60 Hz frame and a half. */
export const SLICE_MS = 12;

/**
 * How sliced work went: its whole work, its longest slice (the longest the thread was held) and how many slices it took.
 * On Hermes (the phone apps) also the engine's garbage collections meanwhile: how many, their time, the bytes the work
 * allocated, the heap once done and how many collections ran within the longest slice, so a long slice is known to be
 * a collection or the work itself (PAR-PERF-01).
 */
export type SliceStats = {
  workMs: number;
  longestSliceMs: number;
  slices: number;
  gc?: { count: number; ms: number; allocatedMb: number; heapMb: number; inLongestSlice: number };
};

type EngineStats = { js_numGCs?: number; js_gcTime?: number; js_totalAllocatedBytes?: number; js_heapSize?: number };

/** Hermes' own global; absent in browsers, Node and Bun. */
declare const HermesInternal: { getInstrumentedStats?: () => EngineStats } | undefined;

/** The engine's own counters, on Hermes only (`null` elsewhere). */
const engineStats = (): EngineStats | null => (typeof HermesInternal === "undefined" ? null : (HermesInternal?.getInstrumentedStats?.() ?? null));

/**
 * Runs `steps` in slices of at most about `sliceMs`, pausing between them, then hands the result to `done`. Returns a
 * stop: the work is dropped and `done` is never called (newer work came).
 */
export const runInSlices = <T>(steps: Slices<T>, done: (value: T, stats: SliceStats) => void, sliceMs: number = SLICE_MS): (() => void) => {
  const stats: SliceStats = { workMs: 0, longestSliceMs: 0, slices: 0 };
  const first = engineStats();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slice = () => {
    const started = performance.now();
    const until = started + sliceMs;
    const before = first ? engineStats() : null;
    const count = () => {
      const took = performance.now() - started;
      stats.workMs += took;
      stats.slices += 1;
      const now = first && before ? engineStats() : null;
      if (first && before && now) {
        const gc = stats.gc ?? { count: 0, ms: 0, allocatedMb: 0, heapMb: 0, inLongestSlice: 0 };
        gc.count = (now.js_numGCs ?? 0) - (first.js_numGCs ?? 0);
        gc.ms = Math.round(((now.js_gcTime ?? 0) - (first.js_gcTime ?? 0)) * 1000);
        gc.allocatedMb = Math.round(((now.js_totalAllocatedBytes ?? 0) - (first.js_totalAllocatedBytes ?? 0)) / 1e5) / 10;
        gc.heapMb = Math.round((now.js_heapSize ?? 0) / 1e5) / 10;
        if (took > stats.longestSliceMs) gc.inLongestSlice = (now.js_numGCs ?? 0) - (before.js_numGCs ?? 0);
        stats.gc = gc;
      }
      stats.longestSliceMs = Math.max(stats.longestSliceMs, took);
    };
    for (;;) {
      const next = steps.next();
      if (next.done) {
        timer = undefined;
        count();
        done(next.value, stats);
        return;
      }
      if (performance.now() >= until) break;
    }
    count();
    timer = setTimeout(slice, 0);
  };
  timer = setTimeout(slice, 0);
  return () => {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    steps.return(undefined as never);
  };
};

/**
 * A text-keyed map split over many small maps. One map of a whole library's names (a few hundred thousand) grows in one
 * go, holding the thread for its whole size at once (12 ms on a computer, more on a phone); a small map grows quickly.
 * Made during `allAtOnce` work, which never pauses, it is one map: no text is hashed twice.
 */
export class TextShards<V> {
  private readonly shards = Array.from({ length: atOnce ? 1 : 64 }, () => new Map<string, V>());
  private shard(text: string): Map<string, V> {
    if (this.shards.length === 1) return this.shards[0]!;
    let hash = text.length;
    for (let at = Math.max(0, text.length - 4); at < text.length; at++) hash = (hash * 31 + text.charCodeAt(at)) | 0;
    return this.shards[hash & 63]!;
  }
  get(text: string): V | undefined {
    return this.shard(text).get(text);
  }
  has(text: string): boolean {
    return this.shard(text).has(text);
  }
  set(text: string, value: V): void {
    this.shard(text).set(text, value);
  }
}

/**
 * Units of work (items read, comparisons made) between two points where the work may pause. Small, because one unit
 * can be slow: on a phone a text comparison takes tens of microseconds, and 2,048 of them held the thread 91 ms.
 */
export const SLICE = 256;

/** `items.map(fn)` in slices. */
export function* mapSlices<T, U>(items: readonly T[], fn: (item: T) => U): Slices<U[]> {
  if (atOnce) return items.map(fn);
  const out = new Array<U>(items.length);
  for (let at = 0; at < items.length; at++) {
    out[at] = fn(items[at]!);
    if (at % SLICE === SLICE - 1) yield;
  }
  return out;
}

/** Runs of this many are put in order one by one before they are merged. */
const RUN = 32;

/**
 * A copy of `items` in the order of `compare`, a stable merge sort in slices: equal items keep their given order, as
 * with `Array.prototype.sort`, so the same comparison gives the very same list.
 */
export function* sortSlices<T>(items: readonly T[], compare: (left: T, right: T) => number): Slices<T[]> {
  // The engine's sort is stable too (ES2019), so the same comparison gives the very same list.
  if (atOnce) return items.slice().sort(compare);
  const n = items.length;
  let from = yield* mapSlices(items, (item) => item);
  let to = new Array<T>(n);
  let work = 0;
  for (let start = 0; start < n; start += RUN) {
    const end = Math.min(start + RUN, n);
    for (let at = start + 1; at < end; at++) {
      const item = from[at]!;
      let back = at - 1;
      while (back >= start && compare(from[back]!, item) > 0) {
        from[back + 1] = from[back]!;
        back--;
        work++;
      }
      from[back + 1] = item;
      if (++work >= SLICE) {
        work = 0;
        yield;
      }
    }
  }
  for (let width = RUN; width < n; width *= 2) {
    for (let left = 0; left < n; left += 2 * width) {
      const middle = Math.min(left + width, n);
      const right = Math.min(left + 2 * width, n);
      let a = left;
      let b = middle;
      let k = left;
      // The right run's item goes first only when it is strictly before: ties keep the left (earlier) one first.
      while (a < middle && b < right) {
        to[k++] = compare(from[b]!, from[a]!) < 0 ? from[b++]! : from[a++]!;
        if (++work >= SLICE) {
          work = 0;
          yield;
        }
      }
      while (a < middle) to[k++] = from[a++]!;
      while (b < right) to[k++] = from[b++]!;
    }
    [from, to] = [to, from];
  }
  return from;
}

/**
 * No screen is ever left blank (UX-CRASH-02, UX-CRASH-03): the platform-neutral half every app shares. No DOM, no
 * React Native, no router: each app hands in its own route table and its own probe.
 *
 * - `chooseScreenFallback`: where a user goes when the screen they are on cannot be shown (its content is gone, or it
 *   came out blank): the previous screen, else up the route path (`parentOf`), else Home. Never a screen whose route
 *   shape was just reported blank, never the same screen, and with `homeOnly` (a second fallback in a row) Home
 *   straight away. `null` when even Home is out: the user stays, so a fallback can never loop.
 * - `createScreenWatchdog`: tell it every route change (`route(path, { restored })`). `settleMs` after a change it asks
 *   the app's `probe` what the screen shows, one of four `ScreenProbe` states (each app writes its own probe):
 *   - `content`: something the user can read, see or press besides the app's chrome, even with a spinner or a
 *     progress bar next to it. Done with this route.
 *   - `loading`: a busy marker (spinner, progress bar, skeleton) and nothing else. Asked again every `settleMs`;
 *     `stuckMs` (60 s) of `loading` in a row since the route change is a dead end: reported as `stuck-loading`.
 *   - `dialog`: a dialog is open over the screen. Never counts, however long; asked again later, and the `loading`
 *     run starts over after it.
 *   - `blank`: none of the above. Reported as `blank`.
 *   A `blank` or `stuck-loading` screen is `report`ed once per route shape and reason per run (the app logs
 *   `blank.line` at ERROR, which becomes an error report when the user opted in) and the app is asked to `leave` it
 *   for the chosen fallback (every time, reported or not).
 * - `blankScreenLine` / `stuckLoadingLine`: those ERROR lines, the route shape written so the report scrubber keeps it
 *   (REL-LOG-06 drops anything shaped like a path, so `media/details` is written `media-details`).
 *
 * Route shapes are the app's own (`screenOf` in each app's `reportScreen.ts`): `media/details`, never an id.
 */

export type ScreenProbe = "content" | "loading" | "dialog" | "blank";
/** Why a screen is left: nothing on it, or a spinner alone for `stuckMs`. */
export type ScreenTroubleReason = "blank" | "stuck-loading";
export type ScreenFallbackKind = "previous" | "parent" | "home";
export type ScreenFallback = { path: string; kind: ScreenFallbackKind };

export type ScreenRoutes = {
  /** The route shape of a path (`/media/abc` → `media/details`): what reports name and what "the same screen" means. */
  shapeOf: (path: string) => string;
  /** The screen above a path on the way Home (`/media/abc` → `/media-library`), `null` at the top. */
  parentOf: (path: string) => string | null;
  home: string;
};

/** Longest walk up `parentOf`: a route table with a cycle cannot hang the app. */
const MAX_PARENT_STEPS = 8;

export const chooseScreenFallback = ({
  current,
  previous,
  shapeOf,
  parentOf,
  home,
  avoidShapes,
  homeOnly = false,
}: ScreenRoutes & {
  current: string;
  previous?: string | null;
  /** Route shapes just reported blank: never a landing place. */
  avoidShapes?: ReadonlySet<string>;
  /** A second fallback in a row: straight Home. */
  homeOnly?: boolean;
}): ScreenFallback | null => {
  const currentShape = shapeOf(current);
  const usable = (path: string | null | undefined): path is string => {
    if (!path || path === current) return false;
    const shape = shapeOf(path);
    return shape !== currentShape && !avoidShapes?.has(shape);
  };
  if (!homeOnly) {
    if (usable(previous)) return { path: previous, kind: "previous" };
    let parent = parentOf(current);
    for (let step = 0; parent && step < MAX_PARENT_STEPS; step++) {
      if (usable(parent)) return { path: parent, kind: parent === home ? "home" : "parent" };
      parent = parentOf(parent);
    }
  }
  return usable(home) ? { path: home, kind: "home" } : null;
};

const reportedShape = (shape: string): string => shape.replace(/\//g, "-");

export const blankScreenLine = (shape: string, restored: boolean): string =>
  `blank screen route=${reportedShape(shape)} restored=${restored}`;

export const stuckLoadingLine = (shape: string, restored: boolean): string =>
  `stuck loading route=${reportedShape(shape)} restored=${restored}`;

/** A screen being left: `line` is what the app logs at ERROR. */
export type BlankScreen = { shape: string; restored: boolean; reason: ScreenTroubleReason; line: string };

export type ScreenWatchdog = {
  /** Every route change (the path only, no query). `restored`: the screen reopened at launch. */
  route: (path: string, options?: { restored?: boolean }) => void;
  dispose: () => void;
};

export const SCREEN_SETTLE_MS = 5000;
/** A screen busy with nothing else on it this long after the route change is stuck (an endless spinner). */
export const SCREEN_STUCK_MS = 60_000;

export const createScreenWatchdog = ({
  shapeOf,
  parentOf,
  home,
  probe,
  report,
  leave,
  settleMs = SCREEN_SETTLE_MS,
  stuckMs = SCREEN_STUCK_MS,
  schedule = (fn, ms) => {
    const handle = setTimeout(fn, ms);
    return () => clearTimeout(handle);
  },
  info = (message, fields) => console.info(`[screen] ${message}`, fields),
}: ScreenRoutes & {
  probe: () => ScreenProbe;
  /** Called once per route shape and reason per run: the app logs `blank.line` at ERROR. */
  report: (blank: BlankScreen) => void;
  /** Move the user (replacing the history entry); `null`: nowhere left to go, stay. */
  leave: (fallback: ScreenFallback | null, blank: BlankScreen) => void;
  settleMs?: number;
  stuckMs?: number;
  schedule?: (fn: () => void, ms: number) => () => void;
  /** Diagnostics (never ids: shapes only). */
  info?: (message: string, fields: Record<string, unknown>) => void;
}): ScreenWatchdog => {
  const reported = new Set<string>();
  const blankShapes = new Set<string>();
  let current: string | null = null;
  let previous: string | null = null;
  let restored = false;
  let fallbackTo: string | null = null;
  let arrivedByFallback = false;
  let cancel: (() => void) | null = null;
  let disposed = false;
  // Time on this route as the watchdog counts it (the sum of its own waits), and how long the screen has been busy
  // with nothing else in a row; a dialog or content resets the run.
  let waited = 0;
  let busyFor = 0;

  const wait = (ms: number) => {
    cancel = schedule(() => {
      waited += ms;
      check(ms);
    }, ms);
  };

  const check = (sinceLast: number) => {
    cancel = null;
    if (disposed || current === null) return;
    const path = current;
    const shape = shapeOf(path);
    const seen = probe();
    if (seen === "dialog") {
      busyFor = 0;
      info("a dialog is open over the screen, checking again", { shape, waited });
      wait(settleMs);
      return;
    }
    if (seen === "loading") {
      // The first look counts the settle wait as busy too: the route changed into a spinner.
      busyFor += sinceLast;
      if (busyFor < stuckMs) {
        info("screen still loading, checking again", { shape, busyFor, stuckMs });
        wait(Math.min(settleMs, stuckMs - busyFor));
        return;
      }
    }
    if (seen === "content") {
      blankShapes.delete(shape);
      info("screen shows content", { shape, waited });
      return;
    }
    const reason: ScreenTroubleReason = seen === "loading" ? "stuck-loading" : "blank";
    const line = reason === "blank" ? blankScreenLine(shape, restored) : stuckLoadingLine(shape, restored);
    const blank: BlankScreen = { shape, restored, reason, line };
    blankShapes.add(shape);
    const key = `${reason}:${shape}`;
    if (!reported.has(key)) {
      reported.add(key);
      report(blank);
    } else {
      info("screen left again (reported already this run)", { shape, reason, restored });
    }
    const fallback = chooseScreenFallback({
      current: path,
      previous,
      shapeOf,
      parentOf,
      home,
      avoidShapes: blankShapes,
      homeOnly: arrivedByFallback,
    });
    info("leaving the screen", { shape, reason, to: fallback ? shapeOf(fallback.path) : null, kind: fallback?.kind ?? null });
    fallbackTo = fallback?.path ?? null;
    leave(fallback, blank);
  };

  return {
    route(path, options) {
      if (disposed || path === current) return;
      cancel?.();
      arrivedByFallback = fallbackTo !== null && path === fallbackTo;
      fallbackTo = null;
      previous = current;
      current = path;
      restored = options?.restored ?? false;
      waited = 0;
      busyFor = 0;
      wait(settleMs);
    },
    dispose() {
      disposed = true;
      cancel?.();
      cancel = null;
    },
  };
};

/**
 * UX-CRASH-03 over a React Navigation stack, shared by the phone and TV apps that navigate with one (Badger phone and
 * TV, Parrot phone). Paths are `/<RouteName>[/<subject>]`: the subject (an id) tells two detail screens apart for
 * "previous", while the reported shape is the route name only (`routeSegment`). The stack's first route is Home and
 * every other screen's parent; a leave pops back to a screen still in the stack, else replaces the blank one.
 *
 * The app calls the returned `sync` from its container's `onReady` and `onStateChange`, wraps each screen in
 * `ScreenContentRoot screenKey={route.key}` (its `screenLayout`), and mounts `MobileScreenNoticeHost` once.
 */
import { useCallback, useState } from "react";
import type { BlankScreen, ScreenFallback } from "@space/shared/screenFallback";
import { scopeLogger } from "./logger";
import { routeSegment } from "./reportScreen";
import { leaveBlankScreen, reportBlankScreen, useMobileScreenWatchdog } from "./screenWatchdog";

const log = scopeLogger("screen");

export type NavigatorRoute = { key: string; name: string; params?: object };
type NavigatorState = { index?: number; routes: ReadonlyArray<NavigatorRoute> };

/** The part of a navigation container ref the watchdog drives. */
export type ScreenNavigator = {
  isReady(): boolean;
  getRootState(): NavigatorState | undefined;
  dispatch(action: { type: string; payload?: object }): void;
  reset(state: { index: number; routes: Array<{ name: string; params?: object }> }): void;
};

/** Per route name, the param that names its subject (`MediaDetails` → its media id). */
export type ScreenSubjects = Partial<Record<string, (params: Record<string, unknown>) => unknown>>;

export const navigatorScreenPath = (route: NavigatorRoute, subjects: ScreenSubjects): string => {
  const subject = subjects[route.name]?.((route.params ?? {}) as Record<string, unknown>);
  return typeof subject === "string" && subject !== "" ? `/${route.name}/${encodeURIComponent(subject)}` : `/${route.name}`;
};

/** The route shape of a path: its route name only, never the subject. */
export const navigatorScreenShape = (path: string): string => routeSegment(path.split("/")[1] ?? "");

type Seen = { path: string; route: NavigatorRoute; home: string; homeName: string };

/**
 * Moves the navigator to `fallback`: back to it when it is still below in the stack, to a fresh Home stack for Home,
 * else in place of the blank screen (the route last seen at that path).
 */
export const goToNavigatorFallback = (
  navigator: ScreenNavigator,
  fallback: ScreenFallback,
  { subjects, previous }: { subjects: ScreenSubjects; previous: NavigatorRoute | null },
): void => {
  const state = navigator.getRootState();
  if (!state) return;
  const index = state.index ?? state.routes.length - 1;
  const below = state.routes.findIndex((route, at) => at < index && navigatorScreenPath(route, subjects) === fallback.path);
  const homeName = state.routes[0]?.name;
  if (below >= 0) {
    log.info("screen.fallback_pop", { kind: fallback.kind, count: index - below });
    navigator.dispatch({ type: "POP", payload: { count: index - below } });
  } else if (homeName && fallback.path === `/${homeName}`) {
    log.info("screen.fallback_home", { kind: fallback.kind });
    navigator.reset({ index: 0, routes: [{ name: homeName }] });
  } else if (previous && navigatorScreenPath(previous, subjects) === fallback.path) {
    log.info("screen.fallback_replace", { kind: fallback.kind, shape: navigatorScreenShape(fallback.path) });
    navigator.dispatch({ type: "REPLACE", payload: { name: previous.name, params: previous.params } });
  } else if (homeName) {
    // A path no longer known: Home, never nowhere.
    log.info("screen.fallback_home", { kind: fallback.kind, unknown: true });
    navigator.reset({ index: 0, routes: [{ name: homeName }] });
  }
};

/**
 * The watchdog over the app's root stack. Returns `sync`, to call from the container's `onReady` and `onStateChange`.
 */
export function useNavigatorScreenWatchdog(navigator: ScreenNavigator, subjects: ScreenSubjects, timing?: { settleMs?: number; stuckMs?: number }): () => void {
  const [seen, setSeen] = useState<{ current: Seen | null; previous: NavigatorRoute | null }>({ current: null, previous: null });

  const sync = useCallback(() => {
    if (!navigator.isReady()) return;
    const state = navigator.getRootState();
    const route = state?.routes[state.index ?? state.routes.length - 1];
    const homeName = state?.routes[0]?.name;
    if (!route || !homeName) return;
    const path = navigatorScreenPath(route, subjects);
    setSeen((last) =>
      last.current?.route.key === route.key && last.current.path === path
        ? last
        : { current: { path, route, home: `/${homeName}`, homeName }, previous: last.current?.route ?? last.previous },
    );
  }, [navigator, subjects]);

  const current = seen.current;
  const home = current?.home ?? "/";
  useMobileScreenWatchdog({
    path: current?.path ?? null,
    rootKey: current?.route.key ?? "",
    shapeOf: navigatorScreenShape,
    parentOf: (path) => (path === home ? null : home),
    home,
    settleMs: timing?.settleMs,
    stuckMs: timing?.stuckMs,
    onBlank: reportBlankScreen,
    onLeave: (fallback: ScreenFallback | null, blank: BlankScreen) =>
      leaveBlankScreen(fallback, blank, (to) => goToNavigatorFallback(navigator, to, { subjects, previous: seen.previous })),
  });
  return sync;
}

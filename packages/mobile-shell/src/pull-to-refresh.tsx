/**
 * Pull to refresh on the phone, for both apps.
 *
 * - Per list (Badger, UX-REFRESH-01): `usePullToRefresh(refresh)` drives one list's RefreshControl and
 *   `usePullRefreshScroll` merges its drag tracking into the list's scroll handlers.
 * - App-wide (Parrot, PAR-REFRESH-01): `AppRefreshProvider` holds ONE manual refresh of the whole app, and every
 *   page's vertical list spreads `useAppRefreshScroll()` instead of `useSkyScroll()`: pulling down any page runs that
 *   same refresh, with one shared spinner state. Outside the provider, and on a TV (no pull gesture), the hook gives
 *   the sky's scroll handlers only.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { Platform, RefreshControl } from "react-native";
import { useSkyScroll } from "./components/mobile-sky-cover";
import type { SkyScrollHandlers } from "./components/mobile-sky-covers";

/**
 * Holds a pull-to-refresh trigger until the finger is lifted.
 *
 * iOS's native refresh control fires as soon as the pull crosses its threshold,
 * finger still down. The gate records that trigger while a drag is in progress
 * and fires on drag end instead. Android's SwipeRefreshLayout already fires on
 * release only, so the hook does not wire the gate there.
 */
export const createPullReleaseGate = (fire: () => void) => {
  let dragging = false;
  let armed = false;
  return {
    beginDrag() {
      dragging = true;
    },
    /** Returns true when the refresh fired now, false when it waits for release. */
    trigger(): boolean {
      if (dragging) {
        armed = true;
        return false;
      }
      fire();
      return true;
    },
    endDrag() {
      dragging = false;
      if (!armed) return;
      armed = false;
      fire();
    },
  };
};

/** What a list needs to offer pull-to-refresh; see `usePullToRefresh`. */
export type PullToRefresh = {
  refreshing: boolean;
  onRefresh: () => void;
  /** Set on iOS only: the list reports its drags so the refresh waits for release. */
  onDragBegin?: () => void;
  onDragEnd?: () => void;
};

type DragHandlers = { onScrollBeginDrag?: () => void; onScrollEndDrag?: () => void };

/**
 * Drives a RefreshControl from an async `refresh()`: the spinner shows from the
 * moment the finger is released until `refresh()` settles (and at least `minMs`
 * passed so the gesture never flickers). The list that owns the RefreshControl
 * merges the drag handlers through `usePullRefreshScroll`.
 */
export const usePullToRefresh = (refresh: () => Promise<void>, minMs = 700): PullToRefresh => {
  const [refreshing, setRefreshing] = useState(false);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const mounted = useRef(true);

  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );

  const gate = useMemo(
    () =>
      createPullReleaseGate(() => {
        const startedAt = Date.now();
        console.info("pull_refresh.start", JSON.stringify({ os: Platform.OS }));
        setRefreshing(true);
        void refreshRef
          .current()
          .catch((error: unknown) => {
            console.warn("library.pull_refresh.failed", JSON.stringify({ error: String(error) }));
          })
          .finally(() => {
            console.info("pull_refresh.done", JSON.stringify({ ms: Date.now() - startedAt }));
            const wait = Math.max(0, minMs - (Date.now() - startedAt));
            setTimeout(() => {
              if (mounted.current) setRefreshing(false);
            }, wait);
          });
      }),
    [minMs],
  );

  const onRefresh = useCallback(() => {
    gate.trigger();
  }, [gate]);

  return useMemo(
    () =>
      Platform.OS === "ios"
        ? { refreshing, onRefresh, onDragBegin: gate.beginDrag, onDragEnd: gate.endDrag }
        : { refreshing, onRefresh },
    [refreshing, onRefresh, gate],
  );
};

type AppRefresh = { pull: PullToRefresh; tint: string };

const AppRefreshContext = createContext<AppRefresh | null>(null);

/**
 * One manual refresh of the whole app (PAR-REFRESH-01), offered by every page under it through
 * `useAppRefreshScroll`. `refresh` runs everything the app reads from the server; `tint` colours the spinner.
 */
export const AppRefreshProvider = ({ refresh, tint, children }: { refresh: () => Promise<void>; tint: string; children: React.ReactNode }) => {
  // A pull or a tap while the refresh runs joins it instead of starting a second one.
  const running = useRef<Promise<void> | null>(null);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const once = useCallback(() => {
    if (running.current) {
      console.info("app_refresh.joined", "{}");
      return running.current;
    }
    const run = refreshRef.current().finally(() => {
      running.current = null;
    });
    running.current = run;
    return run;
  }, []);
  const pull = usePullToRefresh(once);
  const value = useMemo(() => ({ pull, tint }), [pull, tint]);
  return <AppRefreshContext.Provider value={value}>{children}</AppRefreshContext.Provider>;
};

/** The app's one manual refresh (its state and trigger) for a button, or null outside `AppRefreshProvider`. */
export const useAppRefresh = (): PullToRefresh | null => useContext(AppRefreshContext)?.pull ?? null;

type AppRefreshScroll = Partial<SkyScrollHandlers> & { refreshControl?: ReactElement };

/**
 * Spread on a page's vertical ScrollView / FlatList in place of `useSkyScroll()`: the sky's scroll handlers, plus the
 * app's pull to refresh when an `AppRefreshProvider` is above and the device is not a TV.
 */
export const useAppRefreshScroll = (): AppRefreshScroll => {
  const app = useContext(AppRefreshContext);
  const pull = app && !Platform.isTV ? app.pull : undefined;
  const scroll = usePullRefreshScroll(pull, useSkyScroll());
  const tint = app?.tint;
  return useMemo(
    () =>
      pull && tint
        ? {
            ...scroll,
            refreshControl: <RefreshControl testID="app-pull-refresh" refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={tint} colors={[tint]} />,
          }
        : scroll,
    [scroll, pull, tint],
  );
};

/** The list's own scroll handlers (sky covers) plus the pull-to-refresh drag tracking. */
export const usePullRefreshScroll = <T extends DragHandlers>(pull: PullToRefresh | undefined, handlers: T): T => {
  const onDragBegin = pull?.onDragBegin;
  const onDragEnd = pull?.onDragEnd;
  return useMemo(() => {
    if (!onDragBegin || !onDragEnd) return handlers;
    return {
      ...handlers,
      onScrollBeginDrag: () => {
        handlers.onScrollBeginDrag?.();
        onDragBegin();
      },
      onScrollEndDrag: () => {
        handlers.onScrollEndDrag?.();
        onDragEnd();
      },
    };
  }, [handlers, onDragBegin, onDragEnd]);
};

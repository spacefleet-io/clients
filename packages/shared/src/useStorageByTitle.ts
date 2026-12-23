import { useCallback, useRef, useState } from "react";
import type { SpaceAppId } from "./appScope";
import type { StorageByTitle, TitleStorage } from "./storageByTitle";

/** STOR-USE-01: a large library lists its titles this many at a time. */
export const STORAGE_TITLES_PAGE = 10;

/** The app whose titles this device can read, and how to add up what each one takes. */
export type StorageByTitleSource = { appId: SpaceAppId; load: () => Promise<StorageByTitle> };

type State =
  | { phase: "closed" | "loading" | "failed" }
  | { phase: "ready"; storage: StorageByTitle; shown: number };

export type StorageByTitleView = {
  phase: State["phase"];
  /** The titles on screen, biggest first; empty until ready. */
  titles: TitleStorage[];
  otherBytes: number;
  hasMore: boolean;
  toggle: () => void;
  retry: () => void;
  showMore: () => void;
};

/**
 * What each title takes, for the storage screens of every app (React DOM and React Native). Nothing is read until the
 * user opens the list, and each opening reads it again: the figures follow what was added or deleted in between.
 */
export const useStorageByTitle = (
  source: StorageByTitleSource | undefined,
  onError?: (error: unknown) => void
): StorageByTitleView => {
  const [state, setState] = useState<State>({ phase: "closed" });
  /** Only the latest opening may show its answer. */
  const run = useRef(0);

  const load = useCallback(async () => {
    if (!source) return;
    const current = ++run.current;
    setState({ phase: "loading" });
    try {
      const storage = await source.load();
      if (run.current === current) setState({ phase: "ready", storage, shown: STORAGE_TITLES_PAGE });
    } catch (error) {
      if (run.current !== current) return;
      onError?.(error);
      setState({ phase: "failed" });
    }
  }, [source, onError]);

  const toggle = () => {
    if (state.phase === "closed") {
      void load();
      return;
    }
    run.current += 1;
    setState({ phase: "closed" });
  };

  const ready = state.phase === "ready" ? state : null;
  return {
    phase: state.phase,
    titles: ready ? ready.storage.titles.slice(0, ready.shown) : [],
    otherBytes: ready?.storage.otherBytes ?? 0,
    hasMore: ready ? ready.storage.titles.length > ready.shown : false,
    toggle,
    retry: () => void load(),
    showMore: () =>
      setState((now) => (now.phase === "ready" ? { ...now, shown: now.shown + STORAGE_TITLES_PAGE } : now)),
  };
};

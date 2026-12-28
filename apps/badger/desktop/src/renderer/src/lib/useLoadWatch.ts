import { useCallback, useEffect, useRef, type RefObject } from "react";
import type { LifecycleState } from "@space/mpv-protocol";
import { isExternalActive } from "@/lib/mpvPlaybackState";

/**
 * Tells the watches that outlive a ready gate (`waitForPicture`, `watchMetadataApplied`) whether the load they follow
 * is still the one in mpv. A newer load, a closed player and the engine's unmount each end it.
 */
export const useLoadWatch = (
  lifecycleRef: RefObject<LifecycleState>,
  /** How many mpv processes went away (counted by the engine's lifecycle subscription). */
  playersGoneRef: RefObject<number>,
): (() => () => boolean) => {
  const loadRef = useRef(0);
  const mountedRef = useRef(true);
  // Closing the player unmounts the engine before mpv reports its exit, and the engine then no longer hears it: both
  // refs keep saying mpv is alive. A launch still in flight then goes on, and may begin its watch after the unmount.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  return useCallback(() => {
    loadRef.current += 1;
    const load = loadRef.current;
    const playersGoneAtStart = playersGoneRef.current;
    return () =>
      mountedRef.current &&
      loadRef.current === load &&
      playersGoneRef.current === playersGoneAtStart &&
      isExternalActive(lifecycleRef.current);
  }, [lifecycleRef, playersGoneRef]);
};

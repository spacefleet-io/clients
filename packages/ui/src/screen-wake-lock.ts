import { useEffect } from "react";

/**
 * Keeps the screen awake while the calling component is shown (PAR-LYR-12), through the Screen Wake Lock API. The
 * browser drops the lock when the page is hidden, so it is asked again when the page shows again; it is released on
 * unmount. Where the API is missing or refuses (no secure context, low battery), the screen sleeps as usual.
 */
export function useScreenWakeLock(scope: string, enabled = true): void {
  useEffect(() => {
    if (!enabled) return undefined;
    const wakeLock = typeof navigator === "undefined" ? undefined : navigator.wakeLock;
    if (!wakeLock) {
      console.info(`[${scope}] wake_lock unsupported`);
      return undefined;
    }
    let sentinel: WakeLockSentinel | null = null;
    let active = true;
    const request = () => {
      if (sentinel && !sentinel.released) return;
      wakeLock.request("screen").then(
        (lock) => {
          if (!active) {
            void lock.release();
            return;
          }
          sentinel = lock;
          console.info(`[${scope}] wake_lock held`);
        },
        (error: unknown) => console.warn(`[${scope}] wake_lock refused`, { message: error instanceof Error ? error.message : String(error) })
      );
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") request();
    };
    request();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisibility);
      if (sentinel && !sentinel.released) {
        void sentinel.release();
        console.info(`[${scope}] wake_lock released`);
      }
    };
  }, [scope, enabled]);
}

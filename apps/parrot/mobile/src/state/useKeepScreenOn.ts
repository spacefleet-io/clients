// Keeps the screen awake while `on`: the TV's Now playing and lyrics (PAR-TV-12) and the phone's lyrics sheet
// (PAR-LYR-12). The system drops the hold while the app is in the background, so the screen sleeps there as usual.
import { useEffect } from "react";
import { AudioPlayback } from "@space/mobile-audio-playback";
import { scopeLogger } from "@space/mobile-shell/logger";

export const useKeepScreenOn = (scope: string, on: boolean): void => {
  useEffect(() => {
    if (!on) return undefined;
    const log = scopeLogger(scope);
    const apply = (enabled: boolean) => {
      AudioPlayback.setKeepScreenOn(enabled)
        .then((applied) => log.info("keep_awake", { on: enabled, applied }))
        .catch((error: unknown) => log.warn("keep_awake_failed", { on: enabled, message: error instanceof Error ? error.message : String(error) }));
    };
    apply(true);
    return () => apply(false);
  }, [scope, on]);
};

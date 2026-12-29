import { useEffect } from "react";

/**
 * OPS-BIZ-20: one opened screen for the daily hello's tally each time `screen` changes (the hello itself is sent by
 * the main process). A bridge without the call (an older preload, a test double) counts nothing. `bridge` is the
 * preload's own object, the same one for the window's life.
 */
export const useNoteScreen = (bridge: { noteScreen?: () => Promise<unknown> } | undefined, screen: string | null) => {
  useEffect(() => {
    if (screen === null || typeof bridge?.noteScreen !== "function") return;
    void bridge.noteScreen().catch(() => {});
  }, [bridge, screen]);
};

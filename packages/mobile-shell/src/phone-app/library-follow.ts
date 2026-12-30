/**
 * A phone app follows its account's library while it is in front (PAR-SYNC-01, DODO-LIB-04): `onSnapshot` hears of every
 * newer library saved on another device. In the background the stream stops; back in front it connects again, and its
 * first status catches up. Returns the stop function.
 */
import { AppState } from "react-native";
import { followLibrarySnapshots } from "@space/shared/libraryStream";

export const followLibraryInFront = (input: Omit<Parameters<typeof followLibrarySnapshots>[0], "request" | "setTimer" | "clearTimer">): (() => void) => {
  let stop: (() => void) | null = null;
  const follow = () => {
    stop ??= followLibrarySnapshots(input);
  };
  const pause = () => {
    stop?.();
    stop = null;
  };
  if (AppState.currentState !== "background") follow();
  const subscription = AppState.addEventListener("change", (state) => {
    if (state === "active") follow();
    else if (state === "background") pause();
  });
  return () => {
    subscription.remove();
    pause();
  };
};

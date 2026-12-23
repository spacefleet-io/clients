/**
 * STOR-PLACE-06 on the phone: the once-a-day leftover clean-up of an app, asked for each time it comes to the front.
 * Not on a TV: reading the whole library is slow on a TV box, and the account's phone or computer, which did the
 * uploading, does it.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { AppState, Platform } from "react-native";
import { createDailyCleanup } from "@space/shared/dailyCleanup";
import { scopeLogger } from "./logger";

const log = scopeLogger("leftovers");

export const startPhoneDailyCleanup = (args: {
  /** Where the time of the last run is kept. */
  storageKey: string;
  whenReady: Promise<unknown>;
  run: () => Promise<object | null>;
}): { stop: () => void } => {
  if (Platform.isTV) return { stop: () => undefined };
  const daily = createDailyCleanup({
    run: args.run,
    readLast: async () => Number(await AsyncStorage.getItem(args.storageKey)) || 0,
    writeLast: (at) => AsyncStorage.setItem(args.storageKey, String(at)),
    onDone: (result) => log.info("leftovers.done", { ...result }),
    onError: (reason) => log.warn("leftovers.failed", { reason }),
  });
  let ready = false;
  void args.whenReady.then(() => {
    ready = true;
    daily.kick();
  });
  const subscription = AppState.addEventListener("change", (state) => {
    if (state === "active" && ready) daily.kick();
  });
  return {
    stop: () => {
      daily.stop();
      subscription.remove();
    },
  };
};

/**
 * REL-MOB-10: an iPhone TestFlight build tells its user that the app is now on the App Store. Since 2026-12-12 new
 * iPhone builds reach only the "Internal testers" TestFlight group (REL-MOB-05/06), so someone who installed through
 * the public TestFlight link stays on their last build, and Apple does not move them to the App Store app. The public
 * TestFlight links stay open; this notice is how those people learn to switch.
 *
 * It is a passing notice in the shell's queue (UX-NOTICE-01/03): tapping it opens the app's App Store page, the cross
 * closes it, and either one ends it for good on this install (`APP_STORE_MOVE_DISMISSED_KEY` in the app's own
 * storage). Leaving on its own (the timer), by back or withdrawn does not, so it comes back at the next start.
 * Only an iPhone running a TestFlight build sees it: an Apple TV app cannot open a store page on a tap, so a TestFlight
 * Apple TV build is not told (its update-required screen names the App Store, `updateSource.ts`).
 */
import { useEffect } from "react";
import { Linking, Platform } from "react-native";
import type { SpaceAppId } from "@space/shared/appScope";
import type { NoticeDismissReason } from "@space/notify-core/queue";
import { nativeAppInfo, type NativeAppInfo } from "@space/mobile-media-proxy/app-info";
import { scopeLogger } from "./logger";
import { appStoreUrl } from "./updateSource";

const log = scopeLogger("app-store-move");

/** The app's storage key holding when the user ended the notice for good (each app has its own storage). */
export const APP_STORE_MOVE_DISMISSED_KEY = "sf.appStoreMove.dismissed";

/** The bit of AsyncStorage the notice needs; the app passes its own in (mobile-shell does not import it). */
export type AppStoreMoveStorage = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
};

export type AppStoreMoveInput = {
  platform: { OS: string; isTV?: boolean };
  build: Pick<NativeAppInfo, "appleDistribution">;
};

/** True only for an iPhone app installed from TestFlight. */
export const appStoreMoveDue = ({ platform, build }: AppStoreMoveInput): boolean =>
  platform.OS === "ios" && !platform.isTV && build.appleDistribution === "testflight";

/** `appStoreMoveDue` for this device; a native build without the app-info module never shows the notice. */
export const deviceAppStoreMoveDue = (): boolean => {
  try {
    const build = nativeAppInfo();
    const due = appStoreMoveDue({ platform: Platform, build });
    log.info("due_checked", { os: Platform.OS, tv: Boolean(Platform.isTV), distribution: build.appleDistribution ?? "unknown", due });
    return due;
  } catch (error) {
    log.warn("due_unavailable", { message: String(error) });
    return false;
  }
};

/** True when the user already opened or closed the notice on this install. A storage error counts as not yet. */
export const appStoreMoveDismissed = async (storage: AppStoreMoveStorage): Promise<boolean> => {
  try {
    const at = await storage.getItem(APP_STORE_MOVE_DISMISSED_KEY);
    log.info("dismissed_read", { dismissed: Boolean(at), at });
    return Boolean(at);
  } catch (error) {
    log.warn("dismissed_read_failed", { message: String(error) });
    return false;
  }
};

/** Only the user's own answer ends the notice for good: a tap on it or on its cross. */
export const appStoreMoveEndsForGood = (reason: NoticeDismissReason): boolean => reason === "opened" || reason === "closed";

/** The queue's `onDismiss` for the notice: remembers an opened or closed notice so it never shows again here. */
export const recordAppStoreMoveDismissal = async (storage: AppStoreMoveStorage, reason: NoticeDismissReason): Promise<void> => {
  const forGood = appStoreMoveEndsForGood(reason);
  log.info("notice_dismissed", { reason, forGood });
  if (!forGood) return;
  try {
    await storage.setItem(APP_STORE_MOVE_DISMISSED_KEY, new Date().toISOString());
  } catch (error) {
    log.warn("dismissed_save_failed", { message: String(error) });
  }
};

/** Opens the app's App Store page; false when the device would not open it. */
export const openAppStore = async (app: SpaceAppId, openURL: (url: string) => Promise<unknown> = Linking.openURL): Promise<boolean> => {
  const url = appStoreUrl(app);
  try {
    await openURL(url);
    log.info("app_store_opened", { app, url });
    return true;
  } catch (error) {
    log.warn("app_store_open_failed", { app, url, message: String(error) });
    return false;
  }
};

type UseAppStoreMoveNoticeOptions = {
  /** The shell shows notices only once signed in. */
  signedIn: boolean;
  storage: AppStoreMoveStorage;
  /** Puts the notice in the shell's queue. */
  show: () => void;
  due?: () => boolean;
};

/** Queues the notice once per sign-in on an iPhone TestFlight build the user has not answered yet. */
export const useAppStoreMoveNotice = ({ signedIn, storage, show, due = deviceAppStoreMoveDue }: UseAppStoreMoveNoticeOptions) => {
  useEffect(() => {
    if (!signedIn || !due()) return;
    let cancelled = false;
    void appStoreMoveDismissed(storage).then((dismissed) => {
      if (cancelled || dismissed) return;
      log.info("notice_shown");
      show();
    });
    return () => {
      cancelled = true;
    };
  }, [signedIn, storage, show, due]);
};

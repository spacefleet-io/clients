// REL-TEST-36: the launch argument the Apple release smoke starts an app with (`-SFSmokeApiBaseUrl http://127.0.0.1:<lane
// api port>`), read through the iOS user defaults (the argument domain). Honoured only by a bundle built for the iOS or
// tvOS simulator, and only for a loopback address: the smoke runs the release configuration of the TestFlight commit on
// a simulator against a dev-stack lane on the same Mac. A device build's bundle never reads it, so a TestFlight or App
// Store build talks to production only (ACCT-AUTH-09). Not a picker: nothing in an app sets it.
import { Platform, Settings } from "react-native";

export const SMOKE_API_LAUNCH_ARGUMENT = "SFSmokeApiBaseUrl";

/**
 * A value this launch of the iPhone or Apple TV app was started with, read through the iOS user defaults: a launch
 * argument (`-Name value`) or a default AppDelegate.swift registers. Undefined when absent, and on Android.
 */
export const readLaunchSetting = (name: string): unknown => {
  if (Platform.OS !== "ios") return undefined;
  try {
    return Settings.get(name);
  } catch {
    return undefined;
  }
};

/**
 * The release smoke's lane API, or null. `simulatorBuild` is the app's own `process.env.SF_SIMULATOR_BUILD`: its babel
 * plugin inlines it from Xcode's PLATFORM_NAME, which only the app's own source gets.
 */
export const smokeApiBaseUrl = (simulatorBuild: string | undefined, read: (name: string) => unknown = readLaunchSetting): string | null => {
  if (simulatorBuild !== "1") return null;
  const value = read(SMOKE_API_LAUNCH_ARGUMENT);
  if (typeof value !== "string") return null;
  const url = value.trim().replace(/\/+$/u, "");
  return /^http:\/\/(127\.0\.0\.1|localhost):\d{1,5}$/u.test(url) ? url : null;
};

import { Platform, Settings } from "react-native";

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

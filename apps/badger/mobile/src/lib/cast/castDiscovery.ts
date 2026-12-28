import { CastContext } from "react-native-google-cast";
import { readLaunchSetting } from "../launchSettings";

/**
 * Starts the search for Cast devices, which iOS runs only once asked (on Android the library's call does nothing).
 * An iPhone app started by a UI test never searches (REL-TEST-94): AppDelegate.swift sets `SFTestLaunch` for it. Every
 * picker goes through here, so none can show a test a real TV.
 */
export const startCastDiscovery = (): void => {
  // The defaults reach JS as a boolean or as a number, depending on how the bridge encodes the NSNumber.
  if (readLaunchSetting("SFTestLaunch")) {
    console.info("[cast] discovery skipped: UI test launch");
    return;
  }
  void CastContext.getDiscoveryManager().startDiscovery().catch(() => undefined);
};

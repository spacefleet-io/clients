import Foundation

/// `SpaceAppInfo` (REL-CD-29), iOS/tvOS twin of the Kotlin `AppInfoModule`: the store version
/// (`CFBundleShortVersionString`) the phone and TV apps state on every API call. No `installer` on Apple platforms:
/// `appleDistribution` tells the update-required screen (never sent) that the build is Apple's: "appstore", or
/// "testflight" for a build with a sandbox receipt (App Review, a leftover tester install). Registered by SpaceAppInfo.m.
@objc(SpaceAppInfo)
final class SpaceAppInfo: NSObject {
  /// `Bundle.main` is safe off the main queue.
  @objc static func requiresMainQueueSetup() -> Bool { false }

  @objc func constantsToExport() -> [AnyHashable: Any]! {
    let version = (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String) ?? ""
    let testFlight = Bundle.main.appStoreReceiptURL?.lastPathComponent == "sandboxReceipt"
    return ["appVersion": version, "appleDistribution": testFlight ? "testflight" : "appstore"]
  }
}

import CryptoKit
import Foundation

/// PLAY-END-01: an object the player asked for and did not get, as JS logs it (a warning, a Bugsink report with error
/// reports on): a fixed `reason` code and the gateway's own status when it answered one. Never the error text, which
/// carries the object key. Android twin: `ObjectFailure.kt`.
struct ObjectFailure: Equatable {
  let reason: String
  let upstreamStatus: Int?

  private static let downloadFailedPrefix = "tunnel_download_failed: "

  /// Nil for a refusal the app already shows the viewer (free playback refused, profile required): not a fault.
  static func of(_ error: Error) -> ObjectFailure? {
    if error is TunnelRefusedError { return nil }
    if let tunnel = error as? TunnelError {
      if tunnel.message == "profile_required" { return nil }
      if tunnel.message.hasPrefix(downloadFailedPrefix) {
        let status = Int(tunnel.message.dropFirst(downloadFailedPrefix.count).prefix(while: { $0.isNumber }))
        return ObjectFailure(reason: "upstream_status", upstreamStatus: status)
      }
      return ObjectFailure(reason: "unknown", upstreamStatus: nil)
    }
    if error is MediaCryptoError || error is CryptoKitError { return ObjectFailure(reason: "decrypt_failed", upstreamStatus: nil) }
    if error is URLError { return ObjectFailure(reason: "network", upstreamStatus: nil) }
    return ObjectFailure(reason: "unknown", upstreamStatus: nil)
  }

  /// The `SpacePlaybackObjectFailed` event body: the 502 the player got, the code, the gateway's status when known.
  var eventBody: [String: Any] {
    var body: [String: Any] = ["status": 502, "reason": reason]
    if let status = upstreamStatus { body["upstreamStatus"] = status }
    return body
  }
}

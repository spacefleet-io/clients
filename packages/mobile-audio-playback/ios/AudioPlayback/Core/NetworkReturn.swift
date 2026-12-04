import Foundation

/// When the phone's network comes back (PAR-PLAY-12): a song that could not load while offline is loaded again then, so
/// the queue goes on by itself, as on Android. Fed every network path update; a return is a usable path after none.
/// Updates of a path that stays usable are not returns, so they never load the song again in a loop. The first seconds
/// after a return the network is not settled: a song that fails with a network error then loads again once more
/// (`settling`). Pure: the player feeds it, with `ProcessInfo.systemUptime` times.
public struct NetworkReturn {
  /// How long after a return the network counts as settling.
  public static let settleSeconds: TimeInterval = 30

  private var usable = false
  /// Whether any path was seen: the first usable path when the player starts is not a return to settle.
  private var seen = false
  private var returnedAt: TimeInterval?
  private var settleSpent = false

  public init() {}

  /// The network path is `usable` (satisfied) at `now`; true when that is a return.
  public mutating func update(usable now: Bool, at time: TimeInterval) -> Bool {
    let back = now && !usable
    if back && seen {
      returnedAt = time
      settleSpent = false
    }
    if !now { returnedAt = nil }
    seen = true
    usable = now
    return back
  }

  /// Whether a song the player stopped on with `errorName` at `time` loads again now: a network error within
  /// `settleSeconds` of a return, once per return, so it never loops. Offline it waits for the return instead.
  public mutating func settling(_ errorName: String?, at time: TimeInterval) -> Bool {
    guard let at = returnedAt, usable, !settleSpent, Self.retries(errorName), time - at <= Self.settleSeconds else {
      return false
    }
    settleSpent = true
    return true
  }

  /// Whether a player stopped on `errorName` loads again on a return: network (IO) errors only.
  public static func retries(_ errorName: String?) -> Bool {
    errorName?.hasPrefix("ERROR_CODE_IO_") ?? false
  }
}

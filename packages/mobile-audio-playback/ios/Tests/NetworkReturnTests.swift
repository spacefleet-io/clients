import XCTest

/// @req PAR-PLAY-12[parrot] @bugfix @regression-proof
/// Chris 2026-12-04: the network went mid-album, the song ended, the next one could not load and nothing played it once
/// the network was back. The player loads the failed song again when the network comes back: only on the return, never
/// on every path update, and only for a network (IO) error.
final class NetworkReturnTests: XCTestCase {
  func testAUsablePathAfterNoneIsAReturn() {
    var watch = NetworkReturn()
    XCTAssertTrue(watch.update(usable: true, at: 0))
    XCTAssertFalse(watch.update(usable: false, at: 0))
    XCTAssertTrue(watch.update(usable: true, at: 0))
  }

  func testUpdatesOfAPathThatStaysUsableAreNotReturns() {
    var watch = NetworkReturn()
    _ = watch.update(usable: true, at: 0)
    XCTAssertFalse(watch.update(usable: true, at: 0))
    XCTAssertFalse(watch.update(usable: true, at: 0))
  }

  func testStayingOfflineIsNotAReturn() {
    var watch = NetworkReturn()
    XCTAssertFalse(watch.update(usable: false, at: 0))
    XCTAssertFalse(watch.update(usable: false, at: 0))
  }

  func testOnlyNetworkErrorsAreLoadedAgain() {
    XCTAssertTrue(NetworkReturn.retries("ERROR_CODE_IO_NETWORK_CONNECTION_FAILED"))
    XCTAssertTrue(NetworkReturn.retries("ERROR_CODE_IO_BAD_HTTP_STATUS"))
    XCTAssertFalse(NetworkReturn.retries(nil))
    XCTAssertFalse(NetworkReturn.retries("ERROR_CODE_DECODING_FORMAT_UNSUPPORTED"))
    XCTAssertFalse(NetworkReturn.retries("ERROR_CODE_PARSING_CONTAINER_MALFORMED"))
  }

  /// The first seconds after a return the network is not settled yet: a load that fails then loads again once more.
  func testAnIoErrorJustAfterAReturnLoadsAgainOnce() {
    var watch = NetworkReturn()
    _ = watch.update(usable: true, at: 0)
    _ = watch.update(usable: false, at: 1)
    _ = watch.update(usable: true, at: 10)
    XCTAssertTrue(watch.settling("ERROR_CODE_IO_BAD_HTTP_STATUS", at: 15))
    XCTAssertFalse(watch.settling("ERROR_CODE_IO_BAD_HTTP_STATUS", at: 16))
  }

  func testAnIoErrorLongAfterAReturnIsNotLoadedAgain() {
    var watch = NetworkReturn()
    _ = watch.update(usable: false, at: 0)
    _ = watch.update(usable: true, at: 10)
    XCTAssertFalse(watch.settling("ERROR_CODE_IO_BAD_HTTP_STATUS", at: 10 + NetworkReturn.settleSeconds + 1))
  }

  func testAnErrorWhileOfflineOrOnTheFirstPathWaitsInstead() {
    var watch = NetworkReturn()
    XCTAssertTrue(watch.update(usable: true, at: 0))
    XCTAssertFalse(watch.settling("ERROR_CODE_IO_BAD_HTTP_STATUS", at: 1))
    _ = watch.update(usable: false, at: 2)
    XCTAssertFalse(watch.settling("ERROR_CODE_IO_NETWORK_CONNECTION_FAILED", at: 3))
  }

  func testANonNetworkErrorDoesNotSpendTheRetry() {
    var watch = NetworkReturn()
    _ = watch.update(usable: true, at: 0)
    _ = watch.update(usable: false, at: 1)
    _ = watch.update(usable: true, at: 10)
    XCTAssertFalse(watch.settling("ERROR_CODE_DECODING_FORMAT_UNSUPPORTED", at: 11))
    XCTAssertTrue(watch.settling("ERROR_CODE_IO_BAD_HTTP_STATUS", at: 12))
  }
}

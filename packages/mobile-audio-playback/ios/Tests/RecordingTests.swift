import XCTest

/// @req DODO-LISTEN-02[dodo]: the lock screen and the headphones follow the chapters while the player holds the stored
/// files. Here a chapter runs over the end of the first file, and the first one starts after an untitled opening. The
/// same cases as Android's `RecordingTest`.
final class RecordingTests: XCTestCase {
  private let recording = Recording(
    partStartsMs: [0, 10_000], chapterStartsMs: [500, 4_000, 13_000], durationMs: 20_000)

  func testAMomentOfAFileIsAMomentOfTheRecording() {
    XCTAssertEqual(recording.position(part: 0, positionMs: 0), 0)
    XCTAssertEqual(recording.position(part: 1, positionMs: 2_500), 12_500)
    // A file that turns out longer than its header said ends where the next one starts.
    XCTAssertEqual(recording.position(part: 0, positionMs: 10_400), 10_000)
    XCTAssertEqual(recording.position(part: 1, positionMs: 10_400), 20_000)
  }

  func testAMomentOfTheRecordingIsFoundInItsFile() {
    XCTAssertEqual(recording.point(at: 9_999), Recording.Point(part: 0, positionMs: 9_999))
    XCTAssertEqual(recording.point(at: 10_000), Recording.Point(part: 1, positionMs: 0))
    XCTAssertEqual(recording.point(at: 13_000), Recording.Point(part: 1, positionMs: 3_000))
    XCTAssertEqual(recording.point(at: -5), Recording.Point(part: 0, positionMs: 0))
    XCTAssertEqual(recording.point(at: 99_000), Recording.Point(part: 1, positionMs: 10_000))
  }

  func testWhatComesBeforeTheFirstChapterBelongsToIt() {
    XCTAssertEqual([0, 3_999, 4_000, 12_999, 20_000].map(recording.chapter(at:)), [0, 0, 1, 1, 2])
    XCTAssertEqual(recording.chapterStartMs(0), 0)
    XCTAssertEqual((0..<3).map(recording.chapterDurationMs), [4_000, 9_000, 7_000])
  }
}

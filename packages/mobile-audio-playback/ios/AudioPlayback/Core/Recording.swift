import Foundation

/// Where the stored files and the chapters of one recording lie (DODO-LISTEN-02), as Android's `Recording.kt`. The
/// player holds the files; the system and the listener see the chapters, which may start or end in the middle of a file.
///
/// Both lists are in order and hold at least one entry; the first file starts at 0.
struct Recording {
  struct Point: Equatable {
    let part: Int
    let positionMs: Double
  }

  let partStartsMs: [Double]
  let chapterStartsMs: [Double]
  let durationMs: Double

  func position(part: Int, positionMs: Double) -> Double {
    let end = part + 1 < partStartsMs.count ? partStartsMs[part + 1] : durationMs
    return min(partStartsMs[part] + positionMs, end)
  }

  func point(at positionMs: Double) -> Point {
    let inside = min(max(positionMs, 0), durationMs)
    let part = partStartsMs.lastIndex { $0 <= inside } ?? 0
    return Point(part: part, positionMs: inside - partStartsMs[part])
  }

  /// What comes before the first chapter belongs to it.
  func chapter(at positionMs: Double) -> Int { chapterStartsMs.lastIndex { $0 <= positionMs } ?? 0 }

  func chapterStartMs(_ chapter: Int) -> Double { chapter == 0 ? 0 : chapterStartsMs[chapter] }

  func chapterDurationMs(_ chapter: Int) -> Double {
    let end = chapter + 1 < chapterStartsMs.count ? chapterStartsMs[chapter + 1] : durationMs
    return end - chapterStartMs(chapter)
  }
}

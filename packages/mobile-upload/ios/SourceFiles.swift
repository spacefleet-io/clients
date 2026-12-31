import Foundation

struct UploadError: LocalizedError {
  let code: String
  init(_ code: String) { self.code = code }
  var errorDescription: String? { code }
}

struct SourceFile {
  let uri: String
  let name: String
  let size: Int
  let relativePath: String
}

/// The files an import reads, from the pick until the last byte is sent, which may be after the app was restarted.
/// A picked file is read where it lies, through a bookmark: `bookmark:<base64>`, plus `#<path in the folder>` for a file
/// of a picked folder. A file opened from another app is copied in and read from there: `copy:<folder>/<name>`, a path relative to
/// our storage because iOS moves the app's container at every update.
final class SourceFiles {
  static let root: URL = {
    var url = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
      .appendingPathComponent("space-upload", isDirectory: true)
    try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try? url.setResourceValues(values)
    return url
  }()

  private let copies = SourceFiles.root.appendingPathComponent("copies", isDirectory: true)
  private let lock = NSLock()
  /// Given out since the app started: they may be on a review screen, in no import yet, so `releaseUnused` skips them.
  private var fresh = Set<String>()

  func picked(_ urls: [URL]) throws -> [SourceFile] {
    try urls.map { url in
      try access(url) {
        let uri = "bookmark:" + (try url.bookmarkData().base64EncodedString())
        return SourceFile(uri: uri, name: url.lastPathComponent, size: try size(url), relativePath: url.lastPathComponent)
      }
    }
  }

  /// Every file under a picked folder, with its path starting at the folder's own name.
  func folder(_ folder: URL) throws -> [SourceFile] {
    try access(folder) {
      let bookmark = "bookmark:" + (try folder.bookmarkData().base64EncodedString())
      guard
        let walk = FileManager.default.enumerator(
          at: folder, includingPropertiesForKeys: [.isRegularFileKey, .fileSizeKey], options: [.skipsHiddenFiles])
      else { throw UploadError("folder_unreadable") }
      var found: [SourceFile] = []
      for case let url as URL in walk {
        guard try url.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true else { continue }
        let path = url.pathComponents.suffix(walk.level).joined(separator: "/")
        guard let fragment = path.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) else { continue }
        found.append(SourceFile(
          uri: bookmark + "#" + fragment, name: url.lastPathComponent, size: try size(url),
          relativePath: folder.lastPathComponent + "/" + path))
      }
      return found
    }
  }

  /// Files another app opened this one with: iOS put a copy in our container, in an inbox whose place depends on the
  /// iOS version, and leaves it there. That copy becomes ours; any other file is copied.
  func shared(_ urls: [URL]) throws -> [SourceFile] {
    let home = URL(fileURLWithPath: NSHomeDirectory()).resolvingSymlinksInPath().path + "/"
    return try urls.map { url in
      let folder = UUID().uuidString
      let target = copies.appendingPathComponent(folder, isDirectory: true)
      let name = url.lastPathComponent
      let file = target.appendingPathComponent(name)
      let uri = "copy:\(folder)/\(name)"
      // Before the folder is there: `releaseUnused` runs at the same moment when this share started the app.
      lock.withLock { _ = fresh.insert(uri) }
      do {
        try FileManager.default.createDirectory(at: target, withIntermediateDirectories: true)
        try access(url) {
          if url.resolvingSymlinksInPath().path.hasPrefix(home) { try FileManager.default.moveItem(at: url, to: file) }
          else { try FileManager.default.copyItem(at: url, to: file) }
        }
        return SourceFile(uri: uri, name: name, size: try size(file), relativePath: name)
      } catch {
        release(uri)
        throw error
      }
    }
  }

  func read(_ uri: String, offset: Int, length: Int) throws -> Data {
    try open(uri) { handle in
      try handle.seek(toOffset: UInt64(offset))
      var data = Data(capacity: length)
      while data.count < length {
        guard let more = try handle.read(upToCount: length - data.count), !more.isEmpty else { throw UploadError("short_read") }
        data.append(more)
      }
      return data
    }
  }

  /// Opens a file for reading. A coordinated read first brings back a file iCloud or another provider keeps online.
  func open<T>(_ uri: String, _ use: (FileHandle) throws -> T) throws -> T {
    let (granted, file) = try locate(uri)
    return try access(granted) {
      var coordination: NSError?
      var result: Result<T, Error>?
      NSFileCoordinator().coordinate(readingItemAt: file, options: .withoutChanges, error: &coordination) { url in
        result = Result {
          let handle = try FileHandle(forReadingFrom: url)
          defer { try? handle.close() }
          return try use(handle)
        }
      }
      guard let result else { throw coordination ?? UploadError("file_unreadable") }
      return try result.get()
    }
  }

  /// Gives back one file: our copy is deleted; a bookmark holds nothing.
  func release(_ uri: String) {
    lock.withLock { _ = fresh.remove(uri) }
    guard let folder = copyFolder(uri) else { return }
    try? FileManager.default.removeItem(at: copies.appendingPathComponent(folder))
  }

  /// Deletes every copy an earlier run of the app left that no import in `needed` reads.
  func releaseUnused(_ needed: [String]) {
    // Listed before asking what is in use: a copy started in between is then not in the list.
    let folders = (try? FileManager.default.contentsOfDirectory(atPath: copies.path)) ?? []
    let inUse = Set((needed + lock.withLock { Array(fresh) }).compactMap(copyFolder))
    for folder in folders where !inUse.contains(folder) {
      try? FileManager.default.removeItem(at: copies.appendingPathComponent(folder))
    }
  }

  private func copyFolder(_ uri: String) -> String? {
    guard uri.hasPrefix("copy:") else { return nil }
    return uri.dropFirst("copy:".count).split(separator: "/", maxSplits: 1).first.map(String.init)
  }

  /// The URL whose access must be opened, and the file itself (the same, unless the file is in a picked folder).
  private func locate(_ uri: String) throws -> (URL, URL) {
    if uri.hasPrefix("copy:") {
      let file = copies.appendingPathComponent(String(uri.dropFirst("copy:".count)))
      return (file, file)
    }
    let parts = uri.dropFirst("bookmark:".count).split(separator: "#", maxSplits: 1).map(String.init)
    var stale = false
    guard uri.hasPrefix("bookmark:"), let base = parts.first, let bookmark = Data(base64Encoded: base) else {
      throw UploadError("file_unreadable")
    }
    let granted = try URL(resolvingBookmarkData: bookmark, bookmarkDataIsStale: &stale)
    guard parts.count == 2, let path = parts[1].removingPercentEncoding else { return (granted, granted) }
    return (granted, granted.appendingPathComponent(path))
  }

  private func access<T>(_ url: URL, _ use: () throws -> T) rethrows -> T {
    let opened = url.startAccessingSecurityScopedResource()
    defer { if opened { url.stopAccessingSecurityScopedResource() } }
    return try use()
  }

  private func size(_ url: URL) throws -> Int {
    guard let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize else { throw UploadError("file_size_unknown") }
    return size
  }
}

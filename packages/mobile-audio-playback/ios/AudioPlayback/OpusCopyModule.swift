import Foundation
import React

/// The native half of src/opusCopy.ts: one song at a time, on its own queue, into the app's cache folder.
@objc(OpusCopy)
final class OpusCopyModule: NSObject, RCTInvalidating {
  private let worker = DispatchQueue(label: "io.spacefleet.opus-copy", qos: .utility)
  private let folder = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
    .appendingPathComponent("opus-copies", isDirectory: true)
  private let lock = NSLock()
  private var cancelled: Set<String> = []
  private var closed = false

  override init() {
    super.init()
    // Copies an earlier run of the app left behind when it was killed.
    worker.async { [folder] in try? FileManager.default.removeItem(at: folder) }
  }

  @objc static func requiresMainQueueSetup() -> Bool { false }

  func invalidate() { lock.withLock { closed = true } }

  @objc(encode:uri:tagsBase64:bitrateKbps:resolve:reject:)
  func encode(
    _ job: String, uri: String, tagsBase64: String, bitrateKbps: Double, resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    worker.async { [self] in
      let file = folder.appendingPathComponent("\(UUID().uuidString).opus")
      defer { _ = lock.withLock { cancelled.remove(job) } }
      do {
        guard let source = URL(string: uri), let tags = Data(base64Encoded: tagsBase64) else { throw CocoaError(.fileReadInvalidFileName) }
        // The system's decoder reports an unreadable file and an unknown format alike: opening it first tells them apart.
        try FileHandle(forReadingFrom: source).close()
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data().write(to: file)
        let out = try FileHandle(forWritingTo: file)
        defer { try? out.close() }
        let started = Date()
        let encoder = OpusCopyEncoder { [self] in lock.withLock { closed || cancelled.contains(job) } }
        let samples = try encoder.encode(source, tags: tags, bitrate: Int(bitrateKbps * 1000)) { try out.write(contentsOf: $0) }
        let size = try out.offset()
        AudioLog.info("opus.copy.made samples=\(samples) bytes=\(size) ms=\(Int(Date().timeIntervalSince(started) * 1000))")
        resolve(["uri": file.absoluteString, "sizeBytes": Double(size), "samples": Double(samples)])
      } catch {
        try? FileManager.default.removeItem(at: file)
        AudioLog.warn("opus.copy.failed error=\(error)")
        // The system's own sentence names the file; made again from its code, it gives the same reason without the name.
        let system = error as NSError
        reject(Self.code(of: error), NSError(domain: system.domain, code: system.code).localizedDescription, error)
      }
    }
  }

  @objc(cancel:resolve:reject:)
  func cancel(_ job: String, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
    _ = lock.withLock { cancelled.insert(job) }
    resolve(nil)
  }

  @objc(discard:resolve:reject:)
  func discard(_ uri: String, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
    worker.async { [folder] in
      if let file = URL(string: uri), file.deletingLastPathComponent().path == folder.path { try? FileManager.default.removeItem(at: file) }
      resolve(nil)
    }
  }

  /// A file that cannot be read or written may work later; anything else is a song this phone cannot copy.
  private static func code(of error: Error) -> String {
    if error is CancellationError { return "opus_copy_cancelled" }
    let domain = (error as NSError).domain
    return domain == NSCocoaErrorDomain || domain == NSPOSIXErrorDomain ? "opus_copy_io" : "opus_copy_unsupported"
  }
}

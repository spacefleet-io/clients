import CryptoKit
import React
import UIKit
import UniformTypeIdentifiers

/// The files another app opened this one with, from the app's `AppDelegate` until JS takes them.
public enum SpaceUploadOpenedFiles {
  static let arrived = Notification.Name("SpaceUploadOpenedFiles")
  private static let lock = NSLock()
  private static var waiting: [URL] = []

  public static func receive(_ urls: [URL]) {
    lock.withLock { waiting += urls }
    NotificationCenter.default.post(name: arrived, object: nil)
  }

  static func take() -> [URL] {
    lock.withLock {
      defer { waiting = [] }
      return waiting
    }
  }
}

/// The native half of `@space/mobile-upload`: picking files, reading and sealing them, and building the frames the
/// storage tunnel sends. A file's bytes stay on this side: passing them through JS costs close to a second per megabyte.
@objc(SpaceUpload)
final class SpaceUpload: RCTEventEmitter, UIDocumentPickerDelegate {
  typealias Resolve = RCTPromiseResolveBlock
  typealias Reject = RCTPromiseRejectBlock

  private let sources = SourceFiles()
  private let records = SourceFiles.root.appendingPathComponent("records", isDirectory: true)
  private let workers = DispatchQueue(label: "io.spacefleet.upload", qos: .userInitiated, attributes: .concurrent)
  /// Serial, so records reach the disk in the order they were written.
  private let recordWriter = DispatchQueue(label: "io.spacefleet.upload.records")
  private let lock = NSLock()
  /// Sealed pieces on their way out, by handle; JS frees each one once the server has it.
  private var sealed: [String: Data] = [:]
  private var picking: (folder: Bool, resolve: Resolve, reject: Reject)?
  private var backgroundTask = UIBackgroundTaskIdentifier.invalid

  override static func requiresMainQueueSetup() -> Bool { false }
  override func supportedEvents() -> [String]! { ["SpaceUploadShared"] }

  override func startObserving() {
    NotificationCenter.default.addObserver(self, selector: #selector(filesArrived), name: SpaceUploadOpenedFiles.arrived, object: nil)
  }

  override func stopObserving() {
    NotificationCenter.default.removeObserver(self, name: SpaceUploadOpenedFiles.arrived, object: nil)
  }

  override func invalidate() {
    stopObserving()
    lock.withLock { sealed = [:] }
    hideUploading()
    super.invalidate()
  }

  @objc private func filesArrived() { sendEvent(withName: "SpaceUploadShared", body: nil) }

  private func run(_ resolve: @escaping Resolve, _ reject: @escaping Reject, on queue: DispatchQueue? = nil, _ work: @escaping () throws -> Any?) {
    (queue ?? workers).async {
      do { resolve(try work()) } catch {
        NSLog("[upload] native call failed: %@", String(describing: error))
        // The system's own sentence names the file; made again from its code, it gives the same reason without the name.
        let system = error as NSError
        let plain = error is UploadError ? error : NSError(domain: system.domain, code: system.code)
        reject("upload_native_failed", plain.localizedDescription, error)
      }
    }
  }

  // MARK: picking and receiving files

  /// Resolves `[{uri, name, size, relativePath}]`, or null when the user picked nothing.
  @objc(pickFiles:resolve:reject:)
  func pickFiles(_ mimeTypes: [String], resolve: @escaping Resolve, reject: @escaping Reject) {
    let types = mimeTypes.compactMap { type -> UTType? in
      switch type {
      case "audio/*": return .audio
      case "image/*": return .image
      case "*/*": return .item
      default: return UTType(mimeType: type)
      }
    }
    pick(types.isEmpty ? [.item] : types, folder: false, resolve, reject)
  }

  @objc(pickFolder:reject:)
  func pickFolder(_ resolve: @escaping Resolve, reject: @escaping Reject) {
    pick([.folder], folder: true, resolve, reject)
  }

  private func pick(_ types: [UTType], folder: Bool, _ resolve: @escaping Resolve, _ reject: @escaping Reject) {
    DispatchQueue.main.async { [self] in
      guard picking == nil, let screen = RCTPresentedViewController() else {
        return reject("upload_pick_unavailable", "upload_pick_unavailable", nil)
      }
      picking = (folder, resolve, reject)
      let picker = UIDocumentPickerViewController(forOpeningContentTypes: types)
      picker.allowsMultipleSelection = !folder
      picker.delegate = self
      screen.present(picker, animated: true)
    }
  }

  func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
    guard let (folder, resolve, reject) = picking else { return }
    picking = nil
    guard let first = urls.first else { return resolve(nil) }
    run(resolve, reject) { [sources] in Self.toJs(folder ? try sources.folder(first) : try sources.picked(urls)) }
  }

  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
    picking?.resolve(nil)
    picking = nil
  }

  /// The files another app opened this one with, once: resolves null when nothing new came.
  @objc(takeSharedFiles:reject:)
  func takeSharedFiles(_ resolve: @escaping Resolve, reject: @escaping Reject) {
    let urls = SpaceUploadOpenedFiles.take()
    if urls.isEmpty { return resolve(nil) }
    run(resolve, reject) { [sources] in Self.toJs(try sources.shared(urls)) }
  }

  private static func toJs(_ files: [SourceFile]) -> [[String: Any]] {
    files.map { ["uri": $0.uri, "name": $0.name, "size": $0.size, "relativePath": $0.relativePath] }
  }

  @objc(releaseFile:resolve:reject:)
  func releaseFile(_ uri: String, resolve: @escaping Resolve, reject: @escaping Reject) {
    run(resolve, reject) { [sources] in
      sources.release(uri)
      return nil
    }
  }

  @objc(releaseUnusedFiles:resolve:reject:)
  func releaseUnusedFiles(_ needed: [String], resolve: @escaping Resolve, reject: @escaping Reject) {
    run(resolve, reject) { [sources] in
      sources.releaseUnused(needed)
      return nil
    }
  }

  // MARK: compressing the library

  @objc(deflateRaw:last:resolve:reject:)
  func deflateRaw(_ base64: String, last: Bool, resolve: @escaping Resolve, reject: @escaping Reject) {
    run(resolve, reject) { try LibraryDeflate.deflatePart(Self.bytes(base64), last: last).base64EncodedString() }
  }

  @objc(inflateRaw:resolve:reject:)
  func inflateRaw(_ base64: String, resolve: @escaping Resolve, reject: @escaping Reject) {
    run(resolve, reject) { try LibraryDeflate.inflateWhole(Self.bytes(base64)).base64EncodedString() }
  }

  private static func bytes(_ base64: String) throws -> Data {
    guard let bytes = Data(base64Encoded: base64) else { throw UploadError("base64_invalid") }
    return bytes
  }

  // MARK: reading and sealing

  @objc(readRange:offset:length:resolve:reject:)
  func readRange(_ uri: String, offset: Double, length: Double, resolve: @escaping Resolve, reject: @escaping Reject) {
    run(resolve, reject) { [sources] in try sources.read(uri, offset: Int(offset), length: Int(length)).base64EncodedString() }
  }

  /// SHA-256 of a whole file, in lowercase hex.
  @objc(hashFile:resolve:reject:)
  func hashFile(_ uri: String, resolve: @escaping Resolve, reject: @escaping Reject) {
    run(resolve, reject) { [sources] in
      try sources.open(uri) { handle in
        var digest = SHA256()
        while try autoreleasepool(invoking: {
          guard let data = try handle.read(upToCount: 1 << 18), !data.isEmpty else { return false }
          digest.update(data: data)
          return true
        }) {}
        return Self.hex(digest.finalize())
      }
    }
  }

  /// Seals one range of a file as one SFV1 object and keeps it here; resolves its handle and size.
  @objc(sealRange:offset:length:maxPadding:libraryKey:resolve:reject:)
  func sealRange(
    _ uri: String, offset: Double, length: Double, maxPadding: Double, libraryKey: String,
    resolve: @escaping Resolve, reject: @escaping Reject
  ) {
    run(resolve, reject) { [self] in
      let plain = try sources.read(uri, offset: Int(offset), length: Int(length))
      let bytes = try Sfv1.seal(libraryKey: Data(base64Encoded: libraryKey) ?? Data(), data: plain, maxPadding: Int(maxPadding))
      let handle = UUID().uuidString
      lock.withLock { sealed[handle] = bytes }
      return ["handle": handle, "size": bytes.count]
    }
  }

  private func slice(_ handle: String, _ offset: Double, _ length: Double) throws -> Data {
    guard let bytes = lock.withLock({ sealed[handle] }) else { throw UploadError("sealed_piece_gone") }
    let from = Int(offset), to = from + Int(length)
    guard from >= 0, to >= from, to <= bytes.count else { throw UploadError("sealed_range_invalid") }
    return bytes[from..<to]
  }

  @objc(readSealed:offset:length:resolve:reject:)
  func readSealed(_ handle: String, offset: Double, length: Double, resolve: @escaping Resolve, reject: @escaping Reject) {
    run(resolve, reject) { [self] in try slice(handle, offset, length).base64EncodedString() }
  }

  @objc(freeSealed:)
  func freeSealed(_ handle: String) {
    lock.withLock { sealed[handle] = nil }
  }

  /// One storage-tunnel `upload.data` message ("SFV1" | u32 metadata length | metadata JSON | bytes) from a slice of a
  /// sealed piece, parked in React Native's blob store so that `WebSocket.send` never sees the bytes in JS.
  @objc(buildUploadFrame:offset:length:uploadId:seq:resolve:reject:)
  func buildUploadFrame(
    _ handle: String, offset: Double, length: Double, uploadId: String, seq: Double,
    resolve: @escaping Resolve, reject: @escaping Reject
  ) {
    run(resolve, reject) { [self] in
      let store = NSSelectorFromString("store:")
      guard let blobs = bridge?.module(forName: "BlobModule") as? NSObject, blobs.responds(to: store) else {
        throw UploadError("blob_module_unavailable")
      }
      let bytes = try slice(handle, offset, length)
      let metadata = try JSONSerialization.data(withJSONObject: [
        "frame": [
          "kind": "upload.data", "uploadId": uploadId, "seq": Int(seq),
          "checksum": "sha256:" + Self.hex(SHA256.hash(data: bytes)), "ciphertextLength": bytes.count,
        ] as [String: Any]
      ])
      var message = Data(capacity: 8 + metadata.count + bytes.count)
      message.append(contentsOf: Array("SFV1".utf8))
      withUnsafeBytes(of: UInt32(metadata.count).bigEndian) { message.append(contentsOf: $0) }
      message.append(metadata)
      message.append(bytes)
      guard let blobId = blobs.perform(store, with: message)?.takeUnretainedValue() as? String else {
        throw UploadError("blob_store_failed")
      }
      return ["blobId": blobId, "size": message.count]
    }
  }

  private static func hex<D: Sequence>(_ digest: D) -> String where D.Element == UInt8 {
    digest.map { String(format: "%02x", $0) }.joined()
  }

  // MARK: the queue's records

  @objc(listRecords:reject:)
  func listRecords(_ resolve: @escaping Resolve, reject: @escaping Reject) {
    run(resolve, reject, on: recordWriter) { [records] in
      guard FileManager.default.fileExists(atPath: records.path) else { return [String]() }
      return try FileManager.default.contentsOfDirectory(at: records, includingPropertiesForKeys: nil)
        .filter { $0.pathExtension == "json" }.map { try String(contentsOf: $0, encoding: .utf8) }
    }
  }

  @objc(writeRecord:value:resolve:reject:)
  func writeRecord(_ key: String, value: String, resolve: @escaping Resolve, reject: @escaping Reject) {
    run(resolve, reject, on: recordWriter) { [records] in
      try FileManager.default.createDirectory(at: records, withIntermediateDirectories: true)
      try Data(value.utf8).write(to: records.appendingPathComponent(key + ".json"), options: .atomic)
      return nil
    }
  }

  @objc(removeRecord:resolve:reject:)
  func removeRecord(_ key: String, resolve: @escaping Resolve, reject: @escaping Reject) {
    run(resolve, reject, on: recordWriter) { [records] in
      let file = records.appendingPathComponent(key + ".json")
      if FileManager.default.fileExists(atPath: file.path) { try FileManager.default.removeItem(at: file) }
      return nil
    }
  }

  // MARK: in the background

  /// iOS has no progress notification for an upload; it lets the app finish for about half a minute after it leaves the
  /// screen. The queue on disk carries on when the app is opened again.
  @objc(showUploading:title:text:percent:)
  func showUploading(_ channel: String, title: String, text: String, percent: Double) {
    DispatchQueue.main.async { [self] in
      guard backgroundTask == .invalid else { return }
      backgroundTask = UIApplication.shared.beginBackgroundTask(withName: "SpaceUpload") { [weak self] in self?.endBackgroundTask() }
    }
  }

  @objc(hideUploading)
  func hideUploading() {
    DispatchQueue.main.async { self.endBackgroundTask() }
  }

  private func endBackgroundTask() {
    guard backgroundTask != .invalid else { return }
    UIApplication.shared.endBackgroundTask(backgroundTask)
    backgroundTask = .invalid
  }
}

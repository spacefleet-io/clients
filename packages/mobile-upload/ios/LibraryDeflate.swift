import Foundation
import zlib

/// Raw DEFLATE (no zlib or gzip wrapper) for the library, by the system's zlib.
enum LibraryDeflate {
  /// The level every app compresses the library at (LIB-FMT-07).
  private static let level: Int32 = 6
  private static let bufferSize = 1 << 16

  /// One part of a stream; every part but the `last` ends on a whole byte and leaves the stream open.
  static func deflatePart(_ plain: Data, last: Bool) throws -> Data {
    var stream = z_stream()
    let version = ZLIB_VERSION, size = Int32(MemoryLayout<z_stream>.size)
    guard deflateInit2_(&stream, level, Z_DEFLATED, -MAX_WBITS, MAX_MEM_LEVEL - 1, Z_DEFAULT_STRATEGY, version, size) == Z_OK else {
      throw UploadError("library_deflate_failed")
    }
    defer { deflateEnd(&stream) }
    return try pump(&stream, plain, failure: "library_deflate_failed") { stream in
      let status = deflate(stream, last ? Z_FINISH : Z_SYNC_FLUSH)
      // Room left in the buffer means that the flush is complete; Z_BUF_ERROR: a full buffer had already taken all of it.
      let done = last ? status == Z_STREAM_END : stream.pointee.avail_out > 0
      return (status == Z_OK || status == Z_STREAM_END || status == Z_BUF_ERROR, done)
    }
  }

  /// A whole stream opened; one that is damaged or cut short throws.
  static func inflateWhole(_ deflated: Data) throws -> Data {
    var stream = z_stream()
    guard inflateInit2_(&stream, -MAX_WBITS, ZLIB_VERSION, Int32(MemoryLayout<z_stream>.size)) == Z_OK else {
      throw UploadError("library_inflate_failed")
    }
    defer { inflateEnd(&stream) }
    return try pump(&stream, deflated, failure: "library_inflate_failed") { stream in
      let status = inflate(stream, Z_NO_FLUSH)
      return (status == Z_OK || status == Z_STREAM_END, status == Z_STREAM_END)
    }
  }

  /// Gives `input` to `step` again and again, collecting what it writes, until it says it is done.
  private static func pump(
    _ stream: inout z_stream, _ input: Data, failure: String,
    step: (UnsafeMutablePointer<z_stream>) -> (ok: Bool, done: Bool)
  ) throws -> Data {
    var output = Data()
    var buffer = [UInt8](repeating: 0, count: bufferSize)
    // A copy, because zlib asks for a pointer it may write to.
    var bytes = [UInt8](input)
    try bytes.withUnsafeMutableBufferPointer { source in
      stream.next_in = source.baseAddress
      stream.avail_in = uInt(source.count)
      while true {
        let result = buffer.withUnsafeMutableBufferPointer { target in
          stream.next_out = target.baseAddress
          stream.avail_out = uInt(target.count)
          return step(&stream)
        }
        guard result.ok else { throw UploadError(failure) }
        output.append(contentsOf: buffer[0..<(bufferSize - Int(stream.avail_out))])
        if result.done { return }
      }
    }
    return output
  }
}

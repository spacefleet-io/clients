import Foundation

/// Writes Opus packets to an Ogg file as they come, page for page like parrot-core's `writeOggOpus` (RFC 7845): the
/// light copy a phone makes has the same layout as the desktop's. Android's `OggOpusWriter.kt` is its twin, and one
/// checksum in the three test suites holds them together.
struct OggOpusWriter {
  enum Failure: Error { case short(samples: Int64, needed: Int64), badPacket }

  private static let pageTargetBytes = 4096
  private static let serial: UInt32 = 0x5041_5252  // "PARR"
  private static let continuedFlag: UInt8 = 1
  private static let firstFlag: UInt8 = 2
  private static let lastFlag: UInt8 = 4

  private static let crcTable: [UInt32] = (0..<256).map { index in
    var r = UInt32(index) << 24
    for _ in 0..<8 { r = r & 0x8000_0000 != 0 ? (r << 1) ^ 0x04c1_1db7 : r << 1 }
    return r
  }

  private let write: (Data) throws -> Void
  private let preSkip: Int64
  private var segments: [UInt8] = []
  private var body = Data()
  private var granule: Int64 = -1
  private var sequence: UInt32 = 0
  private var continued = false
  /// The page is complete but still held: it is written when another packet follows it, or marked last by `finish`.
  private var full = false
  private var decoded: Int64 = 0
  /// Where the sound ends, pre-skip included, once known: packets past it are dropped.
  private var end = Int64.max

  init(preSkip: Int, head: Data, tags: Data, write: @escaping (Data) throws -> Void) throws {
    self.write = write
    self.preSkip = Int64(preSkip)
    try append(head, granuleAfter: 0)
    try flush(Self.firstFlag)
    try append(tags, granuleAfter: 0)
    try flush(0)
  }

  mutating func packet(_ bytes: Data) throws {
    if decoded >= end { return }
    decoded += Int64(try Self.samples(in: bytes))
    try append(bytes, granuleAfter: min(decoded, end))
  }

  /// Tells the length of the sound (at 48 kHz), before the first packet that reaches past it is written.
  mutating func endAfter(_ samples: Int64) { end = preSkip + samples }

  mutating func finish() throws {
    guard decoded >= end else { throw Failure.short(samples: decoded, needed: end) }
    try flush(Self.lastFlag)
  }

  private mutating func append(_ bytes: Data, granuleAfter: Int64) throws {
    if full { try flush(0) }
    var offset = bytes.startIndex
    while true {
      let take = min(255, bytes.endIndex - offset)
      segments.append(UInt8(take))
      body.append(bytes[offset..<offset + take])
      offset += take
      if take < 255 {
        granule = granuleAfter
        full = segments.count == 255 || body.count >= Self.pageTargetBytes
        return
      }
      if segments.count == 255 {
        try flush(0)
        continued = true
      }
    }
  }

  private mutating func flush(_ flags: UInt8) throws {
    var page = Data("OggS".utf8)
    page.append(contentsOf: [0, flags | (continued ? Self.continuedFlag : 0)])
    page.appendLittleEndian(granule)
    page.appendLittleEndian(Self.serial)
    page.appendLittleEndian(sequence)
    page.appendLittleEndian(UInt32(0))
    page.append(UInt8(segments.count))
    page.append(contentsOf: segments)
    page.append(body)
    var crc: UInt32 = 0
    for byte in page { crc = (crc << 8) ^ Self.crcTable[Int(UInt8(truncatingIfNeeded: crc >> 24) ^ byte)] }
    withUnsafeBytes(of: crc.littleEndian) { page.replaceSubrange(22..<26, with: $0) }
    try write(page)
    sequence += 1
    segments.removeAll(keepingCapacity: true)
    body.removeAll(keepingCapacity: true)
    granule = -1
    continued = false
    full = false
  }

  /// The identification header (RFC 7845 §5.1), channel mapping family 0: mono or stereo.
  static func opusHead(channels: Int, preSkip: Int, inputSampleRate: Int) -> Data {
    var head = Data("OpusHead".utf8)
    head.append(contentsOf: [1, UInt8(channels)])
    head.appendLittleEndian(UInt16(preSkip))
    head.appendLittleEndian(UInt32(inputSampleRate))
    head.append(contentsOf: [0, 0, 0])
    return head
  }

  /// Samples at 48 kHz in one Opus packet, from its first byte (RFC 6716 §3.1).
  static func samples(in packet: Data) throws -> Int {
    guard let toc = packet.first else { throw Failure.badPacket }
    let config = Int(toc >> 3)
    let frame = config < 12 ? [480, 960, 1920, 2880][config & 3] : config < 16 ? [480, 960][config & 1] : 120 << (config & 3)
    switch toc & 3 {
    case 0: return frame
    case 3:
      guard packet.count > 1 else { throw Failure.badPacket }
      return frame * Int(packet[packet.startIndex + 1] & 0x3f)
    default: return frame * 2
    }
  }
}

private extension Data {
  mutating func appendLittleEndian(_ value: some FixedWidthInteger) {
    Swift.withUnsafeBytes(of: value.littleEndian) { append(contentsOf: $0) }
  }
}

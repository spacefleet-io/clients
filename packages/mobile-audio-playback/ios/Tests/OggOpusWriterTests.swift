import CryptoKit
import XCTest

/// @req PAR-FMT-02[parrot] The Ogg file of the light copy an iPhone makes.
final class OggOpusWriterTests: XCTestCase {
  private func packet(_ index: Int) -> Data {
    let size = index == 10 ? 255 * 600 : index == 20 ? 510 : index == 30 ? 255 * 300 - 1 : 2 + index * index * 37 % 700
    // 0xfc: one 20 ms full-band stereo frame.
    return Data((0..<size).map { $0 == 0 ? 0xfc : UInt8(truncatingIfNeeded: index * 31 + $0) })
  }

  private func write(packets: Int, samples: Int64) throws -> Data {
    var file = Data()
    let head = OggOpusWriter.opusHead(channels: 2, preSkip: 312, inputSampleRate: 44_100)
    var writer = try OggOpusWriter(preSkip: 312, head: head, tags: Data((0..<5000).map { UInt8(truncatingIfNeeded: $0) })) { file.append($0) }
    writer.endAfter(samples)
    for index in 0..<packets { try writer.packet(packet(index)) }
    try writer.finish()
    return file
  }

  /// The same packets and the same checksum as oggOpus.test.ts and OpusCopyTest.kt.
  func testWritesTheSameFileAsTheDesktop() throws {
    let hash = SHA256.hash(data: try write(packets: 200, samples: 200 * 960 - 312 - 500)).map { String(format: "%02x", $0) }.joined()
    XCTAssertEqual(hash, "de780ca738fe9d4be88877fb9f92eae392e527ae29af04cc5803f4469ab3c15b")
  }

  func testDropsThePacketsPastTheEnd() throws {
    XCTAssertEqual(try write(packets: 50, samples: 40 * 960 - 312), try write(packets: 40, samples: 40 * 960 - 312))
  }

  func testRefusesAStreamShorterThanItsSound() {
    XCTAssertThrowsError(try write(packets: 2, samples: 1920))
  }
}

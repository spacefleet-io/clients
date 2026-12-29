import AVFoundation

/// Makes a song's Opus copy on the iPhone (PAR-FMT-02) with the system's own decoders, resampler and Opus encoder.
/// Streams from end to end: memory does not grow with the length of the song.
struct OpusCopyEncoder {
  enum Failure: Error { case noSound, cutShort, noConverter, noPacket }

  private static let rate = 48_000.0
  private static let packetFrames: AVAudioFrameCount = 960
  private static let blockFrames: AVAudioFrameCount = 16_384
  /// Whole 20 ms frames of silence, more than any encoder's delay: they push out the last packets.
  private static let tailFrames: AVAudioFrameCount = 6 * 960

  let cancelled: () -> Bool

  /// Writes the copy of `source` through `write` and returns its length in samples at 48 kHz.
  func encode(_ source: URL, tags: Data, bitrate: Int, write: @escaping (Data) throws -> Void) throws -> Int64 {
    let file = try AVAudioFile(forReading: source)
    let read = file.processingFormat
    let channels = min(2, read.channelCount)
    guard file.length > 0, let block = AVAudioPCMBuffer(pcmFormat: read, frameCapacity: Self.blockFrames) else { throw Failure.noSound }
    guard let mixedFormat = AVAudioFormat(standardFormatWithSampleRate: read.sampleRate, channels: channels),
      let fullBand = AVAudioFormat(standardFormatWithSampleRate: Self.rate, channels: channels),
      let resampler = AVAudioConverter(from: mixedFormat, to: fullBand)
    else { throw Failure.noConverter }
    resampler.sampleRateConverterQuality = AVAudioQuality.max.rawValue
    // No leading samples: the sound starts where its original starts.
    resampler.primeMethod = .normal

    let samplesOf = { (frames: Int64) in Int64((Double(frames) * Self.rate / read.sampleRate).rounded()) }
    var packets = try PacketWriter(format: fullBand, inputRate: read.sampleRate, tags: tags, bitrate: bitrate, write: write)
    var fed: Int64 = 0
    var made: Int64 = 0
    var failure: Error?
    let input: AVAudioConverterInputBlock = { _, status in
      do {
        if file.framePosition < file.length { try file.read(into: block) } else { block.frameLength = 0 }
      } catch { failure = error; block.frameLength = 0 }
      guard block.frameLength > 0, let mixed = Self.mix(block, to: mixedFormat) else {
        status.pointee = .endOfStream
        return nil
      }
      fed += Int64(mixed.frameLength)
      status.pointee = .haveData
      return mixed
    }
    while true {
      if cancelled() { throw CancellationError() }
      guard let sound = AVAudioPCMBuffer(pcmFormat: fullBand, frameCapacity: Self.blockFrames) else { throw Failure.noConverter }
      var problem: NSError?
      let status = resampler.convert(to: sound, error: &problem, withInputFrom: input)
      if let error = failure ?? problem { throw error }
      if status == .endOfStream {
        // The length is the original's, whatever the resampler rounded at the end.
        sound.frameLength = UInt32(min(Int64(sound.frameLength), max(0, samplesOf(fed) - made)))
      }
      made += Int64(sound.frameLength)
      try packets.feed(sound)
      if status == .endOfStream { break }
      if status == .error { throw Failure.noConverter }
    }
    guard fed > 0 else { throw Failure.noSound }
    // A copy cut short must not pass for the song; a stated length is only an estimate for some files.
    guard fed >= file.length - Int64(read.sampleRate) else { throw Failure.cutShort }
    guard let silence = AVAudioPCMBuffer(pcmFormat: fullBand, frameCapacity: Self.tailFrames * 2) else { throw Failure.noConverter }
    let samples = samplesOf(fed)
    silence.frameLength = Self.tailFrames + UInt32(max(0, samples - made))
    for channel in 0..<Int(channels) {
      silence.floatChannelData?[channel].update(repeating: 0, count: Int(silence.frameLength))
    }
    try packets.finish(after: samples, silence: silence)
    return samples
  }

  /// Surround is folded as on the desktop: even channels to the left, odd ones to the right.
  private static func mix(_ sound: AVAudioPCMBuffer, to format: AVAudioFormat) -> AVAudioPCMBuffer? {
    let from = Int(sound.format.channelCount)
    if from <= 2 { return sound }
    guard let mixed = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: sound.frameLength),
      let source = sound.floatChannelData, let target = mixed.floatChannelData
    else { return nil }
    mixed.frameLength = sound.frameLength
    for side in 0..<2 {
      let channels = Array(stride(from: side, to: from, by: 2))
      for frame in 0..<Int(sound.frameLength) {
        target[side][frame] = channels.reduce(Float(0)) { $0 + source[$1][frame] } / Float(channels.count)
      }
    }
    return mixed
  }

  /// The system's Opus encoder in front of the Ogg writer.
  private struct PacketWriter {
    private let encoder: AVAudioConverter
    private let packet: AVAudioCompressedBuffer
    private let inputRate: Double
    private let tags: Data
    private let write: (Data) throws -> Void
    private var writer: OggOpusWriter?

    init(format: AVAudioFormat, inputRate: Double, tags: Data, bitrate: Int, write: @escaping (Data) throws -> Void) throws {
      var opus = AudioStreamBasicDescription(
        mSampleRate: OpusCopyEncoder.rate, mFormatID: kAudioFormatOpus, mFormatFlags: 0, mBytesPerPacket: 0,
        mFramesPerPacket: OpusCopyEncoder.packetFrames, mBytesPerFrame: 0, mChannelsPerFrame: format.channelCount, mBitsPerChannel: 0, mReserved: 0)
      guard let output = AVAudioFormat(streamDescription: &opus), let encoder = AVAudioConverter(from: format, to: output) else {
        throw Failure.noConverter
      }
      encoder.bitRate = bitrate
      self.encoder = encoder
      packet = AVAudioCompressedBuffer(format: output, packetCapacity: 1, maximumPacketSize: encoder.maximumOutputPacketSize)
      self.inputRate = inputRate
      self.tags = tags
      self.write = write
    }

    mutating func feed(_ sound: AVAudioPCMBuffer) throws {
      if sound.frameLength > 0 { try drain(sound, last: false) }
    }

    mutating func finish(after samples: Int64, silence: AVAudioPCMBuffer) throws {
      try open()
      writer?.endAfter(samples)
      try drain(silence, last: true)
      try writer?.finish()
    }

    private mutating func open() throws {
      if writer != nil { return }
      let preSkip = Int(encoder.primeInfo.leadingFrames)
      let head = OggOpusWriter.opusHead(channels: Int(encoder.inputFormat.channelCount), preSkip: preSkip, inputSampleRate: Int(inputRate))
      writer = try OggOpusWriter(preSkip: preSkip, head: head, tags: tags, write: write)
    }

    private mutating func drain(_ sound: AVAudioPCMBuffer, last: Bool) throws {
      var given = false
      while true {
        packet.byteLength = 0
        packet.packetCount = 0
        var problem: NSError?
        let status = encoder.convert(to: packet, error: &problem) { _, status in
          if given {
            status.pointee = last ? .endOfStream : .noDataNow
            return nil
          }
          given = true
          status.pointee = .haveData
          return sound
        }
        if let problem { throw problem }
        if packet.packetCount > 0, packet.byteLength > 0 {
          try open()
          try writer?.packet(Data(bytes: packet.data, count: Int(packet.byteLength)))
        }
        switch status {
        case .haveData: continue
        case .inputRanDry, .endOfStream: return
        default: throw Failure.noPacket
        }
      }
    }
  }
}

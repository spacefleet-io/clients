package com.spacefleet.audioplayback

import android.content.Context
import android.media.AudioFormat
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.media.MediaFormat
import android.net.Uri
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.MediaFormatUtil
import androidx.media3.common.util.UnstableApi
import androidx.media3.inspector.MediaExtractorCompat
import java.io.OutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.CancellationException
import kotlin.math.roundToInt

/**
 * Makes a song's Opus copy on the phone (PAR-FMT-02): the player's own extractor and decoders read the file, so every
 * song this phone plays can be copied, and Android's Opus encoder writes it. Streams from end to end: memory does not
 * grow with the length of the song.
 */
@OptIn(UnstableApi::class)
class OpusCopyEncoder(private val context: Context, private val cancelled: () -> Boolean) {
    /** Writes the copy of [uri] to [out] and returns its length in samples at 48 kHz. */
    fun encode(uri: Uri, tags: ByteArray, bitrate: Int, out: OutputStream): Long {
        val extractor = MediaExtractorCompat(context)
        try {
            extractor.setDataSource(uri, 0)
            val track = (0 until extractor.trackCount).firstOrNull {
                extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME).orEmpty().startsWith("audio/")
            } ?: throw IllegalArgumentException("no_audio_track")
            extractor.selectTrack(track)
            val format = extractor.getTrackFormat(track)
            val mime = format.getString(MediaFormat.KEY_MIME)
            var delay = format.count(MediaFormat.KEY_ENCODER_DELAY)
            var padding = format.count(MediaFormat.KEY_ENCODER_PADDING)
            if (mime == MimeTypes.AUDIO_MPEG && delay >= MP3_DECODER_DELAY) {
                // Media3 counts the MP3 decoder's own delay in; Android's decoder already moved the sound back by it.
                delay -= MP3_DECODER_DELAY
                padding += MP3_DECODER_DELAY
            }
            val copy = OpusCopy(delay, padding, tags, bitrate, out)
            try {
                when (mime) {
                    MimeTypes.AUDIO_RAW -> readRaw(extractor, format, copy)
                    MimeTypes.AUDIO_ALAC -> readAlac(extractor, format, copy)
                    else -> decode(extractor, format, copy)
                }
                // Media3 takes a read error for the end of the file: a copy cut short must not pass for the song.
                val durationUs = if (format.containsKey(MediaFormat.KEY_DURATION)) format.getLong(MediaFormat.KEY_DURATION) else 0
                check(copy.fedUs >= durationUs - MISSING_US) { "cut_short_at_${copy.fedUs}_of_$durationUs" }
                return copy.finish()
            } finally {
                copy.release()
            }
        } finally {
            extractor.release()
        }
    }

    private fun checkCancelled() {
        if (cancelled()) throw CancellationException("cancelled")
    }

    /** Gives [use] every sample; for sound Media3 hands over without a codec of its own. */
    private inline fun eachSample(extractor: MediaExtractorCompat, use: (ByteBuffer) -> Unit) {
        var buffer = ByteBuffer.allocate(64 * 1024)
        var more = extractor.sampleTrackIndex >= 0
        while (more) {
            checkCancelled()
            if (extractor.sampleSize > buffer.capacity()) buffer = ByteBuffer.allocate(extractor.sampleSize.toInt())
            buffer.clear()
            val size = extractor.readSampleData(buffer, 0)
            buffer.position(0).limit(size)
            use(buffer)
            more = extractor.advance()
        }
    }

    /** The next FLAC frame; false at the end, where Media3's FLAC reader gives its last frame again and again. */
    private fun advanceFlac(extractor: MediaExtractorCompat): Boolean {
        val time = extractor.sampleTime
        return extractor.advance() && extractor.sampleTime != time
    }

    /** Android's own decoder where it has one: a phone maker's may trim differently, and the copy must be the same on every phone. */
    private fun decoderFor(mime: String): MediaCodec {
        val own = MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos.firstOrNull {
            !it.isEncoder && it.name.startsWith("c2.android.") && it.supportedTypes.any { type -> type.equals(mime, ignoreCase = true) }
        }
        return if (own == null) MediaCodec.createDecoderByType(mime) else MediaCodec.createByCodecName(own.name)
    }

    private fun readRaw(extractor: MediaExtractorCompat, format: MediaFormat, copy: OpusCopy) {
        val encoding = MediaFormatUtil.getInteger(format, MediaFormatUtil.KEY_PCM_ENCODING_EXTENDED, format.pcmEncoding())
        eachSample(extractor) { copy.feed(it, encoding, format.channels(), format.rate()) }
    }

    private fun readAlac(extractor: MediaExtractorCompat, format: MediaFormat, copy: OpusCopy) {
        val config = AlacConfig.parse(MediaFormatUtil.getArray(checkNotNull(format.getByteBuffer("csd-0")) { "alac: no config" }))
        val decoder = AlacFrameDecoder(config)
        val pcm = ByteBuffer.allocate(decoder.maxOutputBytes).order(ByteOrder.LITTLE_ENDIAN)
        eachSample(extractor) {
            pcm.clear()
            decoder.decodeFrame(it.array(), it.limit(), pcm)
            pcm.flip()
            copy.feed(pcm, AlacAudioRenderer.pcmEncodingOf(config), config.channels, config.sampleRate)
        }
    }

    private fun decode(extractor: MediaExtractorCompat, format: MediaFormat, copy: OpusCopy) {
        // OpusCopy trims the padding itself: codecs differ in whether they do.
        format.setInteger(MediaFormat.KEY_ENCODER_DELAY, 0)
        format.setInteger(MediaFormat.KEY_ENCODER_PADDING, 0)
        format.setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, maxOf(MIN_INPUT_BYTES, format.count(MediaFormat.KEY_MAX_INPUT_SIZE)))
        val mime = checkNotNull(format.getString(MediaFormat.KEY_MIME))
        val codec = decoderFor(mime)
        try {
            codec.configure(format, null, null, 0)
            codec.start()
            val info = MediaCodec.BufferInfo()
            var output = codec.outputFormat
            var more = extractor.sampleTrackIndex >= 0
            var allRead = false
            while (true) {
                checkCancelled()
                if (!allRead) {
                    val index = codec.dequeueInputBuffer(0)
                    if (index >= 0) {
                        if (!more) {
                            codec.queueInputBuffer(index, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                            allRead = true
                        } else {
                            val size = extractor.readSampleData(checkNotNull(codec.getInputBuffer(index)), 0)
                            codec.queueInputBuffer(index, 0, size, extractor.sampleTime, 0)
                            more = if (mime == MimeTypes.AUDIO_FLAC) advanceFlac(extractor) else extractor.advance()
                        }
                    }
                }
                val index = codec.dequeueOutputBuffer(info, WAIT_US)
                if (index == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) output = codec.outputFormat
                if (index < 0) continue
                if (info.size > 0) {
                    val pcm = checkNotNull(codec.getOutputBuffer(index))
                    pcm.position(info.offset).limit(info.offset + info.size)
                    copy.feed(pcm, output.pcmEncoding(), output.channels(), output.rate())
                }
                codec.releaseOutputBuffer(index, false)
                if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) return
            }
        } finally {
            codec.release()
        }
    }

    private companion object {
        const val MIN_INPUT_BYTES = 256 * 1024
        /** Samples Android's MP3 decoder drops at the start, and makes up with silence at the end. */
        const val MP3_DECODER_DELAY = 529
        const val WAIT_US = 5_000L
        /** A file's stated length is only a rounded or estimated one. */
        const val MISSING_US = 1_000_000L
    }
}

private fun MediaFormat.count(key: String) = MediaFormatUtil.getInteger(this, key, 0)
private fun MediaFormat.channels() = getInteger(MediaFormat.KEY_CHANNEL_COUNT)
private fun MediaFormat.rate() = getInteger(MediaFormat.KEY_SAMPLE_RATE)
private fun MediaFormat.pcmEncoding() = MediaFormatUtil.getInteger(this, MediaFormat.KEY_PCM_ENCODING, AudioFormat.ENCODING_PCM_16BIT)

/** Decoded sound in, Ogg Opus out: trims the source's own padding, mixes to stereo, resamples, encodes. */
@OptIn(UnstableApi::class)
private class OpusCopy(private var toSkip: Int, private val padding: Int, private val tags: ByteArray, private val bitrate: Int, private val out: OutputStream) {
    private var rate = 0
    private var sourceChannels = 0
    private var channels = 0
    private var resampler: Resampler48k? = null
    private lateinit var codec: MediaCodec
    private var writer: OggOpusWriter? = null
    private var preSkip = DEFAULT_PRE_SKIP
    private var fed = 0L
    val fedUs get() = if (rate == 0) 0 else fed * 1_000_000 / rate
    private var queued = 0L
    /** Mixed sound not yet passed on: its last [padding] frames may be the source encoder's own padding. */
    private var mixed = FloatArray(0)
    private var waiting = 0
    private var packet = ByteArray(4096)
    private val info = MediaCodec.BufferInfo()

    private fun start(channelCount: Int, sampleRate: Int) {
        rate = sampleRate
        sourceChannels = channelCount
        channels = minOf(2, channelCount)
        if (rate != Resampler48k.RATE) resampler = Resampler48k(rate, channels)
        codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_OPUS)
        val format = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_OPUS, Resampler48k.RATE, channels)
        format.setInteger(MediaFormat.KEY_BIT_RATE, bitrate)
        format.setInteger(MediaFormat.KEY_BITRATE_MODE, MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_VBR)
        codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        codec.start()
    }

    fun feed(pcm: ByteBuffer, encoding: Int, channelCount: Int, sampleRate: Int) {
        if (rate == 0) start(channelCount, sampleRate)
        else require(channelCount == sourceChannels && sampleRate == rate) { "format_changed_midway" }
        // Android's codecs hand over native order; only a few WAV-like files say big endian, by their encoding.
        val bigEndian = encoding == C.ENCODING_PCM_16BIT_BIG_ENDIAN || encoding == C.ENCODING_PCM_24BIT_BIG_ENDIAN || encoding == C.ENCODING_PCM_32BIT_BIG_ENDIAN
        pcm.order(if (bigEndian) ByteOrder.BIG_ENDIAN else ByteOrder.LITTLE_ENDIAN)
        val sampleBytes = when (encoding) {
            C.ENCODING_PCM_8BIT -> 1
            C.ENCODING_PCM_16BIT, C.ENCODING_PCM_16BIT_BIG_ENDIAN -> 2
            C.ENCODING_PCM_24BIT, C.ENCODING_PCM_24BIT_BIG_ENDIAN -> 3
            C.ENCODING_PCM_32BIT, C.ENCODING_PCM_32BIT_BIG_ENDIAN, C.ENCODING_PCM_FLOAT -> 4
            else -> throw IllegalArgumentException("pcm_encoding_$encoding")
        }
        val frameBytes = sampleBytes * sourceChannels
        val skipped = minOf(toSkip, pcm.remaining() / frameBytes)
        toSkip -= skipped
        pcm.position(pcm.position() + skipped * frameBytes)
        val count = pcm.remaining() / frameBytes
        if ((waiting + count) * channels > mixed.size) mixed = mixed.copyOf((waiting + count) * channels)
        var at = waiting * channels
        repeat(count) {
            var left = 0f
            var right = 0f
            for (channel in 0 until sourceChannels) {
                val value = when {
                    sampleBytes == 1 -> ((pcm.get().toInt() and 0xff) - 128) / 128f
                    sampleBytes == 2 -> pcm.short / 32768f
                    encoding == C.ENCODING_PCM_FLOAT -> pcm.float
                    sampleBytes == 4 -> pcm.int / 2147483648f
                    bigEndian -> ((pcm.get().toInt() shl 16) or (pcm.short.toInt() and 0xffff)) / 8388608f
                    else -> ((pcm.short.toInt() and 0xffff) or (pcm.get().toInt() shl 16)) / 8388608f
                }
                if (channel and 1 == 0) left += value else right += value
            }
            // Surround is folded as on the desktop: even channels to the left, odd ones to the right.
            mixed[at++] = left / ((sourceChannels + 1) / 2)
            if (channels == 2) mixed[at++] = right / (sourceChannels / 2)
        }
        waiting += count
        val ready = waiting - padding
        if (ready <= 0) return
        pass(ready)
        System.arraycopy(mixed, ready * channels, mixed, 0, padding * channels)
        waiting = padding
    }

    private fun pass(frames: Int) {
        fed += frames
        val resampler = resampler ?: return encode(mixed, frames)
        resampler.feed(mixed, frames)
        encode(resampler.output, resampler.frames)
    }

    /** Ends the copy and returns its length in samples. */
    fun finish(): Long {
        require(fed > 0) { "no_sound" }
        resampler?.let {
            it.finish()
            encode(it.output, it.frames)
        }
        val samples = queued
        drain(0)
        ended = samples
        writer?.endAfter(samples)
        // Silence pushes out the last packets: the encoder holds back its pre-skip.
        encode(FloatArray(TAIL_FRAMES * channels), TAIL_FRAMES)
        val index = inputBuffer()
        codec.queueInputBuffer(index, 0, 0, timeUs(), MediaCodec.BUFFER_FLAG_END_OF_STREAM)
        while (!drain(WAIT_US)) Unit
        checkNotNull(writer) { "no_packets" }.finish()
        return samples
    }

    private var ended: Long? = null

    private fun timeUs() = queued * 1_000_000 / Resampler48k.RATE

    private fun inputBuffer(): Int {
        while (true) {
            val index = codec.dequeueInputBuffer(0)
            if (index >= 0) return index
            drain(WAIT_US)
        }
    }

    private fun encode(sound: FloatArray, frames: Int) {
        var done = 0
        while (done < frames) {
            val index = inputBuffer()
            val buffer = checkNotNull(codec.getInputBuffer(index)).order(ByteOrder.nativeOrder())
            buffer.clear()
            val count = minOf(frames - done, buffer.capacity() / (2 * channels))
            for (at in done * channels until (done + count) * channels) {
                buffer.putShort((sound[at] * 32768f).roundToInt().coerceIn(-32768, 32767).toShort())
            }
            codec.queueInputBuffer(index, 0, count * 2 * channels, timeUs(), 0)
            queued += count
            done += count
        }
        drain(0)
    }

    /** Writes the packets that are ready; true once the encoder said it has no more. */
    private fun drain(waitUs: Long): Boolean {
        var wait = waitUs
        while (true) {
            val index = codec.dequeueOutputBuffer(info, wait)
            wait = 0
            if (index == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                codec.outputFormat.getByteBuffer("csd-0")?.let { preSkip = preSkipOf(MediaFormatUtil.getArray(it)) ?: preSkip }
                continue
            }
            if (index == MediaCodec.INFO_TRY_AGAIN_LATER) return false
            if (index < 0) continue
            if (info.size > 0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0) {
                if (packet.size < info.size) packet = ByteArray(info.size)
                val buffer = checkNotNull(codec.getOutputBuffer(index))
                buffer.position(info.offset)
                buffer.get(packet, 0, info.size)
                val writer = writer ?: OggOpusWriter(out, preSkip, OggOpusWriter.opusHead(channels, preSkip, rate), tags).also { made ->
                    ended?.let(made::endAfter)
                    writer = made
                }
                writer.packet(packet, info.size)
            }
            codec.releaseOutputBuffer(index, false)
            if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) return true
        }
    }

    fun release() {
        if (::codec.isInitialized) codec.release()
    }

    private companion object {
        /** libopus's delay, for an encoder that does not tell its own (as parrot-core's OPUS_DEFAULT_PRE_SKIP). */
        const val DEFAULT_PRE_SKIP = 312
        /** Whole 20 ms frames of silence, more than any encoder's delay. */
        const val TAIL_FRAMES = 6 * 960
        const val WAIT_US = 5_000L

        /** The pre-skip of the `OpusHead` in the encoder's first buffer, which Android wraps in markers of its own. */
        fun preSkipOf(config: ByteArray): Int? {
            val at = String(config, Charsets.ISO_8859_1).indexOf("OpusHead")
            if (at < 0 || at + 12 > config.size) return null
            return (config[at + 10].toInt() and 0xff) or ((config[at + 11].toInt() and 0xff) shl 8)
        }
    }
}

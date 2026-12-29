package com.spacefleet.audioplayback

import java.io.OutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * Writes Opus packets to an Ogg file as they come, page for page like parrot-core's `writeOggOpus` (RFC 7845): the light
 * copy a phone makes has the same layout as the desktop's. `ios/AudioPlayback/Core/OggOpusWriter.swift` is its twin, and
 * one checksum in the three test suites holds them together.
 */
class OggOpusWriter(private val out: OutputStream, private val preSkip: Int, head: ByteArray, tags: ByteArray) {
    private val page = ByteArray(HEADER_BYTES + MAX_SEGMENTS * (1 + MAX_SEGMENTS))
    private val segments = ByteArray(MAX_SEGMENTS)
    private val body = ByteArray(MAX_SEGMENTS * MAX_SEGMENTS)
    private var segmentCount = 0
    private var bodySize = 0
    private var granule = -1L
    private var sequence = 0
    private var continued = false
    /** The page is complete but still held: it is written when another packet follows it, or marked last by [finish]. */
    private var full = false
    private var decoded = 0L
    /** Where the sound ends, pre-skip included, once known: packets past it are dropped. */
    private var end = Long.MAX_VALUE

    init {
        append(head, head.size, 0)
        flush(FLAG_FIRST)
        append(tags, tags.size, 0)
        flush(0)
    }

    fun packet(bytes: ByteArray, size: Int) {
        if (decoded >= end) return
        decoded += opusPacketSamples(bytes, size)
        append(bytes, size, minOf(decoded, end))
    }

    /** Tells the length of the sound (at 48 kHz), before the first packet that reaches past it is written. */
    fun endAfter(samples: Long) {
        end = preSkip + samples
    }

    fun finish() {
        check(decoded >= end) { "OGG_OPUS_SHORT: $decoded samples encoded, $end needed" }
        flush(FLAG_LAST)
    }

    private fun append(bytes: ByteArray, size: Int, granuleAfter: Long) {
        if (full) flush(0)
        var offset = 0
        while (true) {
            val take = minOf(MAX_SEGMENTS, size - offset)
            segments[segmentCount++] = take.toByte()
            System.arraycopy(bytes, offset, body, bodySize, take)
            bodySize += take
            offset += take
            if (take < MAX_SEGMENTS) {
                granule = granuleAfter
                full = segmentCount == MAX_SEGMENTS || bodySize >= PAGE_TARGET_BYTES
                return
            }
            if (segmentCount == MAX_SEGMENTS) {
                flush(0)
                continued = true
            }
        }
    }

    private fun flush(flags: Int) {
        val size = HEADER_BYTES + segmentCount + bodySize
        val header = ByteBuffer.wrap(page).order(ByteOrder.LITTLE_ENDIAN)
        header.put('O'.code.toByte()).put('g'.code.toByte()).put('g'.code.toByte()).put('S'.code.toByte())
        header.put(0).put((flags or if (continued) FLAG_CONTINUED else 0).toByte())
        header.putLong(granule).putInt(SERIAL).putInt(sequence++).putInt(0)
        header.put(segmentCount.toByte()).put(segments, 0, segmentCount).put(body, 0, bodySize)
        header.putInt(CRC_AT, oggCrc(page, size))
        out.write(page, 0, size)
        segmentCount = 0
        bodySize = 0
        granule = -1
        continued = false
        full = false
    }

    companion object {
        private const val HEADER_BYTES = 27
        private const val CRC_AT = 22
        private const val MAX_SEGMENTS = 255
        private const val PAGE_TARGET_BYTES = 4096
        private const val SERIAL = 0x50415252 // "PARR"
        private const val FLAG_CONTINUED = 1
        private const val FLAG_FIRST = 2
        private const val FLAG_LAST = 4

        private val crcTable = IntArray(256) { index ->
            var r = index shl 24
            repeat(8) { r = if (r < 0) (r shl 1) xor 0x04c11db7 else r shl 1 }
            r
        }

        private fun oggCrc(bytes: ByteArray, size: Int): Int {
            var crc = 0
            for (i in 0 until size) crc = (crc shl 8) xor crcTable[((crc ushr 24) xor bytes[i].toInt()) and 0xff]
            return crc
        }

        /** The identification header (RFC 7845 §5.1), channel mapping family 0: mono or stereo. */
        fun opusHead(channels: Int, preSkip: Int, inputSampleRate: Int): ByteArray =
            ByteBuffer.allocate(19).order(ByteOrder.LITTLE_ENDIAN).put("OpusHead".toByteArray(Charsets.US_ASCII))
                .put(1).put(channels.toByte()).putShort(preSkip.toShort()).putInt(inputSampleRate).putShort(0).put(0).array()

        /** Samples at 48 kHz in one Opus packet, from its first byte (RFC 6716 §3.1). */
        fun opusPacketSamples(bytes: ByteArray, size: Int): Int {
            require(size > 0) { "OPUS_EMPTY_PACKET" }
            val toc = bytes[0].toInt() and 0xff
            val config = toc shr 3
            val frame = when {
                config < 12 -> intArrayOf(480, 960, 1920, 2880)[config and 3]
                config < 16 -> intArrayOf(480, 960)[config and 1]
                else -> 120 shl (config and 3)
            }
            val frames = when (toc and 3) {
                0 -> 1
                3 -> { require(size > 1) { "OPUS_BAD_PACKET" }; bytes[1].toInt() and 0x3f }
                else -> 2
            }
            return frame * frames
        }
    }
}

package com.spacefleet.audioplayback

import java.io.ByteArrayOutputStream
import java.security.MessageDigest
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.sin
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** @req PAR-FMT-02[parrot] The parts of the phone's light copy that need no phone: the Ogg file and the resampler. */
class OpusCopyTest {
    private fun packet(index: Int): ByteArray {
        val size = when (index) { 10 -> 255 * 600; 20 -> 510; 30 -> 255 * 300 - 1; else -> 2 + index * index * 37 % 700 }
        // 0xfc: one 20 ms full-band stereo frame.
        return ByteArray(size) { if (it == 0) 0xfc.toByte() else (index * 31 + it).toByte() }
    }

    private fun write(packets: Int, samples: Long): ByteArray {
        val out = ByteArrayOutputStream()
        val writer = OggOpusWriter(out, 312, OggOpusWriter.opusHead(2, 312, 44_100), ByteArray(5000) { it.toByte() })
        writer.endAfter(samples)
        for (index in 0 until packets) packet(index).let { writer.packet(it, it.size) }
        writer.finish()
        return out.toByteArray()
    }

    /** The same packets and the same checksum as oggOpus.test.ts and OggOpusWriterTests.swift. */
    @Test
    fun writesTheSameFileAsTheDesktop() {
        val hash = MessageDigest.getInstance("SHA-256").digest(write(200, 200 * 960L - 312 - 500)).joinToString("") { "%02x".format(it) }
        assertEquals("de780ca738fe9d4be88877fb9f92eae392e527ae29af04cc5803f4469ab3c15b", hash)
    }

    @Test
    fun dropsThePacketsPastTheEnd() {
        assertTrue(write(50, 40 * 960L - 312).contentEquals(write(40, 40 * 960L - 312)))
    }

    @Test
    fun refusesAStreamShorterThanItsSound() {
        assertThrows(IllegalStateException::class.java) { write(2, 1920) }
    }

    private fun resample(rate: Int, input: FloatArray, block: Int): FloatArray {
        val resampler = Resampler48k(rate, 2)
        val out = ArrayList<Float>()
        fun take() { for (i in 0 until resampler.frames * 2) out.add(resampler.output[i]) }
        for (at in 0 until input.size / 2 step block) {
            val count = minOf(block, input.size / 2 - at)
            resampler.feed(input.copyOfRange(at * 2, (at + count) * 2), count)
            take()
        }
        resampler.finish()
        take()
        return out.toFloatArray()
    }

    private fun tones(rate: Int, frames: Int, left: Double, right: Double) = FloatArray(frames * 2) {
        (0.5 * sin(2 * PI * (if (it % 2 == 0) left else right) * (it / 2) / rate)).toFloat()
    }

    @Test
    fun keepsTonesInPlaceAtEveryRate() {
        for (rate in listOf(8_000, 22_050, 44_100, 88_200, 96_000, 192_000)) {
            val right = minOf(rate * 0.4, 18_000.0)
            val out = resample(rate, tones(rate, rate / 2 + 7, 440.0, right), 1152)
            val expected = tones(48_000, out.size / 2, 440.0, right)
            assertEquals(((rate / 2 + 7) * 48_000L + rate / 2) / rate, out.size / 2L)
            // Away from the edges, where the tone starts and stops at once.
            val worst = (1000 until out.size - 1000).maxOf { abs(out[it] - expected[it]) }
            assertTrue("$rate Hz: off by $worst", worst < 2e-4)
        }
    }

    @Test
    fun removesWhat48kHzCannotCarry() {
        val out = resample(96_000, tones(96_000, 48_000, 30_000.0, 40_000.0), 4096)
        assertTrue((1000 until out.size - 1000).maxOf { abs(out[it]) } < 2e-4)
    }

    @Test
    fun doesNotDependOnHowTheSoundIsCut() {
        val input = tones(44_100, 10_000, 440.0, 5_000.0)
        assertTrue(resample(44_100, input, 1).contentEquals(resample(44_100, input, 10_000)))
    }
}

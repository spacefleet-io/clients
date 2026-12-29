package com.spacefleet.audioplayback

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Brings interleaved sound to 48 kHz, the only full-band rate Android's Opus encoder takes, with a windowed-sinc filter
 * centred on each output sample: no delay, so the copy stays aligned with its original. (Media3's own resampler draws
 * straight lines between samples, which dulls the highs and adds false ones.)
 */
class Resampler48k(private val rate: Int, private val channels: Int) {
    private val up: Int
    private val down: Int
    private val half: Int
    /** One filter per position an output sample can have between two input samples. */
    private val filters: FloatArray
    private var buffer: FloatArray
    /** Frames in [buffer]; its first frame is input frame [first], negative while it is the silence before the song. */
    private var held: Int
    private var first: Long
    private var fed = 0L
    private var made = 0L

    /** The sound the last call made, interleaved, and how many frames of it there are. */
    var output = FloatArray(0)
        private set
    var frames = 0
        private set

    init {
        val divisor = gcd(RATE, rate)
        up = RATE / divisor
        down = rate / divisor
        val scale = min(1.0, RATE.toDouble() / rate)
        half = ceil(HALF_TAPS / scale).toInt()
        filters = FloatArray(up * half * 2)
        val cutoff = CUTOFF * scale
        val row = DoubleArray(half * 2)
        for (phase in 0 until up) {
            for (tap in row.indices) {
                val distance = tap - (half - 1) - phase.toDouble() / up
                val x = PI * cutoff * distance
                val sinc = if (abs(x) < 1e-9) 1.0 else sin(x) / x
                val edge = distance / half
                row[tap] = if (abs(edge) >= 1) 0.0 else sinc * bessel(KAISER * sqrt(1 - edge * edge))
            }
            val sum = row.sum()
            for (tap in row.indices) filters[phase * half * 2 + tap] = (row[tap] / sum).toFloat()
        }
        held = half - 1
        first = -held.toLong()
        buffer = FloatArray(held * channels)
    }

    fun feed(input: FloatArray, count: Int) {
        fed += count
        push(input, count)
        make(Long.MAX_VALUE)
    }

    /** Makes the last samples: the whole sound is then `input frames * 48000 / rate`, rounded. */
    fun finish() {
        push(FloatArray(half * channels), half)
        make(samplesAt48k(fed, rate))
    }

    private fun push(input: FloatArray, count: Int) {
        val spent = (made * down / up - half + 1 - first).toInt().coerceIn(0, held)
        val kept = (held - spent) * channels
        val needed = kept + count * channels
        val target = if (needed > buffer.size) FloatArray(needed) else buffer
        System.arraycopy(buffer, spent * channels, target, 0, kept)
        System.arraycopy(input, 0, target, kept, count * channels)
        buffer = target
        held += count - spent
        first += spent
    }

    private fun make(limit: Long) {
        val taps = half * 2
        val last = first + held
        frames = 0
        while (made < limit) {
            val position = made * down
            val start = position / up - half + 1
            if (start + taps > last) break
            if ((frames + 1) * channels > output.size) output = output.copyOf(maxOf(output.size * 2, 4096))
            val filter = (position % up).toInt() * taps
            var at = ((start - first) * channels).toInt()
            if (channels == 2) {
                var left = 0f
                var right = 0f
                for (tap in filter until filter + taps) {
                    val weight = filters[tap]
                    left += weight * buffer[at]
                    right += weight * buffer[at + 1]
                    at += 2
                }
                output[frames * 2] = left
                output[frames * 2 + 1] = right
            } else {
                var sum = 0f
                for (tap in filter until filter + taps) sum += filters[tap] * buffer[at++]
                output[frames] = sum
            }
            frames += 1
            made += 1
        }
    }

    companion object {
        const val RATE = 48_000
        /** 96 taps: flat to 19.7 kHz for a 44.1 kHz song, false tones under -80 dB. */
        private const val HALF_TAPS = 48
        private const val CUTOFF = 0.947
        private const val KAISER = 8.0

        fun samplesAt48k(frames: Long, rate: Int): Long = (frames * RATE + rate / 2) / rate

        private tailrec fun gcd(a: Int, b: Int): Int = if (b == 0) a else gcd(b, a % b)

        private fun bessel(x: Double): Double {
            var term = 1.0
            var sum = 1.0
            var k = 1
            while (term > sum * 1e-12) {
                term *= (x / (2 * k)) * (x / (2 * k))
                sum += term
                k += 1
            }
            return sum
        }
    }
}

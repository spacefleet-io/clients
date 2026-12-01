package com.spacefleet.audioplayback

import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.ShuffleOrder
import java.lang.reflect.Proxy
import kotlin.random.Random
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * PAR-CARD-01 on the phone: with shuffle on, "Play next" songs play right after the current song and "Add to queue"
 * songs play last, as with shuffle off; a queue filled from empty is still drawn at random.
 *
 * @req PAR-CARD-01[parrot]
 */
class UpNextShuffleOrderTest {
    private fun played(order: ShuffleOrder): List<Int> {
        val out = mutableListOf<Int>()
        var index = order.firstIndex
        while (index != -1) {
            out += index
            index = order.getNextIndex(index)
        }
        return out
    }

    private fun filled(count: Int): ShuffleOrder = UpNextShuffleOrder(IntArray(0), Random(7)).cloneAndInsert(0, count)

    @Test
    fun fillDrawsEverySongOnce() {
        println("[PAR-CARD-01-SHUFFLE-FILL] phase=start")
        val order = filled(6)
        assertEquals((0 until 6).toList(), played(order).sorted())
        assertEquals(6, order.length)
        println("[PAR-CARD-01-SHUFFLE-FILL] phase=done order=${played(order)}")
    }

    @Test
    fun playNextGoesRightAfterTheSongBeforeIt() {
        println("[PAR-CARD-01-SHUFFLE-NEXT] phase=start")
        val order = filled(5)
        val before = played(order)
        // The current song is list index 2; "Play next" inserts 2 songs at list index 3.
        val after = played(order.cloneAndInsert(3, 2))
        val shifted = before.map { if (it >= 3) it + 2 else it }
        val at = shifted.indexOf(2) + 1
        assertEquals(shifted.take(at) + listOf(3, 4) + shifted.drop(at), after)
        println("[PAR-CARD-01-SHUFFLE-NEXT] phase=done order=$after")
    }

    @Test
    fun playNextOnTheLastListSongStillPlaysNext() {
        println("[PAR-CARD-01-SHUFFLE-NEXT-LAST] phase=start")
        // A drawn order where list song 3 is not last: [2, 3, 0, 1].
        val order = UpNextShuffleOrder(intArrayOf(2, 3, 0, 1))
        val before = played(order)
        val after = played(order.cloneAndInsert(4, 1))
        assertEquals(listOf(2, 3, 4, 0, 1), after)
        val at = before.indexOf(3) + 1
        assertEquals(before.take(at) + listOf(4) + before.drop(at), after)
        println("[PAR-CARD-01-SHUFFLE-NEXT-LAST] phase=done order=$after")
    }

    @Test
    fun addToQueuePlaysLast() {
        println("[PAR-CARD-01-SHUFFLE-END] phase=start")
        val order = UpNextShuffleOrder(intArrayOf(2, 3, 0, 1))
        val before = played(order)
        UpNextShuffleOrder.insertAtEnd = true
        val after = played(order.cloneAndInsert(4, 2))
        assertEquals(before + listOf(4, 5), after)
        assertEquals(false, UpNextShuffleOrder.insertAtEnd)
        println("[PAR-CARD-01-SHUFFLE-END] phase=done order=$after")
    }

    @Test
    fun removeKeepsTheRestInOrder() {
        println("[PAR-CARD-01-SHUFFLE-REMOVE] phase=start")
        val order = filled(5)
        val before = played(order)
        val after = played(order.cloneAndRemove(1, 3))
        assertEquals(before.filter { it !in 1..2 }.map { if (it >= 3) it - 2 else it }, after)
        assertEquals(0, order.cloneAndClear().length)
        println("[PAR-CARD-01-SHUFFLE-REMOVE] phase=done order=$after")
    }

    @Test
    fun previousWalksTheShuffledOrderBackwards() {
        println("[PAR-CARD-01-SHUFFLE-PREVIOUS] phase=start")
        val order = filled(6)
        val forward = played(order)
        val backward = mutableListOf<Int>()
        var index = order.lastIndex
        while (index != -1) {
            backward += index
            index = order.getPreviousIndex(index)
        }
        println("[PAR-CARD-01-SHUFFLE-PREVIOUS] forward=$forward backward=$backward first=${order.firstIndex} last=${order.lastIndex}")
        assertEquals(forward.reversed(), backward)
        assertEquals(forward.first(), order.firstIndex)
        assertEquals(forward.last(), order.lastIndex)
    }

    @Test
    fun anEmptyOrderHasNoFirstOrLastSong() {
        val order = filled(3).cloneAndClear()
        println("[PAR-CARD-01-SHUFFLE-EMPTY] length=${order.length} first=${order.firstIndex} last=${order.lastIndex}")
        assertEquals(-1, order.firstIndex)
        assertEquals(-1, order.lastIndex)
        // Filled again (a new album), every song is drawn once.
        assertEquals((0 until 4).toList(), played(order.cloneAndInsert(0, 4)).sorted())
    }

    @Test
    fun playNextAfterAnAddToQueueStillPlaysNext() {
        println("[PAR-CARD-01-SHUFFLE-END-THEN-NEXT] phase=start")
        val order = UpNextShuffleOrder(intArrayOf(2, 3, 0, 1))
        UpNextShuffleOrder.insertAtEnd = true
        val queued = order.cloneAndInsert(4, 1)
        // The current song is list index 0; "Play next" inserts at list index 1 with no Add to queue flag set.
        val after = played(queued.cloneAndInsert(1, 1))
        println("[PAR-CARD-01-SHUFFLE-END-THEN-NEXT] queued=${played(queued)} after=$after")
        assertEquals(listOf(3, 4, 0, 1, 2, 5), after)
    }

    /**
     * PAR-HOME-01 on the phone: "Jump back in" restores a shuffled queue with its saved order, so Up next and Previous
     * are what they were. Replacing the queue is Media3's remove-all then insert, as `setMediaItems` does.
     *
     * @req PAR-HOME-01[parrot]
     */
    @Test
    fun aReplacedQueueTakesTheSavedOrder() {
        println("[PAR-HOME-01-SHUFFLE-RESTORE] phase=start")
        val playing = UpNextShuffleOrder(intArrayOf(1, 0, 2), Random(3))
        val saved = intArrayOf(3, 0, 4, 1, 2)
        UpNextShuffleOrder.nextFill = saved
        val restored = playing.cloneAndRemove(0, 3).cloneAndInsert(0, 5)
        println("[PAR-HOME-01-SHUFFLE-RESTORE] restored=${played(restored)}")
        assertEquals(saved.toList(), played(restored))
        // Previous from the restored song (list index 4) goes back through the songs played before it.
        assertEquals(0, restored.getPreviousIndex(4))
        assertEquals(3, restored.getPreviousIndex(0))
        assertEquals(1, restored.getNextIndex(4))
        assertNull(UpNextShuffleOrder.nextFill)
        // The next fresh queue is drawn at random again.
        val fresh = restored.cloneAndClear().cloneAndInsert(0, 5)
        assertEquals((0 until 5).toList(), played(fresh).sorted())
        println("[PAR-HOME-01-SHUFFLE-RESTORE] phase=done fresh=${played(fresh)}")
    }

    /** @req PAR-HOME-01[parrot] */
    @Test
    fun aSavedOrderThatDoesNotFitIsDrawnAtRandom() {
        println("[PAR-HOME-01-SHUFFLE-MISFIT] phase=start")
        UpNextShuffleOrder.nextFill = intArrayOf(0, 1, 1)
        val order = UpNextShuffleOrder(IntArray(0), Random(5)).cloneAndInsert(0, 3)
        println("[PAR-HOME-01-SHUFFLE-MISFIT] order=${played(order)}")
        assertEquals(listOf(0, 1, 2), played(order).sorted())
        assertNull(UpNextShuffleOrder.nextFill)
        assertFalse(UpNextShuffleOrder.isPermutation(intArrayOf(0, 2), 2))
        assertTrue(UpNextShuffleOrder.isPermutation(intArrayOf(1, 0), 2))
    }

    /**
     * Shuffle on an album or an artist starts on a song picked at random and plays every song once: the drawn order
     * starts with that song. Before, the order was drawn apart from the start, so the start could land anywhere in it
     * and the songs before it in the order never played (3 songs, order 2,1,0, start 0: one song, then silence).
     *
     * @bugfix @regression-proof
     * @req PAR-PLAY-15[parrot]
     */
    @Test
    fun aShuffledQueueStartsWithTheChosenSongAndPlaysEverySongOnce() {
        println("[PAR-PLAY-15-SHUFFLE-START] phase=start")
        for (seed in 0 until 50) {
            for (start in 0 until 4) {
                UpNextShuffleOrder.nextStart = start
                val order = UpNextShuffleOrder(IntArray(0), Random(seed)).cloneAndInsert(0, 4)
                val walk = played(order)
                if (walk.first() != start) println("[PAR-PLAY-15-SHUFFLE-START] seed=$seed start=$start order=$walk")
                assertEquals("seed $seed: the chosen song plays first", start, walk.first())
                assertEquals("seed $seed: every song plays once", (0 until 4).toList(), walk.sorted())
                assertEquals(-1, UpNextShuffleOrder.nextStart)
            }
        }
        // A start that does not fit the songs filled is ignored: the order is drawn at random.
        UpNextShuffleOrder.nextStart = 9
        assertEquals((0 until 3).toList(), played(UpNextShuffleOrder(IntArray(0), Random(1)).cloneAndInsert(0, 3)).sorted())
        assertEquals(-1, UpNextShuffleOrder.nextStart)
        // A saved order ("Jump back in") wins over the start: it is restored as it was.
        UpNextShuffleOrder.nextStart = 1
        UpNextShuffleOrder.nextFill = intArrayOf(2, 0, 1)
        assertEquals(listOf(2, 0, 1), played(UpNextShuffleOrder(IntArray(0), Random(1)).cloneAndInsert(0, 3)))
        assertEquals(-1, UpNextShuffleOrder.nextStart)
        println("[PAR-PLAY-15-SHUFFLE-START] phase=done")
    }

    /** A stand-in player answering what the redraw reads (the song count, the playing song) and keeping what it sets. */
    private class FakePlayer(var count: Int, var current: Int) {
        val set = mutableListOf<ShuffleOrder>()
        val player: ExoPlayer = Proxy.newProxyInstance(ExoPlayer::class.java.classLoader, arrayOf(ExoPlayer::class.java)) { _, method, args ->
            when (method.name) {
                "getMediaItemCount" -> count
                "getCurrentMediaItemIndex" -> current
                "setShuffleOrder" -> { set += args[0] as ShuffleOrder; null }
                else -> error("unexpected call ${method.name}")
            }
        } as ExoPlayer
    }

    /**
     * Turning shuffle on while a queue plays draws a new order with the playing song first, as on the iPhone. Before,
     * Android kept the order drawn when the queue was filled, which starts with another song: the songs before the
     * playing one in it never played (4 songs played in order, the second one playing, order 0,3,1,2: 0 is skipped).
     *
     * @bugfix @regression-proof
     * @req PAR-PLAY-15[parrot]
     */
    @Test
    fun turningShuffleOnDrawsWithThePlayingSongFirst() {
        println("[PAR-PLAY-15-SHUFFLE-TOGGLE] phase=start")
        for (seed in 0 until 50) {
            for (current in 0 until 4) {
                val fake = FakePlayer(count = 4, current = current)
                ShuffleRedraw(fake.player, Random(seed)).onShuffleModeEnabledChanged(true)
                assertEquals("seed $seed: one new order", 1, fake.set.size)
                val walk = played(fake.set.single())
                if (walk.first() != current) println("[PAR-PLAY-15-SHUFFLE-TOGGLE] seed=$seed current=$current order=$walk")
                assertEquals("seed $seed: the playing song comes first", current, walk.first())
                assertEquals("seed $seed: every song plays once", (0 until 4).toList(), walk.sorted())
            }
        }
        // Turning shuffle off keeps the order (the queue plays in list order), and an empty queue has nothing to draw.
        val off = FakePlayer(count = 4, current = 1)
        ShuffleRedraw(off.player, Random(1)).onShuffleModeEnabledChanged(false)
        assertTrue(off.set.isEmpty())
        val empty = FakePlayer(count = 0, current = 0)
        ShuffleRedraw(empty.player, Random(1)).onShuffleModeEnabledChanged(true)
        assertTrue(empty.set.isEmpty())
        println("[PAR-PLAY-15-SHUFFLE-TOGGLE] phase=done")
    }
}

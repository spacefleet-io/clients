package com.spacefleet.audioplayback

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * @req PAR-PLAY-12[parrot]
 * @bugfix @regression-proof
 *
 * Chris 2026-12-04: the network went mid-album, the song ended, the next one could not load and nothing played it once
 * the network was back. The player service loads the failed song again when the network comes back: only on the
 * return (a validated network after none, or a new validated network), never on every capability update, and only for a
 * network (IO) error. A load that fails in the first seconds after the return (the network was not settled yet: the
 * phone's own check and the storage gateway lag behind) is loaded again once more, so the album still goes on.
 */
class NetworkReturnTest {
    private fun log(step: String, detail: Any?) = println("[PAR-PLAY-12 NetworkReturnTest] $step $detail")

    @Test
    fun aValidatedNetworkAfterNoneIsAReturn() {
        val watch = NetworkReturn()
        assertTrue(watch.validated(1L, 0L))
        watch.lost(1L)
        val back = watch.validated(1L, 0L)
        log("lost_then_validated", back)
        assertTrue(back)
    }

    @Test
    fun capabilityUpdatesOnTheSameNetworkAreNotReturns() {
        val watch = NetworkReturn()
        watch.validated(1L, 0L)
        assertFalse(watch.validated(1L, 0L))
        assertFalse(watch.validated(1L, 0L))
    }

    @Test
    fun aNetworkThatIsNoLongerValidatedThenValidatedAgainIsAReturn() {
        val watch = NetworkReturn()
        watch.validated(1L, 0L)
        watch.unvalidated(1L)
        assertTrue(watch.validated(1L, 0L))
    }

    @Test
    fun switchingToAnotherValidatedNetworkIsAReturn() {
        // Wi-Fi to mobile data: a song that failed while switching loads again on the new network.
        val watch = NetworkReturn()
        watch.validated(1L, 0L)
        assertTrue(watch.validated(2L, 0L))
    }

    @Test
    fun losingANetworkThatIsNotTheCurrentOneChangesNothing() {
        val watch = NetworkReturn()
        watch.validated(2L, 0L)
        watch.lost(1L)
        assertFalse(watch.validated(2L, 0L))
    }

    @Test
    fun onlyNetworkErrorsAreLoadedAgain() {
        // Media3 PlaybackException codes: 2000-2999 are IO errors (no connection, the proxy's read failed).
        assertTrue(NetworkReturn.retries(2001)) // ERROR_CODE_IO_NETWORK_CONNECTION_FAILED
        assertTrue(NetworkReturn.retries(2004)) // ERROR_CODE_IO_BAD_HTTP_STATUS
        assertFalse(NetworkReturn.retries(null)) // no error: nothing to do
        assertFalse(NetworkReturn.retries(3001)) // ERROR_CODE_PARSING_CONTAINER_MALFORMED
        assertFalse(NetworkReturn.retries(4003)) // ERROR_CODE_DECODING_FAILED
        assertEquals(false, NetworkReturn.retries(1000)) // ERROR_CODE_UNSPECIFIED
    }

    @Test
    fun anIoErrorJustAfterAReturnLoadsAgainOnce() {
        // The op9 run: back at 0 s, the song failed again at 5 s (the proxy's fetch still on the dead connection).
        val watch = NetworkReturn()
        watch.validated(1L, 0L)
        watch.lost(1L)
        watch.validated(1L, 10_000L)
        val first = watch.settling(2004, 15_000L)
        val second = watch.settling(2004, 16_000L)
        log("settling", "$first $second")
        assertTrue(first)
        assertFalse(second) // once per return: never a loop
    }

    @Test
    fun anIoErrorLongAfterAReturnIsNotLoadedAgain() {
        val watch = NetworkReturn()
        watch.validated(1L, 0L)
        watch.lost(1L)
        watch.validated(1L, 10_000L)
        assertFalse(watch.settling(2004, 10_000L + NetworkReturn.SETTLE_MS + 1))
    }

    @Test
    fun anErrorWhileOfflineWaitsForTheReturnInstead() {
        val watch = NetworkReturn()
        watch.validated(1L, 0L)
        watch.lost(1L)
        assertFalse(watch.settling(2001, 1_000L))
        // Never online since the service started: nothing returned yet either.
        assertFalse(NetworkReturn().settling(2001, 1_000L))
    }

    @Test
    fun theFirstNetworkIsNotAReturnToSettle() {
        // The service starts with the network up: an error then is the app's to handle, not a settling network.
        val watch = NetworkReturn()
        watch.validated(1L, 0L)
        assertFalse(watch.settling(2004, 1_000L))
    }

    @Test
    fun aNonNetworkErrorJustAfterAReturnIsNotLoadedAgain() {
        val watch = NetworkReturn()
        watch.validated(1L, 0L)
        watch.lost(1L)
        watch.validated(1L, 10_000L)
        assertFalse(watch.settling(4003, 11_000L))
        assertTrue(watch.settling(2004, 12_000L)) // the non-network error did not spend it
    }

    @Test
    fun eachReturnGivesItsOwnRetry() {
        val watch = NetworkReturn()
        watch.validated(1L, 0L)
        watch.lost(1L)
        watch.validated(1L, 10_000L)
        assertTrue(watch.settling(2004, 11_000L))
        watch.lost(1L)
        watch.validated(2L, 20_000L)
        assertTrue(watch.settling(2004, 21_000L))
    }
}
